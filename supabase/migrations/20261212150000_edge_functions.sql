-- Only the Edge Functions' service client can call these RPCs. p_actor is
-- resolved by Auth, never supplied by the app. Recheck account state here.
create table private.edge_limits (
  bucket text not null,
  subject uuid not null,
  hits timestamptz[] not null,
  primary key (bucket, subject)
);

-- One bounded sliding window per subject. Return business errors as data so
-- a failed attempt still commits its slot, including unknown invite codes.
create function private.take_slot(p_bucket text, p_subject uuid, p_limit int)
returns boolean language plpgsql set search_path = '' as $$
declare
  recent timestamptz[];
  stamp timestamptz;
begin
  insert into private.edge_limits values (p_bucket, p_subject, '{}')
    on conflict do nothing;
  select hits into recent from private.edge_limits
    where bucket = p_bucket and subject = p_subject for update;
  stamp := clock_timestamp();
  recent := array(select t from unnest(recent) t where t > stamp - interval '1 hour');
  if cardinality(recent) >= p_limit then return false; end if;
  update private.edge_limits set hits = array_append(recent, stamp)
    where bucket = p_bucket and subject = p_subject;
  return true;
end;
$$;

-- Keep a demoted inviter's old links invalid even if promoted again.
create function private.retire_invitations()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'active' and old.status = 'active' then
    -- Membership changes can wait on the space lock past transaction start.
    new.left_at := clock_timestamp();
  end if;
  if old.status = 'active' and old.role in ('owner','admin') then
    update public.space_invitations set revoked_at = clock_timestamp()
    where space_id = old.space_id and created_by = old.user_id
      and accepted_at is null and revoked_at is null
      and (new.status <> 'active' or new.role = 'member'
           or (new.role <> 'owner' and invited_role = 'admin'));
  end if;
  return new;
end;
$$;
create trigger retire_invitations before update of status, role on public.space_members
  for each row execute function private.retire_invitations();

