-- Retain only request keys when a financial row is deleted. Reserve keys on
-- insert so a delete never needs to lock the space behind a waiting retry.
create table private.financial_requests (
  space_id uuid not null references public.spaces(id) on delete cascade,
  created_by uuid not null,
  operation text not null check (operation in ('expenses', 'settlements')),
  client_request_id uuid not null,
  primary key (space_id, created_by, operation, client_request_id)
);
revoke all on private.financial_requests from public, anon, authenticated;

create function private.reserve_financial_request()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.financial_requests (space_id, created_by, operation, client_request_id)
  values (new.space_id, new.created_by, tg_table_name, new.client_request_id)
  on conflict do nothing;
  if not found then
    perform private.fail('MM016', 'request_deleted');
  end if;
  return new;
end;
$$;
revoke all on function private.reserve_financial_request() from public, anon, authenticated;

create trigger reserve_expense_request after insert on public.expenses
  for each row execute function private.reserve_financial_request();
create trigger reserve_settlement_request after insert on public.settlements
  for each row execute function private.reserve_financial_request();

insert into private.financial_requests (space_id, created_by, operation, client_request_id)
select space_id, created_by, 'expenses', client_request_id from public.expenses
union all
select space_id, created_by, 'settlements', client_request_id from public.settlements;

-- Serialize writes with membership changes and archiving. Under READ COMMITTED,
-- the lookup after this lock sees a concurrent creator's committed result.
create function private.require_writable_space(p_space_id uuid)
returns public.member_role
language plpgsql set search_path = ''
as $$
declare
  v_role public.member_role := private.require_member(p_space_id);
begin
  if private.is_space_archived(p_space_id) then
    perform private.fail('MM005', 'space_archived');
  end if;
  return v_role;
end;
$$;

create function private.active_participant(p_space_id uuid, p_user_id uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.space_members m
    join public.profiles p on p.id = m.user_id
    where m.space_id = p_space_id and m.user_id = p_user_id
      and m.status = 'active' and p.deleted_at is null
  );
$$;

create function private.validate_payment(p_space_id uuid, p_amount numeric, p_paid_by uuid)
returns void
language plpgsql set search_path = ''
as $$
begin
  -- Check before conversion to numeric(12,2), which would round sub-paise values.
  if p_amount is null or p_amount <= 0 or p_amount >= 10000000000
     or p_amount <> trunc(p_amount, 2) then
    perform private.fail('MM010', 'invalid_amount');
  end if;
  if not private.active_participant(p_space_id, p_paid_by) then
    perform private.fail('MM013', 'invalid_participants');
  end if;
end;
$$;

create function private.validate_expense(
  p_space_id uuid, p_title text, p_amount numeric, p_paid_by uuid,
  p_category_id text, p_date timestamptz, p_splits jsonb, p_notes text
) returns void
language plpgsql set search_path = ''
as $$
declare
  v_participants_valid boolean;
  v_amounts_valid boolean;
begin
  perform private.validate_payment(p_space_id, p_amount, p_paid_by);

  perform 1 from public.categories
  where id = p_category_id and (space_id is null or space_id = p_space_id)
  for key share;
  if not found then
    perform private.fail('MM014', 'invalid_category');
  end if;

  if jsonb_typeof(p_splits) is distinct from 'array' or p_splits = '[]'::jsonb then
    perform private.fail('MM011', 'invalid_splits');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_splits) item
    where jsonb_typeof(item) <> 'object'
       or jsonb_typeof(item->'amount_owed') is distinct from 'number'
  ) then
    perform private.fail('MM011', 'invalid_splits');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_splits) item
    where pg_input_is_valid(item->>'user_id', 'uuid') is not true
  ) then
    perform private.fail('MM012', 'split_user_not_member');
  end if;

  -- A personal space has just its owner. The same uniqueness and total checks
  -- therefore require a single full-amount split in that space.
  select count(*) = count(distinct s.user_id)
           and bool_and(private.active_participant(p_space_id, s.user_id)),
         bool_and(s.amount_owed >= 0 and s.amount_owed = trunc(s.amount_owed, 2))
           and sum(s.amount_owed) = p_amount
    into v_participants_valid, v_amounts_valid
    from jsonb_to_recordset(p_splits) as s(user_id uuid, amount_owed numeric);
  if not v_participants_valid then
    perform private.fail('MM012', 'split_user_not_member');
  end if;
  if not v_amounts_valid then
    perform private.fail('MM011', 'invalid_splits');
  end if;
  if p_title is null or p_title !~ '[^[:space:]]' or char_length(btrim(p_title)) not between 1 and 80
     or char_length(p_notes) > 500 or p_date is null or not isfinite(p_date) then
    perform private.fail('MM040', 'invalid_input');
  end if;
