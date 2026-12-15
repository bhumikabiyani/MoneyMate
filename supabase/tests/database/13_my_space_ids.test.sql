begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

-- Signup creates a personal space for each user. User 1 owns four shared
-- spaces. User 2 is active in one, left one, was removed from one and
-- never joined the fourth. User 3 has no shared memberships.
insert into auth.users (id)
select ('15000000-0000-4000-8000-00000000000' || n)::uuid from generate_series(1, 3) n;

insert into public.spaces (id, type, kind, name, created_by)
select ('15000000-0000-4000-9000-00000000000' || n)::uuid, 'shared', 'family',
       'Space ' || n, '15000000-0000-4000-8000-000000000001'
from generate_series(1, 4) n;
insert into public.space_members (space_id, user_id, role)
select id, created_by, 'owner' from public.spaces
where created_by = '15000000-0000-4000-8000-000000000001' and type = 'shared';
insert into public.space_members (space_id, user_id, status, left_at) values
  ('15000000-0000-4000-9000-000000000001','15000000-0000-4000-8000-000000000002','active',null),
  ('15000000-0000-4000-9000-000000000002','15000000-0000-4000-8000-000000000002','left',now()),
  ('15000000-0000-4000-9000-000000000003','15000000-0000-4000-8000-000000000002','removed',now());
update public.spaces set archived_at = now() where id = '15000000-0000-4000-9000-000000000001';

select ok(not has_function_privilege('anon','public.get_my_space_ids(boolean)','execute'), 'anon denied');
select ok(not has_function_privilege('service_role','public.get_my_space_ids(boolean)','execute'), 'no service role grant');
set local role authenticated;
select throws_ok('select public.get_my_space_ids(true)', 'MM001', 'not_authenticated', 'missing JWT');
set local request.jwt.claim.sub = '15000000-0000-4000-8000-000000000009';
select throws_ok('select public.get_my_space_ids()', 'MM001', 'not_authenticated', 'missing profile');

set local request.jwt.claim.sub = '15000000-0000-4000-8000-000000000002';
select is(public.get_my_space_ids(), array(select id from public.spaces order by id),
  'default matches visible spaces, including archived active memberships');
select is(cardinality(public.get_my_space_ids()), 2, 'personal and active shared space only');
select is(public.get_my_space_ids(false), public.get_my_space_ids(), 'false matches default');
select is(public.get_my_space_ids(null), public.get_my_space_ids(), 'null does not opt in');
select is(public.get_my_space_ids(p_include_former => true),
  array(select id from public.spaces
        union all select '15000000-0000-4000-9000-000000000002'::uuid
        union all select '15000000-0000-4000-9000-000000000003'::uuid order by 1),
  'includes left and removed IDs exactly once, excludes unrelated spaces');
select is((select count(*) from public.space_members where status <> 'active'), 0::bigint,
  'former membership rows remain hidden');
select is((select count(*) from public.spaces where id in
  ('15000000-0000-4000-9000-000000000002','15000000-0000-4000-9000-000000000003')),
  0::bigint, 'former space details remain hidden');
select throws_ok($$select public.get_my_space_ids(true, auth.uid())$$, '42883', null,
  'caller cannot pass a target user');

set local request.jwt.claim.sub = '15000000-0000-4000-8000-000000000003';
select is(public.get_my_space_ids(true), array(select id from public.spaces where type='personal'),
  'another account sees only its own personal space');
reset role;
delete from public.spaces where created_by = '15000000-0000-4000-8000-000000000003';
update public.profiles set deleted_at = now() where id = '15000000-0000-4000-8000-000000000002';
set local role authenticated;
select is(public.get_my_space_ids(true), '{}'::uuid[], 'no memberships returns an empty array');
set local request.jwt.claim.sub = '15000000-0000-4000-8000-000000000002';
select throws_ok('select public.get_my_space_ids(true)', 'MM001', 'not_authenticated',
  'stale JWT after profile deletion cannot read even retained memberships');
select * from finish();
rollback;
