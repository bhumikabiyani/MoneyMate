-- Run as postgres in the SQL editor after creating the disabled role.
-- This is per-environment provisioning, never an application migration.
begin;
set local search_path = pg_catalog;
do $$
begin
  if current_user <> 'postgres' or not exists (
    select from pg_roles where rolname = 'moneymate_backup'
      and not (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication or rolinherit)
      and not exists (select from pg_auth_members where member = pg_roles.oid)
  ) then raise exception 'Expected postgres and an isolated disabled backup role'; end if;
end $$;

create schema mm_backup authorization postgres;
revoke all on schema mm_backup from public, anon, authenticated, service_role;
grant usage on schema mm_backup to moneymate_backup;

-- Owner rights are intentional. Never expose this schema through the Data API.
do $$
declare
  t text;
  cols text;
begin
  foreach t in array array[
    'auth.users','auth.identities','public.profiles','public.spaces',
    'public.space_members','public.space_invitations','public.categories',
    'public.expenses','public.expense_splits','public.settlements',
    'public.savings','public.budgets','public.push_tokens',
    'private.financial_requests','private.edge_limits','private.push_receipts',
    'supabase_migrations.schema_migrations'
  ] loop
    if to_regclass(t) is null and t like 'private.%' then continue; end if;
    select string_agg(quote_ident(attname), ', ' order by attnum) into cols
      from pg_attribute where attrelid = t::regclass and attnum > 0
      and not attisdropped and attgenerated = '';
    execute format('create view mm_backup.%I with (security_barrier=true) as select %s from %s',
                   split_part(t,'.',2), cols, t);
  end loop;
end $$;
revoke all on all tables in schema mm_backup from public, anon, authenticated, service_role, moneymate_backup;
grant select on all tables in schema mm_backup to moneymate_backup;
alter role moneymate_backup set default_transaction_read_only = on;

-- Abort provisioning if the role has wider access than intended.
do $$
declare
  reader name := 'moneymate_backup';
begin
  if has_schema_privilege(reader,'auth','usage')
    or has_schema_privilege(reader,'mm_backup','create')
    or not has_schema_privilege(reader,'mm_backup','usage')
    or exists (select from pg_roles where rolname=reader and
      (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication))
    or exists (select from pg_auth_members where member=reader::regrole)
    or exists (select from pg_roles where rolname in ('anon','authenticated','service_role')
      and has_schema_privilege(oid,'mm_backup','usage'))
  then raise exception 'Unsafe schema or role permissions'; end if;

  if exists (
    select from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p','v','m','f')
      and n.nspname in ('auth','public','private','storage','vault','mm_backup','supabase_migrations')
      and (has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        or has_table_privilege(reader,c.oid,'SELECT') <> (n.nspname='mm_backup'))
  ) then raise exception 'Unexpected backup table privileges'; end if;

  if exists (
    select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language l on l.oid=p.prolang
    where n.nspname in ('public','private','mm_backup') and p.prosecdef
      and has_schema_privilege(reader,n.oid,'usage') and has_function_privilege(reader,p.oid,'execute')
      -- Hosted RLS automation has a PUBLIC execute ACL. PL/pgSQL rejects
      -- direct calls to event triggers. Keep checking all callable overloads.
      and not (
        n.nspname='public' and p.proname='rls_auto_enable' and p.pronargs=0
        and p.prorettype='event_trigger'::regtype and l.lanname='plpgsql'
        and p.proowner='postgres'::regrole
        and exists (select from pg_event_trigger e where e.evtfoid=p.oid
          and e.evtname='ensure_rls' and e.evtevent='ddl_command_end')
      )
  ) then raise exception 'Unexpected privileged function access'; end if;
end $$;
commit;
