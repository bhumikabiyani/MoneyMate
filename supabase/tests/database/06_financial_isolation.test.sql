-- A owns Home and Trip. B is a member of both, then loses access to Home.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);
insert into auth.users (id) values
  ('aaaaaaaa-1111-4111-8111-111111111111'),
  ('bbbbbbbb-2222-4222-8222-222222222222');

set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
create temp table home on commit drop as select (public.create_space('Home', 'family')).id;
create temp table trip on commit drop as select (public.create_space('Trip', 'friends')).id;
reset role;
insert into public.space_members (space_id, user_id)
select id, 'bbbbbbbb-2222-4222-8222-222222222222' from (table home union all table trip) shared;

-- #5 provides the financial write RPCs. Seed valid rows as the fixture owner.
insert into public.expenses (space_id, title, amount, paid_by, category_id, date, client_request_id, created_by)
select id, name, 100, auth.uid(), 'food', now(), gen_random_uuid(), auth.uid()
from public.spaces where created_by = auth.uid();
insert into public.expenses (space_id, title, amount, paid_by, category_id, date, client_request_id, created_by)
select space_id, 'Member expense', 100, user_id, 'food', now(), gen_random_uuid(), user_id
from public.space_members where space_id = (select id from trip) and role = 'member';
insert into public.expense_splits (expense_id, space_id, user_id, amount_owed)
select id, space_id, paid_by, amount from public.expenses
where created_by in (auth.uid(), 'bbbbbbbb-2222-4222-8222-222222222222');

set local role authenticated;
select is((select count(*) from public.expenses where title = 'Personal'), 1::bigint, 'owner sees personal expense');
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select results_eq('select title from public.expenses order by title',
  $$ values ('Home'::text), ('Member expense'), ('Trip') $$, 'peer sees both shared spaces and no personal expense');
select is((select count(*) from public.expense_splits), 3::bigint, 'personal split stays private');
select throws_ok($$
  insert into public.expenses (space_id, title, amount, paid_by, category_id, date, client_request_id, created_by)
  select id, 'Direct', 100, auth.uid(), 'food', now(), gen_random_uuid(), auth.uid() from trip
$$, '42501', null, 'member cannot create an expense directly');
select throws_ok($$
  insert into public.settlements (space_id, paid_by, paid_to, amount, date, client_request_id, created_by)
  select id, auth.uid(), 'aaaaaaaa-1111-4111-8111-111111111111', 10, now(), gen_random_uuid(), auth.uid() from trip
$$, '42501', null, 'member cannot create a settlement directly');
select throws_ok($$
  insert into public.expense_splits (expense_id, space_id, user_id, amount_owed)
  select id, space_id, auth.uid(), 10 from public.expenses where title = 'Trip'
$$, '42501', null, 'member cannot append a split directly');
select throws_ok($$ delete from public.expense_splits where user_id = auth.uid() $$,
  '42501', null, 'member cannot delete a split directly');
select throws_ok($$ update public.expenses set amount = 1 where created_by = auth.uid() $$,
  '42501', null, 'creator cannot bypass the expense update RPC');

set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
select public.remove_member((select id from home), 'bbbbbbbb-2222-4222-8222-222222222222');
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select results_eq('select name from public.spaces order by name',
  $$ values ('Personal'::text), ('Trip') $$, 'removal affects only Home');
select results_eq('select title from public.expenses order by title',
  $$ values ('Member expense'::text), ('Trip') $$, 'Trip history remains visible');
select is((select count(*) from public.expense_splits), 2::bigint, 'only Trip splits remain visible');
select is((select count(*) from public.profiles where id = 'aaaaaaaa-1111-4111-8111-111111111111'),
  1::bigint, 'Trip still permits access to the peer display fields');

set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
update public.spaces set archived_at = now() where id = (select id from trip);
select ok((select is_archived from public.spaces where id = (select id from trip)), 'owner archives Trip');
with removed as (delete from public.expenses where space_id = (select id from trip) returning id)
select is((select count(*) from removed), 0::bigint, 'even the owner cannot delete archived expenses');
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
with removed as (delete from public.expenses where created_by = auth.uid() returning id)
select is((select count(*) from removed), 0::bigint, 'creator cannot delete an archived expense');
select results_eq('select title from public.expenses where space_id = (select id from trip) order by title',
  $$ values ('Member expense'::text), ('Trip') $$, 'both archived expenses remain readable after the zero-row deletes');

set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
update public.spaces set archived_at = null where id = (select id from trip);
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
with removed as (delete from public.expenses where created_by = auth.uid() returning title)
select is((select title from removed), 'Member expense', 'member can delete their own active expense');
select is((select count(*) from public.expense_splits), 1::bigint, 'deleting the expense cascades to its split');
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
select public.change_role((select id from trip), 'bbbbbbbb-2222-4222-8222-222222222222', 'admin');
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
with removed as (delete from public.expenses where space_id = (select id from trip) returning title)
select is((select title from removed), 'Trip', 'admin can delete a peer expense in their space');
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
with removed as (delete from public.expenses where space_id = (select id from home) returning title)
select is((select title from removed), 'Home', 'owner can delete an active expense');
reset role;
select * from finish();
rollback;
