-- Effective grants include column-level, inherited and PUBLIC privileges.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select is_empty($$
  select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
    and has_any_column_privilege('anon', oid, 'SELECT, INSERT, UPDATE, REFERENCES')
$$, 'anon has no effective column privileges');

select is_empty($$
  select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
    and has_table_privilege('anon', oid, 'DELETE, TRUNCATE, TRIGGER')
$$, 'anon has no destructive table privileges');

select is_empty($$
  select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
    and relname in ('space_members', 'space_invitations', 'expenses', 'expense_splits', 'settlements', 'push_tokens')
    and has_any_column_privilege('authenticated', oid, 'INSERT, UPDATE')
$$, 'RPC-managed tables have no client insert or update grants, including individual columns');

select is_empty($$
  select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
    and relname in ('profiles', 'spaces', 'space_members', 'space_invitations', 'expense_splits')
    and has_table_privilege('authenticated', oid, 'DELETE')
$$, 'clients cannot directly delete profiles, spaces, memberships, invitations or splits');

select is_empty($$
  select relname from pg_class where relnamespace = 'public'::regnamespace
    and relname in ('profiles', 'spaces')
    and has_any_column_privilege('authenticated', oid, 'INSERT')
$$, 'only signup and the creation RPC may insert profiles and spaces');

select ok(not has_any_column_privilege('authenticated', 'public.space_invitations', 'SELECT'),
  'no invitation columns are directly readable');

select results_eq($$
  select attname from pg_attribute
  where attrelid = 'public.profiles'::regclass and attnum > 0 and not attisdropped
    and has_column_privilege('authenticated', attrelid, attnum, 'SELECT')
  order by attname
$$, $$ values ('avatar'::name), ('deleted_at'), ('display_name'), ('id') $$,
  'only display fields can be selected from shared profiles');

select results_eq($$
  select attname from pg_attribute
  where attrelid = 'public.profiles'::regclass and attnum > 0 and not attisdropped
    and has_column_privilege('authenticated', attrelid, attnum, 'UPDATE')
  order by attname
$$, $$ values ('avatar'::name), ('display_name'), ('onboarding_completed_at'), ('usage_intent') $$,
  'profile updates exclude identity and deletion state');

select results_eq($$
  select attname from pg_attribute
  where attrelid = 'public.spaces'::regclass and attnum > 0 and not attisdropped
    and has_column_privilege('authenticated', attrelid, attnum, 'UPDATE')
  order by attname
$$, $$ values ('archived_at'::name), ('kind'), ('name') $$,
  'space updates exclude creator, currency and ownership metadata');
select * from finish();
rollback;
