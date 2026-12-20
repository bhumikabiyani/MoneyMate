-- #41: two people settling the same debt at once recorded it twice.
--
-- create_settlement only recognised a repeat of the same request ID. Two clients
-- that each submit "B pays A ₹10" with their own request IDs both succeeded, so
-- ₹20 was recorded and the debt flipped.
--
-- The client now sends the payer's net balance as it saw it (p_expected_balance).
-- The space lock already serialises writes in a space; after taking it, the RPC
-- recomputes the payer's balance and refuses with MM017 (balance_changed) if it
-- differs, so the second of two concurrent settlements fails instead of
-- double-paying. A genuine later payment sends the balance it sees then and
-- succeeds. The parameter is optional so builds without it keep working.

drop function public.create_settlement(uuid, uuid, uuid, numeric, timestamptz, uuid, text);

-- Net balance of one member in a space, as the app computes it: what they paid
-- for expenses, minus their split shares, plus settlements they paid, minus
-- settlements they received. Negative means they owe.
create function private.member_net_balance(p_space_id uuid, p_user_id uuid)
returns numeric
language sql stable set search_path = ''
as $$
  select coalesce((select sum(amount) from public.expenses
                    where space_id = p_space_id and paid_by = p_user_id), 0)
       - coalesce((select sum(amount_owed) from public.expense_splits
                    where space_id = p_space_id and user_id = p_user_id), 0)
       + coalesce((select sum(amount) from public.settlements
                    where space_id = p_space_id and paid_by = p_user_id), 0)
       - coalesce((select sum(amount) from public.settlements
                    where space_id = p_space_id and paid_to = p_user_id), 0);
$$;

revoke all on function private.member_net_balance(uuid, uuid) from public;

create function public.create_settlement(
  p_space_id uuid, p_paid_by uuid, p_paid_to uuid, p_amount numeric,
  p_date timestamptz, p_client_request_id uuid, p_note text default null,
  p_expected_balance numeric default null
) returns public.settlements
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_settlement public.settlements;
begin
  -- Locks the space row: settlements and expenses in one space run one at a time.
  perform private.require_writable_space(p_space_id);
  select * into v_settlement from public.settlements
  where space_id = p_space_id and created_by = v_user and client_request_id = p_client_request_id
  for update;
  if found then
    -- A retry of a stored request returns it, even though the balance has moved since.
    return v_settlement;
  elsif exists (
    select 1 from private.financial_requests
    where space_id = p_space_id and created_by = v_user
      and operation = 'settlements' and client_request_id = p_client_request_id
  ) then
    perform private.fail('MM016', 'request_deleted');
  end if;

  perform private.validate_payment(p_space_id, p_amount, p_paid_by);
  if p_paid_by = p_paid_to or not private.active_participant(p_space_id, p_paid_to) then
    perform private.fail('MM013', 'invalid_participants');
  end if;
  if p_client_request_id is null or p_date is null or not isfinite(p_date) or char_length(p_note) > 200
     or (p_expected_balance is not null and (p_expected_balance = 'NaN'::numeric
         or abs(p_expected_balance) >= 1e12 or p_expected_balance <> round(p_expected_balance, 2))) then
    perform private.fail('MM040', 'invalid_input');
  end if;
  if p_expected_balance is not null
     and private.member_net_balance(p_space_id, p_paid_by) <> p_expected_balance then
    perform private.fail('MM017', 'balance_changed');
  end if;
  insert into public.settlements (space_id, paid_by, paid_to, amount, date, client_request_id, note, created_by)
  values (p_space_id, p_paid_by, p_paid_to, p_amount, p_date, p_client_request_id, p_note, v_user)
  returning * into v_settlement;
  return v_settlement;
end;
$$;

revoke all on function
  public.create_settlement(uuid, uuid, uuid, numeric, timestamptz, uuid, text, numeric)
from public, anon;
grant execute on function
  public.create_settlement(uuid, uuid, uuid, numeric, timestamptz, uuid, text, numeric)
to authenticated, service_role;
