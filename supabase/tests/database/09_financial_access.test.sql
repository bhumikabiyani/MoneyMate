begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

insert into auth.users (id) values
  ('aaaaaaaa-1111-4111-8111-111111111111'),
  ('bbbbbbbb-2222-4222-8222-222222222222'),
  ('cccccccc-3333-4333-8333-333333333333');

set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
create temp table fixture on commit drop as
select (public.create_space('Trip', 'friends')).id as space_id, auth.uid() as owner_id,
       'bbbbbbbb-2222-4222-8222-222222222222'::uuid as member_id,
       'cccccccc-3333-4333-8333-333333333333'::uuid as outsider,
       gen_random_uuid() as request_id;
reset role;
insert into public.space_members (space_id, user_id) select space_id, member_id from fixture;

-- Each wrapper runs as the current client and repeats the same request key.
create function pg_temp.bill() returns uuid language sql as $$
  select (public.create_expense(space_id, 'Fare', 50, member_id, 'travel', now(),
    jsonb_build_array(jsonb_build_object('user_id', owner_id, 'amount_owed', 50)), request_id)).id
  from fixture
$$;
create function pg_temp.repay() returns uuid language sql as $$
  select (public.create_settlement(space_id, owner_id, member_id, 50, now(), request_id, 'Fare')).id
  from fixture
$$;

set local role authenticated;
create temp table saved on commit drop as select pg_temp.bill() as bill, pg_temp.repay() as repayment;
create function pg_temp.edit() returns text language sql as $$
  select (public.update_expense(bill, 'Train', 60, auth.uid(), 'travel', now(),
    jsonb_build_array(jsonb_build_object('user_id', auth.uid(), 'amount_owed', 60)))).title
  from saved
$$;
select is(pg_temp.repay(), (select repayment from saved), 'repeat settlement returns original ID');
select is((select (public.create_settlement(space_id, member_id, owner_id, 20, now(), request_id)).amount
  from fixture), 50::numeric, 'retry does not change the amount or participants');
select is((select count(*) from public.settlements), 1::bigint, 'only one settlement after retries');
select is((select created_by from public.settlements), auth.uid(), 'server records caller identity');
select throws_ok($$ select public.create_settlement(space_id, owner_id, owner_id, 1, now(), gen_random_uuid()) from fixture $$,
  'MM013', 'invalid_participants', 'no self-payment');
select throws_ok($$ select public.create_settlement(space_id, owner_id, outsider, 1, now(), gen_random_uuid()) from fixture $$,
  'MM013', 'invalid_participants', 'payee must belong to the space');
select throws_ok($$ select public.create_settlement(space_id, outsider, member_id, 1, now(), gen_random_uuid()) from fixture $$,
  'MM013', 'invalid_participants', 'payer must belong to the space');
select throws_ok($$ select public.create_settlement(space_id, owner_id, member_id, 1.234, now(), gen_random_uuid()) from fixture $$,
  'MM010', 'invalid_amount', 'settlements cannot round fractional paise');
select throws_ok($$ select public.create_settlement(space_id, owner_id, member_id, 1, now(), null) from fixture $$,
  'MM040', 'invalid_input', 'settlement requires a request ID');
select throws_ok($$ select public.create_settlement(gen_random_uuid(), owner_id, member_id, 1, now(), request_id) from fixture $$,
  'MM004', 'space_not_found', 'missing space');
select throws_ok($$ select public.create_settlement(space_id, owner_id, member_id, 1, now(), gen_random_uuid(), repeat('x', 201)) from fixture $$,
  'MM040', 'invalid_input', 'overlong note');

set local request.jwt.claim.sub = 'cccccccc-3333-4333-8333-333333333333';
select throws_ok('select pg_temp.bill()', 'MM002', 'not_member', 'outsider cannot add expense');
select throws_ok('select pg_temp.repay()', 'MM002', 'not_member', 'outsider cannot add settlement');
select throws_ok('select pg_temp.edit()', 'MM015', 'expense_not_found', 'outsider cannot edit');

set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select throws_ok('select pg_temp.edit()', 'MM003', 'forbidden_role', 'payer is not the creator');
select isnt(pg_temp.bill(), (select bill from saved), 'another caller can reuse an expense key independently');
select isnt(pg_temp.repay(), (select repayment from saved), 'another caller can reuse a settlement key independently');

set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
select public.change_role(space_id, member_id, 'admin') from fixture;
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select is(pg_temp.edit(), 'Train', 'promoted admin can edit a peer expense');
update public.spaces set archived_at = now() where id = (select space_id from fixture);
select throws_ok('select pg_temp.bill()', 'MM005', 'space_archived', 'archive blocks expense replay');
select throws_ok('select pg_temp.repay()', 'MM005', 'space_archived', 'archive blocks settlement replay');
select throws_ok('select pg_temp.edit()', 'MM005', 'space_archived', 'archive blocks edits');
update public.spaces set archived_at = null where id = (select space_id from fixture);
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
select throws_ok('select * from private.financial_requests', '42501', null, 'request keys are private');
delete from public.expenses where id = (select bill from saved);
delete from public.settlements where id = (select repayment from saved);
select throws_ok('select pg_temp.bill()', 'MM016', 'request_deleted', 'delayed expense retry cannot undo deletion');
select throws_ok('select pg_temp.repay()', 'MM016', 'request_deleted', 'delayed settlement retry cannot undo deletion');
select is((select count(*) from public.expenses where created_by = auth.uid()), 0::bigint, 'expense remains deleted');
select is((select count(*) from public.settlements where created_by = auth.uid()), 0::bigint, 'settlement remains deleted');
select is((select count(*) from public.expense_splits), 1::bigint, 'only the other creator''s split remains');
-- Exercise removal against a live expense, even though the first one was deleted.
update saved set bill = (select id from public.expenses);
select public.remove_member(space_id, member_id) from fixture;
select throws_ok('select pg_temp.bill()', 'MM016', 'request_deleted', 'deleted request takes precedence over removed payer');
select throws_ok('select pg_temp.repay()', 'MM016', 'request_deleted', 'deleted request takes precedence over removed payee');
select throws_ok($$ select public.create_settlement(space_id, owner_id, member_id, 1, now(), gen_random_uuid()) from fixture $$,
  'MM013', 'invalid_participants', 'removed payee cannot participate');
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select throws_ok('select pg_temp.bill()', 'MM002', 'not_member', 'removed creator cannot replay expense');
select throws_ok('select pg_temp.repay()', 'MM002', 'not_member', 'removed creator cannot replay settlement');
select throws_ok('select pg_temp.edit()', 'MM015', 'expense_not_found', 'removed admin loses edit rights');

reset role;
update public.profiles set deleted_at = now() where id = (select owner_id from fixture);
set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
select throws_ok('select pg_temp.bill()', 'MM001', 'not_authenticated', 'deleted user cannot save');
select throws_ok('select pg_temp.repay()', 'MM001', 'not_authenticated', 'deleted user cannot settle');
select throws_ok('select pg_temp.edit()', 'MM001', 'not_authenticated', 'deleted user cannot edit');
reset role;
select * from finish();
rollback;
