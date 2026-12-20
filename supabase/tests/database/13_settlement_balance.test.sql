-- #41: a settlement is checked against the balance the client saw, so two
-- settlements of one debt can't both be recorded.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id) values
  ('dddddddd-4444-4444-8444-444444444444'),
  ('eeeeeeee-5555-4555-8555-555555555555');

set local role authenticated;
set local request.jwt.claim.sub = 'dddddddd-4444-4444-8444-444444444444';
create temp table fixture on commit drop as
select (public.create_space('Flat', 'friends')).id as space_id, auth.uid() as a,
       'eeeeeeee-5555-4555-8555-555555555555'::uuid as b;
reset role;
insert into public.space_members (space_id, user_id) select space_id, b from fixture;
set local role authenticated;

-- A paid ₹10 for B: B owes A ₹10.
select public.create_expense(space_id, 'Snacks', 10, a, 'food', now(),
  jsonb_build_array(jsonb_build_object('user_id', b, 'amount_owed', 10)), gen_random_uuid()) from fixture;

create function pg_temp.net(p_user uuid) returns numeric language sql as $$
  select private.member_net_balance(space_id, p_user) from fixture
$$;
create function pg_temp.settle(p_actor uuid, p_request uuid, p_expected numeric) returns uuid
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_actor::text, true);
  return (select (public.create_settlement(space_id, b, a, 10, now(), p_request, null, p_expected)).id from fixture);
end;
$$;

reset role;
select is(pg_temp.net((select b from fixture)), -10::numeric, 'B owes ₹10');
select is(pg_temp.net((select a from fixture)), 10::numeric, 'A is owed ₹10');
set local role authenticated;

-- Both people record "B pays A ₹10" from the same ₹10 debt, with their own request IDs.
-- The space lock orders them; the second sees the first and is refused.
create temp table first_try on commit drop as
select r as request, pg_temp.settle((select b from fixture), r, -10) as id from (select gen_random_uuid() as r) x;
select isnt((select id from first_try), null, 'the first settlement is recorded');
select throws_ok($$ select pg_temp.settle((select a from fixture), gen_random_uuid(), -10) $$,
  'MM017', 'balance_changed', 'the second settlement of the same debt is refused');
select throws_ok($$ select pg_temp.settle((select b from fixture), gen_random_uuid(), -10) $$,
  'MM017', 'balance_changed', 'the same person sending it twice is refused too');
select is((select count(*) from public.settlements where space_id = (select space_id from fixture)), 1::bigint,
  'only one settlement is stored');

reset role;
select is(pg_temp.net((select b from fixture)), 0::numeric, 'B''s balance is zero');
select is(pg_temp.net((select a from fixture)), 0::numeric, 'A''s balance is zero');
set local role authenticated;

-- A lost response is retried with its own request ID: it returns the stored row,
-- even though the balance it carries is now out of date.
select is(pg_temp.settle((select b from fixture), (select request from first_try), -10), (select id from first_try),
  'a retry of the recorded request returns it');

-- A genuine later payment sends the balance seen now and is recorded.
select isnt(pg_temp.settle((select b from fixture), gen_random_uuid(), 0), null,
  'a later payment against the current balance is recorded');
reset role;
select is(pg_temp.net((select b from fixture)), 10::numeric, 'B paid ahead by ₹10');
set local role authenticated;

-- Clients that don't send a balance (older builds) behave as before.
set local request.jwt.claim.sub = 'dddddddd-4444-4444-8444-444444444444';
select isnt((select (public.create_settlement(space_id, b, a, 1, now(), gen_random_uuid())).id from fixture), null,
  'a settlement without an expected balance is still accepted');

select throws_ok($$ select public.create_settlement(space_id, b, a, 1, now(), gen_random_uuid(), null, 1.234) from fixture $$,
  'MM040', 'invalid_input', 'the expected balance has cent precision');
select throws_ok($$ select public.create_settlement(space_id, b, a, 1, now(), gen_random_uuid(), null, 'NaN') from fixture $$,
  'MM040', 'invalid_input', 'the expected balance is a number');
select throws_ok($$ select public.create_settlement(space_id, b, a, 1, now(), gen_random_uuid(), null, 'Infinity') from fixture $$,
  'MM040', 'invalid_input', 'the expected balance is finite');
select throws_ok('select private.member_net_balance(gen_random_uuid(), auth.uid())', '42501', null,
  'clients cannot call the balance helper');

reset role;
select * from finish();
rollback;
