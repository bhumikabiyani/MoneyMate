-- Notification details: who gets which names, amounts and share, and the opt-out.
-- Seeded Asha owns Flat 4B, Ben is a member, Chen is an outsider.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.person(n text) returns uuid language sql as $$
  select ('00000000-0000-4000-a000-00000000000' || n)::uuid
$$;
create function pg_temp.flat() returns uuid language sql as $$
  select '00000000-0000-4000-b000-000000000001'::uuid
$$;

-- Chen joins, so a bill can leave someone out.
insert into public.space_members (space_id, user_id) values (pg_temp.flat(), pg_temp.person('c'));
insert into public.push_tokens (user_id, token, platform)
  select pg_temp.person(n), 'ExpoPushToken[details-' || n || ']', 'android' from unnest(array['a','b','c']) n;

create function pg_temp.details(actor text, recipient text, event text, entity uuid) returns jsonb language sql as $$
  select b->0->'details' from public.edge_push_batch(pg_temp.person(actor), pg_temp.flat(),
    (select jsonb_agg(jsonb_build_object('id', id, 'user_id', user_id, 'last_seen_at', last_seen_at))
     from public.push_tokens where user_id = pg_temp.person(recipient)), event, entity) b
$$;

create temp table ids as select
  '00000000-0000-4000-c000-000000000002'::uuid as bill, -- Ben added Electricity, 850.50 split with Asha
  (select id from public.settlements where space_id = pg_temp.flat()) as paid; -- Ben paid Asha 100

select is(pg_temp.details('b', 'a', 'expense_created', bill), jsonb_build_object(
  'space', 'Flat 4B', 'title', 'Electricity', 'amount', 850.50, 'by', 'Ben', 'by_you', false, 'share', 425.25),
  'a recipient gets the space, title, amount, person and their own share') from ids;
select is(pg_temp.details('b', 'c', 'expense_created', bill)->'share', 'null'::jsonb,
  'someone outside the split has no share') from ids;
select is(pg_temp.details('b', 'a', 'settlement_created', paid), jsonb_build_object(
  'space', 'Flat 4B', 'amount', 100.00, 'from', 'Ben', 'from_you', false, 'to', 'Asha', 'to_you', true),
  'the person who was paid is marked') from ids;
select is(pg_temp.details('b', 'c', 'settlement_created', paid)->'to_you', 'false'::jsonb,
  'other members are not marked as paid') from ids;

select is(pg_temp.details('b', 'a', 'settlement_created', bill), 'null'::jsonb, 'an event cannot describe another kind of entry') from ids;
select is(pg_temp.details('b', 'a', 'expense_created', gen_random_uuid()), 'null'::jsonb, 'a missing entry has no details');
insert into public.expenses (id, space_id, title, amount, paid_by, category_id, date, client_request_id, created_by)
  select '00000000-0000-4000-c000-00000000000f', id, 'Private gift', 5, created_by, 'food', now(), gen_random_uuid(), created_by
  from public.spaces where type = 'personal' and created_by = pg_temp.person('b');
select is(pg_temp.details('b', 'a', 'expense_created', '00000000-0000-4000-c000-00000000000f'), 'null'::jsonb,
  'an entry from another space is never described');
select is(public.edge_push_batch(pg_temp.person('b'), pg_temp.flat(),
  (select jsonb_agg(to_jsonb(t)) from public.push_tokens t where user_id = pg_temp.person('a')))#>'{0,details}',
  'null'::jsonb, 'an older Edge Function call still works, without details');

-- The opt-out.
select ok((select bool_and(push_details) from public.profiles), 'details are on for everyone to begin with');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-a000-00000000000a';
select ok((public.get_my_profile()).push_details, 'the choice is returned with the own profile');
select public.set_push_details(false);
select ok(not (public.get_my_profile()).push_details, 'turning it off is saved');
select throws_ok('select public.set_push_details(null)', 'MM040', 'invalid_input', 'a choice is required');
select throws_ok('select push_details from public.profiles', '42501', null, 'nobody can read who turned it off');
select throws_ok('update public.profiles set push_details = true', '42501', null, 'only the function writes it');
reset role;
select is((select count(*) from public.profiles where not push_details), 1::bigint, 'nobody else changes');
select is(pg_temp.details('b', 'a', 'expense_created', bill), 'null'::jsonb, 'off: nothing to name in the next notification') from ids;
select is(pg_temp.details('b', 'c', 'expense_created', bill)->>'title', 'Electricity', 'others still get details') from ids;
set local role authenticated;
select public.set_push_details(true);
reset role;
select is(pg_temp.details('b', 'a', 'expense_created', bill)->>'title', 'Electricity', 'turning it back on restores them') from ids;

select ok(not has_function_privilege('anon', 'public.set_push_details(boolean)', 'execute'), 'signed-out callers cannot set it');
select ok(not has_function_privilege('authenticated', 'private.push_details(uuid,text,uuid,uuid)', 'execute'),
  'clients cannot look up details');
select * from finish();
rollback;
