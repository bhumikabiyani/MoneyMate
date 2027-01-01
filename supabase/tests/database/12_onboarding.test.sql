begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

insert into auth.users (id) select ('90000000-0000-4000-8000-00000000000' || n)::uuid
  from generate_series(1, 8) n;
delete from public.space_members where user_id = '90000000-0000-4000-8000-000000000006';
update public.profiles set usage_intent='partner', onboarding_completed_at=now()
  where id='90000000-0000-4000-8000-000000000007';
delete from public.spaces where created_by = '90000000-0000-4000-8000-000000000003';
update public.profiles set deleted_at = now() where id = '90000000-0000-4000-8000-000000000004';

set local role authenticated;
select throws_ok($$ select public.complete_onboarding('A','X','just_me') $$, 'MM001', 'not_authenticated', 'no JWT');
set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000003';
select throws_ok($$ select public.complete_onboarding('A','X','family','Home') $$, 'MM004', 'space_not_found', 'missing personal space');
select is((public.get_my_profile()).onboarding_completed_at, null, 'missing space leaves profile unfinished');
set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000004';
select throws_ok($$ select public.complete_onboarding('A','X','just_me') $$, 'MM001', 'not_authenticated', 'deleted profile');

set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000006';
select throws_ok($$ select public.complete_onboarding('A','X','just_me') $$, 'MM004', 'space_not_found', 'missing owner membership');
set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000007';
select is((public.complete_onboarding('A','X','partner','Home')).shared_space_id, null, 'legacy completion has no inferred ID');
select is((select count(*) from public.spaces), 1::bigint, 'legacy completion does not recreate a shared space');

set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000008';
select throws_ok($$ select public.complete_onboarding('A','','just_me') $$, 'MM040', 'invalid_input', 'empty avatar');
select throws_ok($$ select public.complete_onboarding('A','   ','just_me') $$, 'MM040', 'invalid_input', 'blank avatar');
select throws_ok($$ select public.complete_onboarding('A',repeat('a',17),'just_me') $$,
  'MM040', 'invalid_input', '17 characters exceed the avatar limit');
-- Each joined emoji contains three code points (woman, ZWJ, laptop).
select throws_ok($$ select public.complete_onboarding('A',repeat('👩‍💻',6),'just_me') $$,
  'MM040', 'invalid_input', 'six joined emoji exceed 16 code points');
select lives_ok($$ select public.complete_onboarding('A',repeat('👩‍💻',5) || '🙂','just_me') $$,
  'exactly 16 code points accepted');
select is((public.get_my_profile()).avatar, repeat('👩‍💻',5) || '🙂', 'joined emoji stored intact');

set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000001';
select throws_ok($$ select public.complete_onboarding(E'\t','X','just_me') $$, 'MM040', 'invalid_input', 'blank name');
select throws_ok($$ select public.complete_onboarding('A',null,'just_me') $$, 'MM040', 'invalid_input', 'missing avatar');
select throws_ok($$ select public.complete_onboarding('A','X',null) $$, 'MM040', 'invalid_input', 'missing choice');
select throws_ok($$ select public.complete_onboarding('A','X','just_me','Home') $$, 'MM040', 'invalid_input', 'unexpected shared name');
select throws_ok($$ select public.complete_onboarding('A','X','family') $$, 'MM040', 'invalid_input', 'missing shared name');
select throws_ok($$ select public.complete_onboarding('A','X','family',repeat('a',61)) $$, 'MM040', 'invalid_input', 'long shared name');
select is((public.complete_onboarding(' Solo ',' X ','just_me')).shared_space_id, null, 'individual has no shared space');
select is((public.complete_onboarding('New','Y','partner','Home')).usage_intent::text, 'just_me', 'cannot change choice by replay');
select is((select count(*) from public.spaces), 1::bigint, 'individual keeps only personal space');
select ok((select display_name='Solo' and avatar='X' and onboarding_completed_at is not null
  from public.get_my_profile()), 'normalized profile saved');
select throws_ok($$ update public.profiles set onboarding_completed_at=null where id=auth.uid() $$,
  '42501', null, 'client cannot reset completion');

set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000002';
create temporary table receipt as select * from public.complete_onboarding('Both','🙂','partner',' Home ');
select is((select personal_space_id from receipt), (select id from public.spaces where type='personal'), 'returns own personal space');
select ok(exists(select from receipt r join public.spaces s on s.id=r.shared_space_id
  join public.space_members m on m.space_id=s.id where s.kind='couple' and s.name='Home'
  and m.user_id=auth.uid() and m.role='owner' and m.status='active'), 'partner creates couple with active owner');
update public.profiles set display_name='Edited' where id=auth.uid();
select public.create_space('Home','couple');
select results_eq($$ select * from public.complete_onboarding('Old','Y','just_me') $$,
  $$ select * from receipt $$, 'later ordinary creation does not change receipt');
select is((public.get_my_profile()).display_name, 'Edited', 'retry preserves later edits');
select is((select count(*) from public.spaces where type='shared'), 2::bigint, 'ordinary creation is independent');

-- Fail after create_space to prove both the space and the profile roll back.
reset role;
create function pg_temp.fail_finish() returns trigger language plpgsql as $$
begin raise exception 'forced write failure'; end;
$$;
create trigger fail_finish before update on public.profiles for each row execute function pg_temp.fail_finish();
set local role authenticated;
set local request.jwt.claim.sub = '90000000-0000-4000-8000-000000000005';
select throws_ok($$ select public.complete_onboarding('R','X','roommates','Flat') $$,
  'P0001', 'forced write failure', 'late failure aborts entire completion');
select ok((select count(*)=1 from public.spaces) and (public.get_my_profile()).onboarding_completed_at is null,
  'no partial state after failure');
reset role;
drop trigger fail_finish on public.profiles;
set local role authenticated;
select public.complete_onboarding('R','X','roommates','Flat');
select is((select kind::text from public.spaces where type='shared'), 'roommates', 'roommates can retry after rollback');

select * from finish();
rollback;
