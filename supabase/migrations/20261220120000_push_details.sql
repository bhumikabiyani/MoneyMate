-- Notifications can name the space, the person, the amount and the recipient's
-- share. Each person can turn that off in Account and get the generic text.
--
-- The choice is read together with the device address, right before each send,
-- so turning it off takes effect for the next notification. `details` is null
-- when it is off, or when the expense or settlement is gone by then: the Edge
-- Function then sends the generic text. An Edge Function that still calls
-- edge_push_batch with three arguments keeps working and sends generic text.

alter table public.profiles add column push_details boolean not null default true;

-- Not readable through shared profiles (column grants); get_my_profile returns it.
create function public.set_push_details(p_enabled boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := private.require_user();
begin
  if p_enabled is null then
    perform private.fail('MM040', 'invalid_input');
  end if;
  update public.profiles set push_details = p_enabled
    where id = caller_id and deleted_at is null and push_details <> p_enabled;
end;
$$;

-- What one recipient's notification may say. Names are null for deleted users.
create function private.push_details(p_space uuid, p_event text, p_entity uuid, p_recipient uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'space', s.name, 'title', e.title, 'amount', e.amount,
    'by', creator.display_name, 'by_you', e.created_by = p_recipient,
    'share', (select x.amount_owed from public.expense_splits x
              where x.expense_id = e.id and x.user_id = p_recipient))
  from public.expenses e
  join public.spaces s on s.id = e.space_id
  join public.profiles creator on creator.id = e.created_by
  where p_event = 'expense_created' and e.id = p_entity and e.space_id = p_space
  union all
  select jsonb_build_object(
    'space', s.name, 'amount', t.amount,
    'from', payer.display_name, 'from_you', t.paid_by = p_recipient,
    'to', payee.display_name, 'to_you', t.paid_to = p_recipient)
  from public.settlements t
  join public.spaces s on s.id = t.space_id
  join public.profiles payer on payer.id = t.paid_by
  join public.profiles payee on payee.id = t.paid_to
  where p_event = 'settlement_created' and t.id = p_entity and t.space_id = p_space;
$$;

drop function public.edge_push_batch(uuid, uuid, jsonb);

create function public.edge_push_batch(
  p_actor uuid, p_space uuid, p_devices jsonb, p_event text default null, p_entity uuid default null
) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'user_id', t.user_id, 'last_seen_at', t.last_seen_at, 'token', t.token,
    'details', case when p.push_details
      then private.push_details(p_space, p_event, p_entity, t.user_id) end
  )), '[]'::jsonb)
  from jsonb_to_recordset(p_devices) as d(id uuid, user_id uuid, last_seen_at timestamptz)
  join public.push_tokens t on t.id = d.id and t.user_id = d.user_id and t.last_seen_at = d.last_seen_at
  join public.profiles p on p.id = t.user_id
  where t.user_id <> p_actor and private.active_participant(p_space, p_actor)
    and private.active_participant(p_space, t.user_id);
$$;

revoke all on function public.set_push_details(boolean),
  private.push_details(uuid, text, uuid, uuid),
  public.edge_push_batch(uuid, uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.set_push_details(boolean) to authenticated, service_role;
grant execute on function public.edge_push_batch(uuid, uuid, jsonb, text, uuid) to service_role;
