-- Access isolation (issue #3): a non-member sees nothing of a space, removal
-- revokes access immediately, private tables stay private.
--   A = owner of shared space S, B = member of S, C = outsider.
begin;
create extension if not exists pgtap with schema extensions;
-- Exercise each table as anon, including newly added tables.
select plan(59 + (select count(*)::int from pg_tables where schemaname = 'public'));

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
select throws_ok(format('select count(*) from public.%I', tablename),
                 '42501', null, 'anon cannot read ' || tablename)
from pg_tables where schemaname = 'public' order by tablename;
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
select throws_ok(
  $$ select public.change_role('aaaaaaaa-0000-4000-8000-000000000001', auth.uid(), 'owner') $$,
  'MM002', 'not_member', 'outsider cannot change roles');
select throws_ok(
  $$ insert into public.space_members (space_id, user_id) values ('aaaaaaaa-0000-4000-8000-000000000001', auth.uid()) $$,
  '42501', null, 'outsider cannot join by inserting a membership');
reset role;

-- ---------------------------------------------------------------- B, member
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.expenses where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1, 'member sees the space''s expense');
select is((select count(*)::int from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 1, 'member sees the other member''s profile');
select throws_ok(
  $$ update public.settlements set amount = 1 $$,
  '42501', null, 'member cannot edit a settlement');

-- Shared membership allows financial history, but private rows stay personal.
select is((select count(*)::int from public.expense_splits), 2, 'member sees both shares');
select is((select count(*)::int from public.settlements), 1, 'member sees the repayment');
select is((select count(*)::int from public.categories where id = 's-custom'), 1, 'member sees custom categories');
select is((select count(*)::int from public.savings), 0, 'member cannot see owner savings');
select is((select count(*)::int from public.budgets), 0, 'member cannot see owner budgets');
select is((select count(*)::int from public.push_tokens), 0, 'member cannot see owner tokens');
select throws_ok(
  $$ insert into public.savings (user_id, title, amount_saved, category_id, date)
     values ('11111111-1111-4111-8111-111111111111', 'Coffee', 20, 'food', now()) $$,
  '42501', null, 'member cannot create savings for a peer');
select throws_ok(
  $$ insert into public.budgets (user_id, category_id, monthly_limit)
     values ('11111111-1111-4111-8111-111111111111', 'travel', 500) $$,
  '42501', null, 'member cannot budget for a peer');
with changed as (update public.profiles set display_name = 'Other' where id = '11111111-1111-4111-8111-111111111111' returning id)
select is((select count(*)::int from changed), 0, 'member cannot edit a visible peer profile');
with changed as (update public.budgets set monthly_limit = 1 returning id)
select is((select count(*)::int from changed), 0, 'member cannot change owner budgets');
with removed as (delete from public.savings returning id)
select is((select count(*)::int from removed), 0, 'member cannot delete owner savings');
with removed as (delete from public.push_tokens returning id)
select is((select count(*)::int from removed), 0, 'member cannot unregister owner devices');
with removed as (delete from public.expenses returning id)
select is((select count(*)::int from removed), 0, 'member cannot delete a peer expense');
select throws_ok(
  $$ update public.space_members set role = 'admin' where user_id = auth.uid() $$,
  '42501', null, 'member cannot directly promote their membership');
select throws_ok(
  $$ update public.expense_splits set amount_owed = 0 where user_id = auth.uid() $$,
  '42501', null, 'member cannot directly change their share');
select throws_ok(
  $$ insert into public.categories (space_id, name, icon, created_by)
     values ('aaaaaaaa-0000-4000-8000-000000000001', 'Other', 'x', '11111111-1111-4111-8111-111111111111') $$,
  '42501', null, 'member cannot attribute a category to a peer');
reset role;

-- A removes B; B loses access in the same moment.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select is((select monthly_limit from public.budgets), 1000::numeric, 'owner sees original budget');
select is((select amount_saved from public.savings), 150::numeric, 'owner sees original saving');
select is((select token from public.push_tokens), 'ExponentPushToken[a]', 'owner sees registered device');
with changed as (update public.budgets set monthly_limit = 1200 where user_id = auth.uid() returning id)
select is((select count(*)::int from changed), 1, 'owner can update their budget');
with removed as (delete from public.savings where user_id = auth.uid() returning id)
select is((select count(*)::int from removed), 1, 'owner can delete their saving');
select lives_ok($$ select public.remove_member('aaaaaaaa-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222') $$, 'owner removes the member');
select is((select count(*)::int from public.profiles where id = '22222222-2222-4222-8222-222222222222'),
  1, 'owner still sees former member for historical balances');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.spaces where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'removed member no longer sees the space');
select is((select count(*)::int from public.expenses where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'removed member no longer sees its expenses');
select is((select count(*)::int from public.expense_splits where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'removed member no longer sees its splits, even their own');
select is((select count(*)::int from public.space_members where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  0, 'removed member loses the member list');
select is((select count(*)::int from public.profiles where id = '11111111-1111-4111-8111-111111111111'),
  0, 'removed member loses peer profile visibility');
select is((select count(*)::int from public.categories where id = 's-custom'), 0, 'removed member loses categories');
select is((select count(*)::int from public.settlements), 0, 'removed member loses settlements');
with removed as (delete from public.settlements where created_by = auth.uid() returning id)
select is((select count(*)::int from removed), 0, 'removed creator cannot delete the repayment');
select throws_ok(
  $$ insert into public.categories (space_id, name, icon, created_by)
     values ('aaaaaaaa-0000-4000-8000-000000000001', 'New', 'x', auth.uid()) $$,
  '42501', null, 'removed member cannot add a category');
select throws_ok(
  $$ select public.leave_space('aaaaaaaa-0000-4000-8000-000000000001') $$,
  'MM002', 'not_member', 'removed member cannot use membership RPCs');
select is((select count(*)::int from public.spaces where type = 'personal'), 1, 'personal space stays accessible');

-- The same owner can delete a settlement only while the space is writable.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
update public.spaces set archived_at = now() where id = 'aaaaaaaa-0000-4000-8000-000000000001';
with removed as (delete from public.settlements where space_id = 'aaaaaaaa-0000-4000-8000-000000000001' returning id)
select is((select count(*)::int from removed), 0, 'archiving prevents owner settlement deletion');
select is((select count(*) from public.settlements where space_id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  1::bigint, 'archived settlement stays readable after the zero-row delete');
update public.spaces set archived_at = null where id = 'aaaaaaaa-0000-4000-8000-000000000001';
with removed as (delete from public.settlements where space_id = 'aaaaaaaa-0000-4000-8000-000000000001' returning id)
select is((select count(*)::int from removed), 1, 'unarchiving restores owner settlement deletion');
reset role;

select * from finish();
rollback;
