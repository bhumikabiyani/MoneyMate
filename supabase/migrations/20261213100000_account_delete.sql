-- A statement may have passed RLS before a concurrent deletion commits.
-- Lock the live profile before accepting a new private row or membership.
-- Historical (left) memberships must still load during recovery.
create function private.guard_live_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = new.user_id and deleted_at is null for share;
  if not found then perform private.fail('MM001', 'not_authenticated'); end if;
  return new;
end;
$$;
revoke all on function private.guard_live_profile() from public, anon, authenticated;

-- Run after RLS for client inserts so untrusted IDs cannot lock other profiles.
create trigger guard_live_profile after insert on public.savings
  for each row execute function private.guard_live_profile();
create trigger guard_live_profile after insert on public.budgets
  for each row execute function private.guard_live_profile();
-- INSERT also runs before ON CONFLICT in register_push_token.
create trigger guard_live_profile before insert on public.push_tokens
  for each row execute function private.guard_live_profile();
create trigger guard_live_profile before insert or update of status on public.space_members
  for each row when (new.status = 'active') execute function private.guard_live_profile();

-- A direct client write can wait behind deletion with a stale RLS
-- snapshot. Recheck its verified caller under lock. Internal cascades,
-- server maintenance and recovery can still load historical creators.
create function private.guard_client_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = auth.uid() and deleted_at is null for share;
  if not found then perform private.fail('MM001', 'not_authenticated'); end if;
  return null; -- AFTER trigger
end;
$$;
revoke all on function private.guard_client_write() from public, anon, authenticated;
create trigger guard_client_write after insert or delete on public.categories
  for each row when (current_user = 'authenticated') execute function private.guard_client_write();
create trigger guard_client_write after update on public.spaces
  for each row when (current_user = 'authenticated') execute function private.guard_client_write();
create trigger guard_client_write after delete on public.expenses
  for each row when (current_user = 'authenticated') execute function private.guard_client_write();
create trigger guard_client_write after delete on public.settlements
  for each row when (current_user = 'authenticated') execute function private.guard_client_write();

create or replace function private.take_slot(p_bucket text, p_subject uuid, p_limit int)
returns boolean language plpgsql set search_path = '' as $$
declare
  recent timestamptz[];
  stamp timestamptz;
begin
  -- Redemption and revocation reserve quota before locking a space.
  -- Coordinate with deletion before touching the quota row so a late
  -- request cannot recreate it. Notifications already hold a profile lock.
  if p_bucket in ('redeem','revoke') then
    perform pg_advisory_xact_lock_shared(hashtextextended('account-delete:' || p_subject::text, 0));
    if not exists (select from public.profiles where id=p_subject and deleted_at is null) then
      perform private.fail('MM001','not_authenticated');
    end if;
  end if;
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

-- Only the Edge Function may supply the verified Auth ID. PostgREST commits
-- this transaction before the function calls the separate Auth admin API.
create function public.edge_account_delete(p_actor uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  locked_spaces uuid[];
  membership record;
  successor uuid;
  deleted timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('account-delete:' || p_actor::text, 0));
  -- Same space -> profile lock order as edge_invite. Two departing members
  -- with multiple spaces in common always acquire space locks in UUID order.
  locked_spaces := array(
    select s.id from public.spaces s
    join public.space_members m on m.space_id = s.id
    where m.user_id = p_actor and m.status = 'active'
    order by s.id for update of s
  );

  select deleted_at into deleted from public.profiles where id = p_actor for update;
  if not found then return false; end if;
  if deleted is not null then return true; end if;

  -- A join or creation may have committed while we waited. Do not acquire
  -- a new space lock after the profile lock. Retry the whole transaction.
  if exists (select from public.space_members where user_id = p_actor
      and status = 'active' and not (space_id = any(locked_spaces))) then
    raise serialization_failure using message = 'membership_changed';
  end if;

  for membership in
    select m.space_id, m.role from public.space_members m
    join public.spaces s on s.id = m.space_id
    where m.user_id = p_actor and m.status = 'active' and s.type = 'shared'
    order by m.space_id
  loop
    -- The unique index is immediate. Release ownership before promotion.
    update public.space_members set status = 'left', left_at = clock_timestamp()
      where space_id = membership.space_id and user_id = p_actor;

    if membership.role = 'owner' then
      select user_id into successor from public.space_members
        where space_id = membership.space_id and status = 'active'
        order by (role = 'admin') desc, joined_at, user_id limit 1;
      if found then
        update public.space_members set role = 'owner'
          where space_id = membership.space_id and user_id = successor;
      else
        update public.spaces set archived_at = clock_timestamp()
          where id = membership.space_id and archived_at is null;
      end if;
    end if;
  end loop;

  update public.space_invitations set revoked_at = clock_timestamp()
    where created_by = p_actor and accepted_at is null and revoked_at is null;
  -- 'create' is keyed by shared space, never by user.
  delete from private.edge_limits where subject = p_actor and bucket in ('redeem','revoke','notify');
  delete from public.savings where user_id = p_actor;
  delete from public.budgets where user_id = p_actor;
  delete from public.push_tokens where user_id = p_actor;
  -- A device may already have changed hands. Remove its old receipt without
  -- unregistering the current user's token.
  delete from private.push_receipts where recipient = p_actor;
  delete from public.spaces where created_by = p_actor and type = 'personal';
  update public.profiles set display_name = null, avatar = default,
    usage_intent = null, deleted_at = clock_timestamp() where id = p_actor;
  return true;
end;
$$;
revoke all on function public.edge_account_delete(uuid) from public, anon, authenticated;
grant execute on function public.edge_account_delete(uuid) to service_role;
