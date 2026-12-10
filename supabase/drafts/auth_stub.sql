-- Minimal stand-in for Supabase's `auth` schema so schema_v2.sql can be loaded
-- into a plain Postgres container for type generation (gen-types.sh).
-- Never apply this to a real Supabase project: there the auth schema exists.
create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key
);

create or replace function auth.uid() returns uuid
language sql stable as $$ select null::uuid $$;