create function public.edge_invite(p_actor uuid, p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sid uuid;
  sp public.spaces;
  inv public.space_invitations;
  membership public.space_members;
  wanted public.member_role;
  hours int;
  stamp timestamptz;
  inviter jsonb;
begin
  if not exists (select from public.profiles where id = p_actor and deleted_at is null) then
    return '{"error":"not_authenticated"}'::jsonb;
  end if;
  case p_action
    when 'create' then
      sid := (p_input->>'space_id')::uuid;
    when 'revoke' then
      if not private.take_slot('revoke', p_actor, 30) then return '{"error":"rate_limited"}'::jsonb; end if;
      -- Avoid even locking another space for an inaccessible invitation.
      select i.* into inv from public.space_invitations i
        join public.space_members m on m.space_id = i.space_id and m.user_id = p_actor
        where i.id = (p_input->>'invitation_id')::uuid
          and m.status = 'active' and m.role in ('owner','admin');
      sid := inv.space_id;
    when 'preview', 'accept' then
      if not private.take_slot('redeem', p_actor, 30) then return '{"error":"rate_limited"}'::jsonb; end if;
      if (p_input ? 'token_hash') = (p_input ? 'code_hash') then return '{"error":"invalid_input"}'::jsonb; end if;
      select * into inv from public.space_invitations
        where token_hash = p_input->>'token_hash' or code_hash = p_input->>'code_hash';
      sid := inv.space_id;
    else return '{"error":"invalid_input"}'::jsonb;
  end case;

  -- Same lock order as leave_space and remove_member. Resolve the space
  -- from the invitation, then read its final state after acquiring the lock.
  select * into sp from public.spaces where id = sid for update;
  if not found then
    if p_action = 'create' then return '{"error":"not_member"}'::jsonb; end if;
    return '{"error":"invitation_invalid"}'::jsonb;
  end if;
  perform 1 from public.profiles where id = p_actor and deleted_at is null for share;
  if not found then return '{"error":"not_authenticated"}'::jsonb; end if;
  select * into membership from public.space_members where space_id = sid and user_id = p_actor;
  -- Recheck after the lock in case the caller lost access while waiting.
  if p_action = 'revoke' and (membership.status is distinct from 'active' or membership.role = 'member') then
    return '{"error":"invitation_invalid"}'::jsonb;
  end if;
  if p_action = 'create' then
    if membership.status is distinct from 'active' then return '{"error":"not_member"}'::jsonb; end if;
    if membership.role = 'member' then return '{"error":"forbidden_role"}'::jsonb; end if;
  end if;
  if sp.type = 'personal' then return '{"error":"personal_space_restricted"}'::jsonb; end if;
  if sp.is_archived and p_action <> 'revoke' then return '{"error":"space_archived"}'::jsonb; end if;

  if p_action = 'create' then
    wanted := (p_input->>'role')::public.member_role;
    hours := (p_input->>'hours')::int;
    if wanted is null or wanted = 'owner' or hours is null or hours not between 1 and 168
       or coalesce(p_input->>'token_hash','') !~ '^[0-9a-f]{64}$'
       or coalesce(p_input->>'code_hash','') !~ '^[0-9a-f]{64}$' then
      return '{"error":"invalid_input"}'::jsonb;
    end if;
    if wanted = 'admin' and membership.role <> 'owner' then return '{"error":"forbidden_role"}'::jsonb; end if;
    if not private.take_slot('create', sid, 20) then return '{"error":"rate_limited"}'::jsonb; end if;
    stamp := clock_timestamp();
    insert into public.space_invitations(space_id, created_by, invited_role, created_at, expires_at, token_hash, code_hash)
      values (sid, p_actor, wanted, stamp, stamp + make_interval(hours => hours),
              p_input->>'token_hash', p_input->>'code_hash')
      on conflict do nothing returning * into inv;
    if not found then return '{"error":"collision"}'::jsonb; end if;
    return jsonb_build_object('invitation_id', inv.id, 'expires_at', inv.expires_at);
  end if;

  select i.* into inv from public.space_invitations i where i.id = inv.id and i.space_id = sid for update;
  if not found then return '{"error":"invitation_invalid"}'::jsonb; end if;
  if inv.accepted_at is not null then return '{"error":"invitation_used"}'::jsonb; end if;
  stamp := clock_timestamp();
  if p_action = 'revoke' then
    update public.space_invitations set revoked_at = stamp where id = inv.id and revoked_at is null;
    return '{"revoked":true}'::jsonb;
  end if;
  if inv.revoked_at is not null then return '{"error":"invitation_revoked"}'::jsonb; end if;
  if inv.expires_at <= stamp then return '{"error":"invitation_expired"}'::jsonb; end if;
  if membership.status = 'active' then return '{"error":"already_member"}'::jsonb; end if;
  if membership.left_at >= inv.created_at then return '{"error":"invitation_invalid"}'::jsonb; end if;
  select jsonb_build_object('display_name', p.display_name, 'avatar', p.avatar)
    into inviter from public.space_members m join public.profiles p on p.id = m.user_id
    where m.space_id = sid and m.user_id = inv.created_by and m.status = 'active'
      and p.deleted_at is null and (m.role = 'owner' or (m.role = 'admin' and inv.invited_role = 'member'));
  if not found then return '{"error":"invitation_revoked"}'::jsonb; end if;

  if p_action = 'preview' then
    return jsonb_build_object('space_name', sp.name, 'space_kind', sp.kind, 'invited_by', inviter,
      'role', inv.invited_role, 'expires_at', inv.expires_at, 'member_count',
      (select count(*) from public.space_members m join public.profiles p on p.id = m.user_id
       where m.space_id = sid and m.status = 'active' and p.deleted_at is null));
  end if;

  insert into public.space_members(space_id, user_id, role, joined_at)
    values (sid, p_actor, inv.invited_role, stamp)
    on conflict (space_id,user_id) do update
    set role = excluded.role, status = 'active', left_at = null, joined_at = excluded.joined_at;
  update public.space_invitations set accepted_at = stamp, accepted_by = p_actor where id = inv.id;
  return jsonb_build_object('space_id', sid, 'role', inv.invited_role);
end;
$$;

-- An edit always writes the expense fields, including split-only edits.
-- Claiming a push changes only notified_at and must preserve the edit time.
drop trigger expenses_updated_at on public.expenses;
create trigger expenses_updated_at
  before update of title, amount, paid_by, category_id, date, notes on public.expenses
  for each row execute function private.set_updated_at();

create function public.edge_claim_push(p_actor uuid, p_space uuid, p_event text, p_entity uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed uuid;
  devices jsonb;
begin
  perform 1 from public.spaces where id = p_space for update;
  perform 1 from public.profiles where id = p_actor and deleted_at is null for share;
  if not found then return '{"error":"not_authenticated"}'::jsonb; end if;
  if not private.active_participant(p_space, p_actor) then return '{"error":"not_member"}'::jsonb; end if;
  if not private.take_slot('notify', p_actor, 60) then return '{"error":"rate_limited"}'::jsonb; end if;
  case p_event
    when 'expense_created' then
      update public.expenses set notified_at = clock_timestamp()
        where id = p_entity and space_id = p_space and notified_at is null returning id into claimed;
      if claimed is null and not exists (select from public.expenses where id = p_entity and space_id = p_space)
        then return '{"error":"entity_not_found"}'::jsonb; end if;
    when 'settlement_created' then
      update public.settlements set notified_at = clock_timestamp()
        where id = p_entity and space_id = p_space and notified_at is null returning id into claimed;
      if claimed is null and not exists (select from public.settlements where id = p_entity and space_id = p_space)
        then return '{"error":"entity_not_found"}'::jsonb; end if;
    else return '{"error":"invalid_input"}'::jsonb;
  end case;
  if claimed is null then return '{"already_notified":true}'::jsonb; end if;
  select jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id,
                                      'last_seen_at', t.last_seen_at))
    into devices from public.push_tokens t
    join public.space_members m on m.user_id = t.user_id
    join public.profiles p on p.id = t.user_id
    where m.space_id = p_space and m.status = 'active' and t.user_id <> p_actor and p.deleted_at is null;
  return jsonb_build_object('already_notified', false, 'devices', coalesce(devices,'[]'));
