-- Financial RPCs run with real client privileges. Synthetic users and the
-- failure-injection trigger disappear when this transaction rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(48);

insert into auth.users (id) values
  ('aaaaaaaa-1111-4111-8111-111111111111'),
  ('bbbbbbbb-2222-4222-8222-222222222222'),
  ('cccccccc-3333-4333-8333-333333333333');

set local role authenticated;
set local request.jwt.claim.sub = 'aaaaaaaa-1111-4111-8111-111111111111';
create temp table fixture on commit drop as
select (public.create_space('Home', 'family')).id as home,
       (select id from public.spaces where type = 'personal') as personal,
       auth.uid() as owner_id,
       'bbbbbbbb-2222-4222-8222-222222222222'::uuid as member_id,
       'cccccccc-3333-4333-8333-333333333333'::uuid as outsider,
       gen_random_uuid() as request_id;
reset role;
insert into public.space_members (space_id, user_id) select home, member_id from fixture;
insert into public.categories (id, space_id, name, icon, created_by)
select 'own-category', personal, 'Private', 'P', owner_id from fixture;

create function pg_temp.share(person uuid, amount numeric) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('user_id', person, 'amount_owed', amount))
$$;

-- Keep the request ID fresh unless a test is specifically replaying a request.
create function pg_temp.add_bill(
  shares jsonb, total numeric default 10, category text default 'food',
  title text default 'Lunch', request_id uuid default gen_random_uuid()
) returns uuid language sql as $$
  select (public.create_expense(home, title, total, owner_id, category, now(), shares, $5)).id
  from fixture
$$;

set local role authenticated;
create temp table original on commit drop as
select e.* from fixture f cross join lateral public.create_expense(
  f.home, '  Groceries  ', 10, f.member_id, 'food', now(),
  pg_temp.share(f.owner_id, 3.33) || pg_temp.share(f.member_id, 6.67),
  f.request_id, 'first', 'inbox') e;
select is((select title from original), 'Groceries', 'title is trimmed');
select is((select created_by from original), auth.uid(), 'caller is the creator even when another member paid');
select is((select source::text from original), 'inbox', 'source is preserved');
select results_eq('select amount_owed from public.expense_splits order by amount_owed',
  'values (3.33), (6.67)', 'both shares are stored exactly');
select is((select pg_temp.add_bill(null, -1, 'unknown', 'Changed', request_id) from fixture),
  (select id from original), 'replay returns the saved ID before validating changed payload');
select is((select count(*) from public.expenses), 1::bigint, 'retry creates no second expense');
select is((select title from public.expenses), 'Groceries', 'retry preserves the original expense');

select throws_ok($$ select pg_temp.add_bill('[]') $$, 'MM011', 'invalid_splits', 'empty array');
select throws_ok($$ select pg_temp.add_bill(null) $$, 'MM011', 'invalid_splits', 'null splits');
select throws_ok($$ select pg_temp.add_bill('{}') $$, 'MM011', 'invalid_splits', 'non-array splits');
select throws_ok($$ select pg_temp.add_bill('[null]') $$, 'MM011', 'invalid_splits', 'malformed element');
select throws_ok($$ select pg_temp.add_bill('[{"user_id":"invalid","amount_owed":10}]') $$,
  'MM012', 'split_user_not_member', 'malformed user ID');
select throws_ok($$ select pg_temp.add_bill('[{"amount_owed":10}]') $$,
  'MM012', 'split_user_not_member', 'missing user ID');
select throws_ok($$ select pg_temp.add_bill('[{"amount_owed":"10"}]') $$,
  'MM011', 'invalid_splits', 'amount must be a JSON number');
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(auth.uid(), 9.99)) $$,
  'MM011', 'invalid_splits', 'one paise short');
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(owner_id, -1) || pg_temp.share(member_id, 11)) from fixture $$,
  'MM011', 'invalid_splits', 'negative share even when total matches');
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(owner_id, 5.005) || pg_temp.share(member_id, 4.995)) from fixture $$,
  'MM011', 'invalid_splits', 'reject sub-paise shares before numeric rounding');
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(auth.uid(), 5) || pg_temp.share(auth.uid(), 5)) $$,
  'MM012', 'split_user_not_member', 'duplicate split member');
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(outsider, 10)) from fixture $$,
  'MM012', 'split_user_not_member', 'outsider split');
select throws_ok($$ select pg_temp.add_bill(null, 10, 'own-category') $$,
  'MM014', 'invalid_category', 'personal category cannot be used in shared space');
select throws_ok($$ select public.create_expense(home, 'Bill', 10, outsider, 'food', now(), null, gen_random_uuid()) from fixture $$,
  'MM013', 'invalid_participants', 'outsider payer');
