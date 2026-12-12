-- Access isolation (issue #3): a non-member sees nothing of a space, removal
-- revokes access immediately, private tables stay private.
--   A = owner of shared space S, B = member of S, C = outsider.
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'b@example.test'),
  ('33333333-3333-4333-8333-333333333333', 'c@example.test');

insert into public.spaces (id, type, kind, name, created_by)
values ('aaaaaaaa-0000-4000-8000-000000000001', 'shared', 'roommates', 'S', '11111111-1111-4111-8111-111111111111');
insert into public.space_members (space_id, user_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'member');
insert into public.categories (id, space_id, name, icon, created_by)
values ('s-custom', 'aaaaaaaa-0000-4000-8000-000000000001', 'Rent', '🏠', '11111111-1111-4111-8111-111111111111');
insert into public.expenses (id, space_id, title, amount, paid_by, category_id, date, client_request_id, created_by)
values ('eeeeeeee-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Rent', 100, '11111111-1111-4111-8111-111111111111', 's-custom', now(), gen_random_uuid(), '11111111-1111-4111-8111-111111111111');
insert into public.expense_splits (expense_id, space_id, user_id, amount_owed) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 50),
  ('eeeeeeee-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 50);
insert into public.settlements (space_id, paid_by, paid_to, amount, date, client_request_id, created_by)
values ('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 50, now(), gen_random_uuid(), '22222222-2222-4222-8222-222222222222');
insert into public.budgets (user_id, category_id, monthly_limit) values ('11111111-1111-4111-8111-111111111111', 'food', 1000);
insert into public.savings (user_id, title, amount_saved, category_id, date) values ('11111111-1111-4111-8111-111111111111', 'Skipped coffee', 150, 'food', now());
insert into public.push_tokens (user_id, token, platform) values ('11111111-1111-4111-8111-111111111111', 'ExponentPushToken[a]', 'android');

-- ---------------------------------------------------------------- signed out
set local role anon;
select throws_ok('select count(*) from public.spaces', '42501', null, 'anon cannot read spaces');
select throws_ok('select count(*) from public.profiles', '42501', null, 'anon cannot read profiles');
reset role;

-- ---------------------------------------------------------------- C, outsider
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);

select is((select count(*)::int from public.spaces where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'outsider sees no space row');
select is((select count(*)::int from public.space_members where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'outsider sees no members');
select is((select count(*)::int from public.expenses where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'outsider sees no expenses');
select is((select count(*)::int from public.expense_splits where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'outsider sees no splits');
select is((select count(*)::int from public.settlements where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'outsider sees no settlements');
select is((select count(*)::int from public.categories where id = 's-custom'), 0, 'outsider sees no custom categories of the space');
select is((select count(*)::int from public.categories where space_id is null), 10, 'outsider still sees the built-in categories');
select is((select count(*)::int from public.profiles where id in ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')), 0, 'outsider sees no profiles of the space''s members');
select is((select count(*)::int from public.budgets), 0, 'outsider sees no one else''s budgets');
select is((select count(*)::int from public.savings), 0, 'outsider sees no one else''s savings');
select is((select count(*)::int from public.push_tokens), 0, 'outsider sees no one else''s push tokens');

with d as (delete from public.expenses where id = 'eeeeeeee-0000-4000-8000-000000000001' returning 1)
select is((select count(*)::int from d), 0, 'outsider cannot delete the space''s expense');
with u as (update public.spaces set name = 'Hacked' where id = 'aaaaaaaa-0000-4000-8000-000000000001' returning 1)
select is((select count(*)::int from u), 0, 'outsider cannot rename the space');
select throws_ok(
  $$ insert into public.categories (space_id, name, icon, created_by) values ('aaaaaaaa-0000-4000-8000-000000000001', 'X', 'x', '33333333-3333-4333-8333-333333333333') $$,
  '42501', null, 'outsider cannot add a category to the space');
select throws_ok(
  $$ insert into public.budgets (user_id, category_id, monthly_limit) values ('33333333-3333-4333-8333-333333333333', 's-custom', 10) $$,
  '42501', null, 'a budget cannot use another space''s custom category');
select throws_ok(
  $$ insert into public.push_tokens (user_id, token, platform) values ('11111111-1111-4111-8111-111111111111', 'ExponentPushToken[evil]', 'android') $$,
  '42501', null, 'cannot register a push token for someone else');
select throws_ok(
  $$ select * from public.list_space_invitations('aaaaaaaa-0000-4000-8000-000000000001') $$,
  'MM002', 'not_member', 'outsider cannot list the space''s invitations');
reset role;

-- ---------------------------------------------------------------- B, member
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.expenses where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1, 'member sees the space''s expense');
select is((select count(*)::int from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 1, 'member sees the other member''s profile');
select throws_ok(
  $$ update public.settlements set amount = 1 $$,
  '42501', null, 'member cannot edit a settlement');
reset role;

-- A removes B; B loses access in the same moment.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select lives_ok($$ select public.remove_member('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222') $$, 'owner removes the member');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.spaces where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'removed member no longer sees the space');
select is((select count(*)::int from public.expenses where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'removed member no longer sees its expenses');
select is((select count(*)::int from public.expense_splits where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'removed member no longer sees its splits, even their own');
reset role;

select * from finish();
rollback;
