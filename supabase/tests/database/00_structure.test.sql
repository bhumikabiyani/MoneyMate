-- Structure checks (issue #3): RLS everywhere, nothing for anon, no cascades
-- from profiles, server-only columns, signup trigger.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- Every table in public has RLS enabled.
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0,
  'every public table has row level security enabled'
);

-- Every table carries the restrictive active_caller policy, so a deleted
-- profile with a still-valid JWT can't read or write it.
select is(
  (select coalesce(string_agg(t.tablename, ', ' order by t.tablename), '')
     from pg_tables t
    where t.schemaname = 'public'
      and not exists (
        select 1 from pg_policies p
         where p.schemaname = 'public' and p.tablename = t.tablename
           and p.policyname = 'active_caller' and p.permissive = 'RESTRICTIVE'
           and p.cmd = 'ALL' and p.roles @> array['authenticated']::name[])),
  '',
  'every public table has the restrictive active_caller policy'
);

-- anon has no table privileges at all.
select is(
  (select count(*)::int from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'anon'),
  0,
  'anon has no privileges on public tables'
);

-- anon can't execute any public RPC.
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')),
  0,
  'anon cannot execute public functions'
);

-- No foreign key that references profiles cascades or nulls on delete.
select is(
  (select count(*)::int from pg_constraint
    where contype = 'f' and confrelid = 'public.profiles'::regclass and confdeltype <> 'a'),
  0,
  'no foreign key cascades from profiles'
);

-- Clients can't update settlements, expenses or splits at all.
select ok(not has_table_privilege('authenticated', 'public.settlements', 'update'), 'settlements are not updatable by clients');
select ok(not has_table_privilege('authenticated', 'public.expenses', 'update'), 'expenses are not directly updatable by clients');
select ok(not has_column_privilege('authenticated', 'public.expenses', 'notified_at', 'update'), 'expenses.notified_at is not client-writable');
select ok(not has_column_privilege('authenticated', 'public.settlements', 'notified_at', 'update'), 'settlements.notified_at is not client-writable');
select ok(not has_table_privilege('authenticated', 'public.space_invitations', 'select'), 'space_invitations is not readable by clients');

-- The private helper schema isn't exposed through the Data API.
select ok(not exists (select 1 from pg_namespace where nspname = 'private' and has_schema_privilege('anon', oid, 'usage')),
  'anon has no access to the private schema');

-- Signup trigger: profile + personal space + owner membership.
insert into auth.users (id, email) values ('99999999-9999-4999-8999-999999999999', 'new@example.test');

select is(
  (select display_name from public.profiles where id = '99999999-9999-4999-8999-999999999999'),
  null,
  'signup creates a profile with no display name yet'
);
select is(
  (select count(*)::int from public.spaces where created_by = '99999999-9999-4999-8999-999999999999' and type = 'personal'),
  1,
  'signup creates exactly one personal space'
);
select is(
  (select m.role::text from public.space_members m join public.spaces s on s.id = m.space_id
    where s.created_by = '99999999-9999-4999-8999-999999999999' and s.type = 'personal' and m.status = 'active'),
  'owner',
  'the new user owns their personal space'
);

select * from finish();
rollback;
