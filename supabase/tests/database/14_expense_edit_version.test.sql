-- #42: an edit made from an older version of an expense is refused instead of
-- overwriting the newer one. Inside this one transaction now() doesn't move, so
-- an older version is represented by an earlier timestamp; rpc_races.py runs
-- the real two-session sequence.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id) values
  ('f1111111-6666-4666-8666-666666666666'),
  ('f2222222-7777-4777-8777-777777777777');

set local role authenticated;
set local request.jwt.claim.sub = 'f1111111-6666-4666-8666-666666666666';
create temp table fixture on commit drop as
select (public.create_space('House', 'roommates')).id as space_id, auth.uid() as a,
       'f2222222-7777-4777-8777-777777777777'::uuid as b;
reset role;
insert into public.space_members (space_id, user_id) select space_id, b from fixture;
set local role authenticated;

create temp table bill on commit drop as
select (public.create_expense(space_id, 'Dinner', 20, a, 'food', now(),
  jsonb_build_array(jsonb_build_object('user_id', a, 'amount_owed', 20)), gen_random_uuid(), 'Pizza')) as row
from fixture;

create function pg_temp.edit(p_title text, p_notes text, p_seen timestamptz) returns public.expenses
language sql as $$
  select public.update_expense((row).id, p_title, 20, (row).paid_by, 'food', (row).date,
    jsonb_build_array(jsonb_build_object('user_id', (row).paid_by, 'amount_owed', 20)), p_notes, p_seen)
  from bill
$$;

-- Someone saved after this person opened the expense: their stale save is refused.
select throws_ok($$ select pg_temp.edit('Dinner', 'Pizza and drinks', (select (row).updated_at from bill) - interval '1 second') $$,
  'MM018', 'expense_changed', 'an edit of an older version is refused');
select is((select notes from public.expenses where id = (select (row).id from bill)), 'Pizza',
  'the refused edit changed nothing');
select is((select count(*) from public.expense_splits where expense_id = (select (row).id from bill)), 1::bigint,
  'the refused edit kept the splits');

-- An edit of the version on the server is saved.
select is((pg_temp.edit('Team dinner', 'Pizza', (select (row).updated_at from bill))).title, 'Team dinner',
  'an edit of the current version is saved');
-- Microsecond precision: the stamp read back from the row matches itself exactly.
select is((pg_temp.edit('Team dinner', 'Pizza', (select updated_at from public.expenses where id = (select (row).id from bill)))).title,
  'Team dinner', 'the stored timestamp round-trips');

-- Clients that don't send a version (older builds) behave as before.
select is((select (public.update_expense((row).id, 'Dinner', 20, (row).paid_by, 'food', (row).date,
  jsonb_build_array(jsonb_build_object('user_id', (row).paid_by, 'amount_owed', 20)), 'Pizza')).title from bill),
  'Dinner', 'an edit without a version is still accepted');

-- Other answers keep their precedence over a stale version.
select throws_ok($$ select public.update_expense(gen_random_uuid(), 'X', 1, auth.uid(), 'food', now(),
  jsonb_build_array(jsonb_build_object('user_id', auth.uid(), 'amount_owed', 1)), null, now() - interval '1 day') $$,
  'MM015', 'expense_not_found', 'a missing expense is still MM015');
set local request.jwt.claim.sub = 'f2222222-7777-4777-8777-777777777777';
select throws_ok($$ select pg_temp.edit('Mine now', null, now() - interval '1 day') $$,
  'MM003', 'forbidden_role', 'a member who may not edit gets MM003, not MM018');
set local request.jwt.claim.sub = 'f1111111-6666-4666-8666-666666666666';
select throws_ok($$ select pg_temp.edit('', null, (select updated_at from public.expenses where id = (select (row).id from bill))) $$,
  'MM040', 'invalid_input', 'a current version is still validated');
select throws_ok($$ select pg_temp.edit('Dinner', null, now() - interval '1 day') $$,
  'MM018', 'expense_changed', 'validation never runs for a stale edit');

reset role;
select * from finish();
rollback;