end;
$$;

-- Resolve addresses only for the current batch. Registrations can change
-- owners, refresh or disappear while earlier batches are in flight.
create function public.edge_push_batch(p_actor uuid, p_space uuid, p_devices jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'user_id', t.user_id, 'last_seen_at', t.last_seen_at, 'token', t.token
  )), '[]'::jsonb)
  from jsonb_to_recordset(p_devices) as d(id uuid, user_id uuid, last_seen_at timestamptz)
  join public.push_tokens t on t.id = d.id and t.user_id = d.user_id and t.last_seen_at = d.last_seen_at
  where t.user_id <> p_actor and private.active_participant(p_space, p_actor)
    and private.active_participant(p_space, t.user_id);
$$;

-- No push tokens in the receipt queue. A registration can change owners or
-- refresh while Expo processes the message, so match its exact version.
create table private.push_receipts (
  ticket text primary key,
  device uuid not null references public.push_tokens(id) on delete cascade,
  recipient uuid not null,
  seen timestamptz not null,
  created_at timestamptz not null default now(),
  due timestamptz not null default now() + interval '15 minutes'
);
create index push_receipts_due on private.push_receipts(due);
create index push_receipts_device on private.push_receipts(device);

create function public.edge_push_results(p_results jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Handles immediate ticket errors and final receipts alike.
  delete from public.push_tokens t using jsonb_to_recordset(p_results)
    as r(id uuid, user_id uuid, last_seen_at timestamptz, invalid boolean)
    where r.invalid and t.id = r.id and t.user_id = r.user_id and t.last_seen_at = r.last_seen_at;

  insert into private.push_receipts(ticket, device, recipient, seen)
    select r.ticket, t.id, t.user_id, t.last_seen_at from jsonb_to_recordset(p_results)
      as r(id uuid, user_id uuid, last_seen_at timestamptz, ticket text)
    join public.push_tokens t on t.id = r.id and t.user_id = r.user_id and t.last_seen_at = r.last_seen_at
    where r.ticket is not null for key share of t
    on conflict do nothing;

  delete from private.push_receipts q using jsonb_to_recordset(p_results) as r(done text)
    where q.ticket = r.done;
end;
$$;

create function public.edge_due_receipts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare batch jsonb;
begin
  delete from private.push_receipts where created_at < now() - interval '24 hours';
  with leased as (
    update private.push_receipts set due = now() + interval '5 minutes'
      where ticket in (select ticket from private.push_receipts where due <= now()
                       order by due limit 1000 for update skip locked)
      returning ticket, device, recipient, seen
  )
  select jsonb_agg(jsonb_build_object('id',device,'user_id',recipient,'last_seen_at',seen,'done',ticket))
    into batch from leased;
  return coalesce(batch,'[]');
end;
$$;

revoke all on private.edge_limits, private.push_receipts from public, anon, authenticated;
revoke all on function private.take_slot(text,uuid,int), private.retire_invitations(),
  public.edge_invite(uuid,text,jsonb), public.edge_claim_push(uuid,uuid,text,uuid),
  public.edge_push_batch(uuid,uuid,jsonb), public.edge_push_results(jsonb), public.edge_due_receipts() from public, anon, authenticated;
grant execute on function public.edge_invite(uuid,text,jsonb), public.edge_claim_push(uuid,uuid,text,uuid),
  public.edge_push_batch(uuid,uuid,jsonb), public.edge_push_results(jsonb), public.edge_due_receipts() to service_role;
