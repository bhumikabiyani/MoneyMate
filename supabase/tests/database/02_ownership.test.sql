-- Ownership rule and membership RPCs (issue #3, docs/API_CONTRACT.md §4).
-- One block per row of the "How each operation keeps the rule" table, plus the
-- deferred constraint trigger itself.
--   O = owner, D = admin, M = member, X = outsider, all in shared space S.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

insert into auth.users (id, email) values
  ('0a000000-0000-4000-8000-000000000001', 'o@example.test'),
  ('0d000000-0000-4000-8000-000000000001', 'd@example.test'),
  ('0e000000-0000-4000-8000-000000000001', 'm@example.test'),
  ('0f000000-0000-4000-8000-000000000001', 'x@example.test');

-- helper: act as a user for the rest of the transaction
create function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

-- ---------------------------------------------------------------- create_space
set local role authenticated;
select pg_temp.as_user('0a000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.create_space('   ', 'friends') $$, 'MM040', 'invalid_input', 'create_space rejects a blank name');
create temp table s on commit drop as select (public.create_space('Trip', 'friends')).id;
grant select on s to authenticated;
select is((select role::text from public.space_members where space_id = (select id from s) and user_id = '0a000000-0000-4000-8000-000000000001'), 'owner', 'create_space makes the caller owner');
reset role;

insert into public.space_members (space_id, user_id, role) values
  ((select id from s), '0d000000-0000-4000-8000-000000000001', 'admin'),
  ((select id from s), '0e000000-0000-4000-8000-000000000001', 'member');

-- ---------------------------------------------------------------- not signed in
select set_config('request.jwt.claims', '', true);
select throws_ok($$ select public.leave_space((select id from s)) $$, 'MM001', 'not_authenticated', 'RPCs need a signed-in user');

-- ---------------------------------------------------------------- personal spaces
set local role authenticated;
select pg_temp.as_user('0a000000-0000-4000-8000-000000000001');
create temp table personal on commit drop as select id from public.spaces where type = 'personal';
select throws_ok(
  $$ select public.change_role((select id from personal), auth.uid(), 'admin') $$,
  'MM006', 'personal_space_restricted', 'personal space roles are fixed');
select throws_ok(
  $$ select public.remove_member((select id from personal), auth.uid()) $$,
  'MM006', 'personal_space_restricted', 'personal space ownership cannot be removed');
select throws_ok(
  $$ select public.leave_space((select id from public.spaces where type = 'personal' and created_by = '0a000000-0000-4000-8000-000000000001')) $$,
  'MM006', 'personal_space_restricted', 'cannot leave a personal space');
with u as (update public.spaces set archived_at = now() where type = 'personal' returning 1)
select is((select count(*)::int from u), 0, 'clients cannot archive a personal space');
reset role;
select throws_ok(
  $$ update public.spaces set archived_at = now() where type = 'personal' $$,
  '23514', null, 'a personal space can never be archived, even by the server');

-- ---------------------------------------------------------------- outsider
set local role authenticated;
select pg_temp.as_user('0f000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.leave_space((select id from s)) $$, 'MM002', 'not_member', 'outsider cannot leave');
select throws_ok($$ select public.remove_member((select id from s), '0e000000-0000-4000-8000-000000000001') $$, 'MM002', 'not_member', 'outsider cannot remove');
select throws_ok($$ select public.leave_space(gen_random_uuid()) $$, 'MM004', 'space_not_found', 'unknown space');

-- ---------------------------------------------------------------- member
select pg_temp.as_user('0e000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.remove_member((select id from s), '0d000000-0000-4000-8000-000000000001') $$, 'MM003', 'forbidden_role', 'member cannot remove anyone');
select throws_ok($$ select public.change_role((select id from s), '0e000000-0000-4000-8000-000000000001', 'owner') $$, 'MM003', 'forbidden_role', 'member cannot take ownership');
select throws_ok($$ select * from public.list_space_invitations((select id from s)) $$, 'MM003', 'forbidden_role', 'member cannot list invitations');
with u as (update public.spaces set name = 'Mine now' where id = (select id from s) returning 1)
select is((select count(*)::int from u), 0, 'member cannot rename the space');

-- ---------------------------------------------------------------- admin
-- Restore the original memberships after checking admin boundaries.
savepoint admin_cases;
select pg_temp.as_user('0a000000-0000-4000-8000-000000000001');
select public.change_role((select id from s), '0e000000-0000-4000-8000-000000000001', 'admin');
select pg_temp.as_user('0d000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.remove_member((select id from s), '0e000000-0000-4000-8000-000000000001') $$,
  'MM003', 'forbidden_role', 'admin cannot remove another admin');
select pg_temp.as_user('0a000000-0000-4000-8000-000000000001');
select public.change_role((select id from s), '0e000000-0000-4000-8000-000000000001', 'member');
select pg_temp.as_user('0d000000-0000-4000-8000-000000000001');
select lives_ok($$ select public.remove_member((select id from s), '0e000000-0000-4000-8000-000000000001') $$,
  'admin can remove an ordinary member');
select is((select status::text from public.space_members where space_id = (select id from s)
  and user_id = '0e000000-0000-4000-8000-000000000001'), 'removed', 'admin removal retains the historical record');
select pg_temp.as_user('0e000000-0000-4000-8000-000000000001');
select is((select count(*) from public.spaces where id = (select id from s)), 0::bigint,
  'admin removal revokes access immediately');
rollback to admin_cases;
select pg_temp.as_user('0d000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.change_role((select id from s), '0e000000-0000-4000-8000-000000000001', 'admin') $$, 'MM003', 'forbidden_role', 'admin cannot change roles');
select throws_ok($$ select public.remove_member((select id from s), '0a000000-0000-4000-8000-000000000001') $$, 'MM003', 'forbidden_role', 'admin cannot remove the owner');
select is((select count(*)::int from public.list_space_invitations((select id from s))), 0, 'admin can list invitations');
with u as (update public.spaces set name = 'Trip 2026' where id = (select id from s) returning 1)
select is((select count(*)::int from u), 1, 'admin can rename the space');

-- ---------------------------------------------------------------- owner with other members
select pg_temp.as_user('0a000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.leave_space((select id from s)) $$, 'MM007', 'owner_must_transfer', 'owner with others must transfer before leaving');
select throws_ok($$ select public.remove_member((select id from s), '0a000000-0000-4000-8000-000000000001') $$, 'MM003', 'forbidden_role', 'owner cannot remove themselves');
select throws_ok($$ select public.change_role((select id from s), '0f000000-0000-4000-8000-000000000001', 'admin') $$, 'MM031', 'member_not_found', 'cannot change the role of a non-member');
select throws_ok($$ select public.change_role((select id from s), '0a000000-0000-4000-8000-000000000001', 'member') $$, 'MM032', 'invalid_role', 'owner cannot change their own role');

-- transfer: M becomes owner, O becomes admin
select is((select role::text from public.change_role((select id from s), '0e000000-0000-4000-8000-000000000001', 'owner')), 'owner', 'change_role to owner returns the new owner row');
select is((select role::text from public.space_members where space_id = (select id from s) and user_id = '0a000000-0000-4000-8000-000000000001'), 'admin', 'previous owner becomes admin');

-- old owner (now admin) leaves as an ordinary member
select lives_ok($$ select public.leave_space((select id from s)) $$, 'admin can leave');

-- new owner M removes admin D
select pg_temp.as_user('0e000000-0000-4000-8000-000000000001');
select lives_ok($$ select public.remove_member((select id from s), '0d000000-0000-4000-8000-000000000001') $$, 'owner can remove an admin');
reset role;

insert into public.space_invitations (space_id, token_hash, code_hash, created_by, expires_at)
values ((select id from s), 'th', 'ch', '0e000000-0000-4000-8000-000000000001', now() + interval '1 day');

-- ---------------------------------------------------------------- owner alone
set local role authenticated;
select pg_temp.as_user('0e000000-0000-4000-8000-000000000001');
select lives_ok($$ select public.leave_space((select id from s)) $$, 'sole owner can leave');
reset role;

select ok((select is_archived from public.spaces where id = (select id from s)), 'space is archived when its last member leaves');
select is((select count(*)::int from public.space_invitations where space_id = (select id from s) and revoked_at is null), 0, 'its pending invitations are revoked');
select is((select count(*)::int from public.space_members where space_id = (select id from s) and status = 'active'), 0, 'it has no active members or owner');

-- ---------------------------------------------------------------- the constraint trigger itself
create temp table s2 on commit drop as
  select (public.create_space('Raw', 'other')).id
  from (select set_config('request.jwt.claims', '{"sub":"0a000000-0000-4000-8000-000000000001"}', true)) _;

select throws_ok(
  $$ set constraints all immediate; update public.space_members set role = 'admin' where space_id = (select id from s2) $$,
  '23514', 'space_ownership_rule', 'a space with members but no owner is rejected');
select throws_ok(
  $$ set constraints all immediate; update public.space_members set status = 'left', left_at = now() where space_id = (select id from s2) $$,
  '23514', 'space_ownership_rule', 'a space with no members must be archived');

select * from finish();
rollback;