end;
$$;

create function private.insert_expense_splits(p_expense public.expenses, p_splits jsonb)
returns void
language sql set search_path = ''
as $$
  insert into public.expense_splits (expense_id, space_id, user_id, amount_owed)
  select p_expense.id, p_expense.space_id, s.user_id, s.amount_owed
  from jsonb_to_recordset(p_splits) as s(user_id uuid, amount_owed numeric);
$$;

revoke all on function
  private.require_writable_space(uuid),
  private.active_participant(uuid, uuid),
  private.validate_payment(uuid, numeric, uuid),
  private.validate_expense(uuid, text, numeric, uuid, text, timestamptz, jsonb, text),
  private.insert_expense_splits(public.expenses, jsonb)
from public, anon, authenticated;

-- Replacing the stubs preserves the existing execute grants and API signatures.
create or replace function public.create_expense(
  p_space_id uuid, p_title text, p_amount numeric, p_paid_by uuid,
  p_category_id text, p_date timestamptz, p_splits jsonb, p_client_request_id uuid,
  p_notes text default null, p_source public.expense_source default 'manual'
) returns public.expenses
language plpgsql security definer set search_path = ''
as $$
declare
  v_expense public.expenses;
  v_user uuid := auth.uid();
begin
  perform private.require_writable_space(p_space_id);
  select * into v_expense from public.expenses
  where space_id = p_space_id and created_by = v_user and client_request_id = p_client_request_id
  for update;
  if found then
    return v_expense;
  elsif exists (
    select 1 from private.financial_requests
    where space_id = p_space_id and created_by = v_user
      and operation = 'expenses' and client_request_id = p_client_request_id
  ) then
    perform private.fail('MM016', 'request_deleted');
  end if;

  perform private.validate_expense(p_space_id, p_title, p_amount, p_paid_by, p_category_id,
                                   p_date, p_splits, p_notes);
  if p_client_request_id is null or p_source is null then
    perform private.fail('MM040', 'invalid_input');
  end if;
  insert into public.expenses (space_id, title, amount, paid_by, category_id, date,
                               client_request_id, notes, source, created_by)
  values (p_space_id, btrim(p_title), p_amount, p_paid_by, p_category_id, p_date,
          p_client_request_id, p_notes, p_source, v_user)
  returning * into v_expense;
  perform private.insert_expense_splits(v_expense, p_splits);
  return v_expense;
end;
$$;

create or replace function public.update_expense(
  p_expense_id uuid, p_title text, p_amount numeric, p_paid_by uuid,
  p_category_id text, p_date timestamptz, p_splits jsonb, p_notes text default null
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

create or replace function public.create_settlement(
  p_space_id uuid, p_paid_by uuid, p_paid_to uuid, p_amount numeric,
  p_date timestamptz, p_client_request_id uuid, p_note text default null
) returns public.settlements
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_settlement public.settlements;
begin
  perform private.require_writable_space(p_space_id);
  select * into v_settlement from public.settlements
  where space_id = p_space_id and created_by = v_user and client_request_id = p_client_request_id
  for update;
  if found then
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
  if p_client_request_id is null or p_date is null or not isfinite(p_date) or char_length(p_note) > 200 then
    perform private.fail('MM040', 'invalid_input');
  end if;
  insert into public.settlements (space_id, paid_by, paid_to, amount, date, client_request_id, note, created_by)
  values (p_space_id, p_paid_by, p_paid_to, p_amount, p_date, p_client_request_id, p_note, v_user)
  returning * into v_settlement;
  return v_settlement;
end;
$$;
