-- Exercise the database boundary used by the invite screens. Acceptance and
-- single-use redemption belong to the invite-accept function in #6.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id) values
  ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000002');

set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-0000-4000-8000-000000000001';
create temp table home on commit drop as select (public.create_space('Home', 'family')).id;
create temp table trip on commit drop as select (public.create_space('Trip', 'friends')).id;
reset role;

insert into public.space_members (space_id, user_id, role)
select id, 'bbbbbbbb-0000-4000-8000-000000000002', 'admin' from home;

-- Exactly one pending invitation in each space. The owner can administer both.
insert into public.space_invitations
  (space_id, created_by, token_hash, code_hash, expires_at, revoked_at, accepted_at, accepted_by)
select home.id, auth.uid(), state, 'code-' || state,
       case when state = 'expired' then now() - interval '1 minute' else now() + interval '1 day' end,
       case when state = 'revoked' then now() end,
       case when state = 'used' then now() end,
       case when state = 'used' then 'bbbbbbbb-0000-4000-8000-000000000002'::uuid end
from home cross join (values ('pending'), ('expired'), ('revoked'), ('used')) states(state);

insert into public.space_invitations (space_id, created_by, token_hash, code_hash, expires_at)
select id, auth.uid(), 'trip', 'code-trip', now() + interval '1 day' from trip;
create temp table pending on commit drop as
  select id from public.space_invitations where token_hash = 'pending';
grant select on pending to authenticated;

set local role authenticated;
select throws_ok(
  $$ insert into public.space_invitations (space_id, created_by, token_hash, code_hash, expires_at)
     select id, auth.uid(), 'new', 'code-new', now() + interval '1 day' from home $$,
  '42501', null, 'owner cannot issue invitations directly');
select throws_ok('select token_hash, code_hash from public.space_invitations',
  '42501', null, 'even an owner cannot read invitation secrets directly');
select throws_ok('update public.space_invitations set accepted_at = now()',
  '42501', null, 'owner cannot mark invitations used directly');
select throws_ok('delete from public.space_invitations',
  '42501', null, 'owner cannot delete invitation history');
select results_eq(
  'select id from public.list_space_invitations((select id from home))',
  'select id from pending',
  'owner gets only the pending invitation for the requested space');
select is(
  (select array_agg(k order by k) from public.list_space_invitations((select id from home)) i
   cross join lateral jsonb_object_keys(to_jsonb(i)) as keys(k)),
  array['created_at','created_by','expires_at','id','invited_role'],
  'listing exposes only the five public metadata fields');

set local request.jwt.claim.sub = 'bbbbbbbb-0000-4000-8000-000000000002';
select results_eq(
  'select id from public.list_space_invitations((select id from home))',
  'select id from pending', 'admin sees the same pending invitation');
select throws_ok('select * from public.list_space_invitations((select id from trip))',
  'MM002', 'not_member', 'admin privileges are scoped to one space');

set local request.jwt.claim.sub = 'aaaaaaaa-0000-4000-8000-000000000001';
select public.change_role((select id from home), 'bbbbbbbb-0000-4000-8000-000000000002', 'member');
set local request.jwt.claim.sub = 'bbbbbbbb-0000-4000-8000-000000000002';
select throws_ok('select * from public.list_space_invitations((select id from home))',
  'MM003', 'forbidden_role', 'demotion immediately revokes invitation access');

set local request.jwt.claim.sub = 'aaaaaaaa-0000-4000-8000-000000000001';
select public.remove_member((select id from home), 'bbbbbbbb-0000-4000-8000-000000000002');
set local request.jwt.claim.sub = 'bbbbbbbb-0000-4000-8000-000000000002';
select throws_ok('select * from public.list_space_invitations((select id from home))',
  'MM002', 'not_member', 'removed admin cannot list invitations');
reset role;

select * from finish();
rollback;
