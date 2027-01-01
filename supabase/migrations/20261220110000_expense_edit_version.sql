-- #42: an older expense edit silently overwrote a newer one.
--
-- update_expense had no way to know which version the person was editing, so
-- when two people edited the same expense, the later save restored the fields
-- the earlier one had changed. The app compared updated_at before calling it,
-- but that read-then-write check races, and other callers had none.
--
-- The client now sends the updated_at it edited (p_expected_updated_at). After
-- locking the expense row the RPC refuses with MM018 (expense_changed) if the
-- row has changed since. updated_at is set by the expenses_updated_at trigger
-- on every update, at microsecond precision. The parameter is optional so builds
-- without it keep working.

drop function public.update_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, text);

create function public.update_expense(
  p_expense_id uuid, p_title text, p_amount numeric, p_paid_by uuid,
  p_category_id text, p_date timestamptz, p_splits jsonb, p_notes text default null,
  p_expected_updated_at timestamptz default null
) returns public.expenses
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_space_id uuid;
  v_role public.member_role;
  v_expense public.expenses;
begin
  -- Lock space before expense, just as create_expense does on a retry.
  -- Definer functions bypass RLS. Hide inaccessible IDs before locking.
  select space_id into v_space_id from public.expenses
  where id = p_expense_id and private.is_space_member(space_id);
  if not found then
    perform private.fail('MM015', 'expense_not_found');
  end if;
  begin
    v_role := private.require_writable_space(v_space_id);
  exception when sqlstate 'MM002' or sqlstate 'MM004' then
    -- Membership or the space itself may disappear while waiting.
    perform private.fail('MM015', 'expense_not_found');
  end;
  select * into v_expense from public.expenses
  where id = p_expense_id and space_id = v_space_id for update;
  if not found then
    perform private.fail('MM015', 'expense_not_found');
  end if;
  if v_expense.created_by <> v_user and v_role not in ('owner', 'admin') then
    perform private.fail('MM003', 'forbidden_role');
  end if;
  -- Someone saved this expense after the caller loaded it.
  if p_expected_updated_at is not null and v_expense.updated_at <> p_expected_updated_at then
    perform private.fail('MM018', 'expense_changed');
  end if;
  perform private.validate_expense(v_space_id, p_title, p_amount, p_paid_by, p_category_id,
                                   p_date, p_splits, p_notes);
  update public.expenses
     set title = btrim(p_title), amount = p_amount, paid_by = p_paid_by,
         category_id = p_category_id, date = p_date, notes = p_notes
   where id = p_expense_id
   returning * into v_expense;
  delete from public.expense_splits where expense_id = p_expense_id;
  perform private.insert_expense_splits(v_expense, p_splits);
  return v_expense;
end;
$$;

revoke all on function
  public.update_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, text, timestamptz)
from public, anon;
grant execute on function
  public.update_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, text, timestamptz)
to authenticated, service_role;
