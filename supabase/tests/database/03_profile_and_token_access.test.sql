begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id) values
  ('aaaaaaaa-1111-4111-8111-111111111111'),
  ('bbbbbbbb-2222-4222-8222-222222222222');
insert into public.spaces (id, type, kind, name, created_by)
values ('cccccccc-3333-4333-8333-333333333333', 'shared', 'family', 'Home', 'aaaaaaaa-1111-4111-8111-111111111111');
insert into public.space_members (space_id, user_id, role) values
  ('cccccccc-3333-4333-8333-333333333333', 'aaaaaaaa-1111-4111-8111-111111111111', 'owner'),
  ('cccccccc-3333-4333-8333-333333333333', 'bbbbbbbb-2222-4222-8222-222222222222', 'member');

insert into public.expenses (id, space_id, title, amount, paid_by, category_id, date, client_request_id, created_by)
values ('dddddddd-4444-4444-8444-444444444444', 'cccccccc-3333-4333-8333-333333333333', 'Lunch', 50,
  'aaaaaaaa-1111-4111-8111-111111111111', 'food', now(), gen_random_uuid(), 'aaaaaaaa-1111-4111-8111-111111111111');
select throws_ok($$
  insert into public.expense_splits (expense_id, space_id, user_id, amount_owed)
  select 'dddddddd-4444-4444-8444-444444444444', id, created_by, 50 from public.spaces
  where type = 'personal' and created_by = 'aaaaaaaa-1111-4111-8111-111111111111'
$$, '23503', null, 'a shared expense cannot have a split in a personal space');

set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
update public.profiles set usage_intent = 'just_me' where id = auth.uid();
select is((public.get_my_profile()).usage_intent::text, 'just_me', 'own onboarding answers are available');
select lives_ok($$ select public.register_push_token('test-device', 'android') $$, 'register device');
select lives_ok($$ select public.register_push_token('test-device', 'android') $$, 'refresh device');
select is((select count(*) from public.push_tokens), 1::bigint, 'refresh keeps a single row');

set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select is((select count(*) from (select id, display_name, avatar, deleted_at from public.profiles) p),
  2::bigint, 'shared members can read display fields');
select throws_ok('select usage_intent from public.profiles', '42501', null, 'private intent is hidden');
select throws_ok('select onboarding_completed_at from public.profiles', '42501', null, 'onboarding timestamp is hidden');
select is((public.get_my_profile()).id, auth.uid(), 'profile RPC always returns the caller');
-- B signs in on A's phone without A's sign-out cleanup having run.
select lives_ok($$ select public.register_push_token('test-device', 'ios') $$,
  'a new account takes over a device that never unregistered');
select is((select user_id from public.push_tokens where token = 'test-device'), auth.uid(), 'new account owns token');
select is((select platform::text from public.push_tokens where token = 'test-device'), 'ios', 'takeover refreshes the platform');

set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
select is((select count(*) from public.push_tokens), 0::bigint, 'the previous account no longer has the device');

set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select throws_ok($$ select public.register_push_token(repeat('x', 256), 'android') $$,
  'MM040', 'invalid_input', 'tokens longer than 255 characters are rejected');
select throws_ok($$ select public.register_push_token('   ', 'android') $$,
  'MM040', 'invalid_input', 'blank tokens are rejected');

-- Ten more devices: the cap keeps the ten most recently seen.
select lives_ok($$ select public.register_push_token('device-' || n, 'android') from generate_series(1, 10) n $$,
  'register ten more devices');
select is((select count(*) from public.push_tokens), 10::bigint, 'at most ten devices per user');
select is((select count(*) from public.push_tokens where token = 'test-device'), 0::bigint, 'the stalest device is dropped');
select is((select count(*) from public.push_tokens where token = 'device-10'), 1::bigint, 'the newest device is kept');

-- Keep the JWT and membership to isolate the deleted-profile check.
reset role;
update public.profiles set deleted_at = now() where id = 'bbbbbbbb-2222-4222-8222-222222222222';
set local role authenticated;
select is((select count(*) from public.spaces), 0::bigint, 'deleted caller loses space reads');
select is((select count(*) from public.push_tokens), 0::bigint, 'deleted caller loses private reads');
select throws_ok('select public.get_my_profile()', 'MM001', 'not_authenticated',
  'deleted caller cannot load their full profile through the RPC');
select throws_ok($$ insert into public.budgets(user_id, category_id, monthly_limit) values (auth.uid(), 'food', 20) $$,
  '42501', null, 'deleted caller cannot write a budget');
select throws_ok($$ select public.create_space('New', 'family') $$,
  'MM001', 'not_authenticated', 'deleted caller cannot create spaces');
select throws_ok($$ select public.register_push_token('new-device', 'android') $$,
  'MM001', 'not_authenticated', 'deleted caller cannot register devices');
select * from finish();
rollback;