select throws_ok(format('select pg_temp.add_bill(null, %L::numeric)', amount),
  'MM010', 'invalid_amount', 'reject invalid total ' || coalesce(amount, 'null'))
from unnest(array['0', '-10', '10.001', '10000000000', 'NaN', 'Infinity', null]) amount;
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(auth.uid(), 10), title => ' ') $$,
  'MM040', 'invalid_input', 'blank title');
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(auth.uid(), 10), request_id => null) $$,
  'MM040', 'invalid_input', 'missing request ID');

select throws_ok($$ select pg_temp.add_bill(pg_temp.share(auth.uid(), 10), title => E'\t\n') $$,
  'MM040', 'invalid_input', 'whitespace-only title');
select throws_ok($$ select public.create_expense(home, 'Bill', 10, owner_id, 'food', now(),
  pg_temp.share(owner_id, 10), gen_random_uuid(), repeat('x', 501)) from fixture $$,
  'MM040', 'invalid_input', 'overlong expense notes');
select throws_ok($$ select public.create_expense(home, 'Bill', 10, owner_id, 'food', 'infinity',
  pg_temp.share(owner_id, 10), gen_random_uuid()) from fixture $$,
  'MM040', 'invalid_input', 'nonfinite date');

select is((select (public.create_expense(personal, 'Lunch', 10, owner_id, 'own-category', now(),
  pg_temp.share(owner_id, 10), request_id)).space_id from fixture),
  (select personal from fixture), 'same request ID is independent across spaces');
select throws_ok($$ select public.create_expense(personal, 'Lunch', 10, owner_id, 'food', now(),
  pg_temp.share(member_id, 10), gen_random_uuid()) from fixture $$,
  'MM012', 'split_user_not_member', 'shared peer cannot participate in personal expenses');

-- Force an actual write error after validation. On edit this also exercises
-- rollback of the parent update and the deletion of the previous splits.
reset role;
create function pg_temp.reject_split() returns trigger language plpgsql as $$
begin
  raise exception 'forced split failure';
end;
$$;
create trigger reject_split after insert on public.expense_splits
  for each row execute function pg_temp.reject_split();
set local role authenticated;
create temp table retry_key on commit drop as select gen_random_uuid() as key;
select throws_ok($$ select pg_temp.add_bill(pg_temp.share(auth.uid(), 10), request_id => key) from retry_key $$,
  'P0001', 'forced split failure', 'late failure interrupts creation');
select is((select count(*) from public.expenses where space_id = (select home from fixture)),
  1::bigint, 'failed insert leaves no parent expense');
select throws_ok($$ select public.update_expense(id, 'Edited', 12, auth.uid(), 'food', now(),
  pg_temp.share(auth.uid(), 12)) from original $$,
  'P0001', 'forced split failure', 'late failure interrupts edit');
select is((select title from public.expenses where id = (select id from original)), 'Groceries', 'failed edit restores title');
select results_eq('select amount_owed from public.expense_splits where expense_id = (select id from original) order by amount_owed',
  'values (3.33), (6.67)', 'failed edit restores both prior splits');
reset role;
drop trigger reject_split on public.expense_splits;
update public.expenses set notified_at = '2020-01-01 UTC' where id = (select id from original);

set local role authenticated;
select is((select (public.update_expense(id, 'Edited', 12, auth.uid(), 'food', now(),
  pg_temp.share(auth.uid(), 12))).amount from original), 12::numeric, 'creator can edit');
select is((select amount_owed from public.expense_splits where expense_id = (select id from original)),
  12::numeric, 'edit replaces all prior splits');
select is((select notified_at from public.expenses where id = (select id from original)), '2020-01-01 UTC'::timestamptz, 'edit preserves notification claim');
select is((select pg_temp.add_bill(null, request_id => request_id) from fixture),
  (select id from original), 'retry after edit preserves identity');
select throws_ok($$ select public.update_expense(gen_random_uuid(), 'Gone', 1, auth.uid(), 'food', now(), null) $$,
  'MM015', 'expense_not_found', 'missing expense has a stable error');
select results_eq('select id, space_id, created_by, created_at, source, client_request_id
                   from public.expenses where id = (select id from original)',
                  'select id, space_id, created_by, created_at, source, client_request_id from original',
                  'edits preserve identity, attribution and source');
select isnt((select pg_temp.add_bill(pg_temp.share(auth.uid(), 10), request_id => key) from retry_key),
  null::uuid, 'a rolled-back split write releases its request ID');
select is((select (public.create_expense(home, 'Limit', 9999999999.99, owner_id, 'food', now(),
  pg_temp.share(member_id, 0) || pg_temp.share(owner_id, 9999999999.99), gen_random_uuid())).amount
  from fixture), 9999999999.99, 'maximum amount and zero share are valid');
reset role;
select * from finish();
rollback;
