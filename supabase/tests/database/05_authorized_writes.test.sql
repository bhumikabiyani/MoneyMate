-- Exercise the same client role for successful writes and policy denials.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id) values
  ('aaaaaaaa-1111-4111-8111-111111111111'),
  ('bbbbbbbb-2222-4222-8222-222222222222');
insert into public.spaces (id, type, kind, name, created_by)
values ('cccccccc-3333-4333-8333-333333333333', 'shared', 'family', 'Home', 'aaaaaaaa-1111-4111-8111-111111111111');
insert into public.space_members (space_id, user_id, role) values
  ('cccccccc-3333-4333-8333-333333333333', 'aaaaaaaa-1111-4111-8111-111111111111', 'owner'),
  ('cccccccc-3333-4333-8333-333333333333', 'bbbbbbbb-2222-4222-8222-222222222222', 'member');

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
select lives_ok($$
  insert into public.categories (space_id, name, icon, created_by)
  values ('cccccccc-3333-4333-8333-333333333333', 'Lunch', 'L', auth.uid())
$$, 'member can create a shared category');
create temp table lunch on commit drop as
  select id from public.categories where name = 'Lunch' and created_by = auth.uid();

select lives_ok($$
  insert into public.savings (user_id, title, amount_saved, category_id, date)
  values (auth.uid(), 'Packed lunch', 75, (select id from lunch), now())
$$, 'member can create a saving with a visible category');
select is((select amount_saved from public.savings), 75::numeric, 'owner can read the saved amount');

select lives_ok($$
  insert into public.budgets (user_id, category_id, monthly_limit)
  values (auth.uid(), (select id from lunch), 900)
  on conflict (user_id, category_id) do update set monthly_limit = excluded.monthly_limit
$$, 'member can create a budget');
insert into public.budgets (user_id, category_id, monthly_limit)
values (auth.uid(), (select id from lunch), 1000)
on conflict (user_id, category_id) do update set monthly_limit = excluded.monthly_limit;
select is((select monthly_limit from public.budgets), 1000::numeric, 'upsert updates the existing budget');
select throws_ok($$ delete from public.categories where id = (select id from lunch) $$,
  '23503', null, 'a referenced category cannot be deleted');
select throws_ok($$ update public.savings set user_id = 'aaaaaaaa-1111-4111-8111-111111111111' $$,
  '42501', null, 'cannot reassign a saving to a peer');
select throws_ok($$ update public.budgets set user_id = 'aaaaaaaa-1111-4111-8111-111111111111' $$,
  '42501', null, 'cannot reassign a budget to a peer');

with changed as (update public.savings set amount_saved = 80 returning amount_saved)
select is((select amount_saved from changed), 80::numeric, 'owner can edit a saving');
with removed as (delete from public.budgets returning id)
select is((select count(*) from removed), 1::bigint, 'owner can delete a budget');
delete from public.savings;
with removed as (delete from public.categories where id = (select id from lunch) returning id)
select is((select count(*) from removed), 1::bigint, 'creator can delete an unused category');

select public.register_push_token('phone', 'android');
select public.register_push_token('tablet', 'ios');
with removed as (delete from public.push_tokens where token = 'phone' returning token)
select is((select token from removed), 'phone', 'sign-out removes the current device');
select is((select token from public.push_tokens), 'tablet', 'the other device stays registered');
reset role;

-- Keep the payer and recipient identical so only the creator and role
-- determine which repayment the member can delete.
insert into public.settlements (space_id, paid_by, paid_to, amount, date, client_request_id, created_by)
select space_id, 'bbbbbbbb-2222-4222-8222-222222222222', 'aaaaaaaa-1111-4111-8111-111111111111',
       50, now(), gen_random_uuid(), user_id
from public.space_members where space_id = 'cccccccc-3333-4333-8333-333333333333';
insert into public.categories (space_id, name, icon, created_by)
select space_id, role::text, 'C', user_id from public.space_members
where space_id = 'cccccccc-3333-4333-8333-333333333333';

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
with removed as (delete from public.settlements where created_by <> auth.uid() returning id)
select is((select count(*) from removed), 0::bigint, 'being the payer does not allow deleting a peer settlement');
with removed as (delete from public.settlements where created_by = auth.uid() returning id)
select is((select count(*) from removed), 1::bigint, 'member can delete their own settlement');
with removed as (delete from public.categories where name = 'owner' returning id)
select is((select count(*) from removed), 0::bigint, 'member cannot delete a peer category');

set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
with removed as (delete from public.categories where name = 'member' returning id)
select is((select count(*) from removed), 1::bigint, 'owner can delete an unused peer category');
select public.change_role('cccccccc-3333-4333-8333-333333333333', 'bbbbbbbb-2222-4222-8222-222222222222', 'admin');
set local request.jwt.claim.sub = 'bbbbbbbb-2222-4222-8222-222222222222';
with removed as (delete from public.categories where name = 'owner' returning id)
select is((select count(*) from removed), 1::bigint, 'admin can delete an unused peer category');
with removed as (delete from public.categories where id = 'food' returning id)
select is((select count(*) from removed), 0::bigint, 'admin cannot delete built-in categories');
with removed as (delete from public.settlements where created_by <> auth.uid() returning id)
select is((select count(*) from removed), 1::bigint, 'admin can delete the peer settlement after promotion');
reset role;
select * from finish();
rollback;
