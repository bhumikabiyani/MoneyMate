-- Rebuild the restricted backup views after migrations change backed-up tables.
-- Use this on an environment already provisioned by setup-backup-views.sql.
-- Never rerun the initial provisioning script there.
--
-- Before running:
--   1. Set the repository variable DB_BACKUP_ENABLED=false and confirm no
--      backup run is in progress.
--   2. As postgres: ALTER ROLE moneymate_backup NOLOGIN;
--      (keeps the password and its VALID UNTIL setting)
-- Run as postgres over a verified admin connection. The transaction aborts,
-- changing nothing, if any check fails. It never touches the role's password,
-- expiry or login flag. After review: ALTER ROLE moneymate_backup LOGIN;
begin;
set local search_path = pg_catalog;
set local lock_timeout = '10s';

do $$
declare
  reader name := 'moneymate_backup';
begin
  if current_user <> 'postgres' then
    raise exception 'Run as postgres';
  end if;
  if not exists (
    select from pg_roles where rolname = reader
      and not (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb
               or rolreplication or rolinherit)
      and not exists (select from pg_auth_members where member = pg_roles.oid)
  ) then
    raise exception 'Expected an isolated backup role with login disabled';
  end if;
  if exists (select from pg_stat_activity where usename = reader) then
    raise exception 'A backup session is still connected';
  end if;
  if not exists (select from pg_namespace where nspname = 'mm_backup'
                 and nspowner = 'postgres'::regrole) then
    raise exception 'Expected the existing mm_backup schema owned by postgres';
  end if;
  -- The schema must hold only our owner-rights views (and their row types).
  if exists (
    select from pg_class c where c.relnamespace = 'mm_backup'::regnamespace
      and (c.relkind <> 'v' or c.relowner <> 'postgres'::regrole)
  ) or exists (select from pg_proc where pronamespace = 'mm_backup'::regnamespace)
    or exists (select from pg_type t where t.typnamespace = 'mm_backup'::regnamespace
               and not exists (select from pg_class c where c.reltype in (t.oid, t.typelem)))
  then
    raise exception 'Unexpected objects in mm_backup';
  end if;
  -- Nothing else may depend on the views; dropping them must not cascade.
  if exists (
    select from pg_depend d
    join pg_rewrite r on r.oid = d.objid and d.classid = 'pg_rewrite'::regclass
    join pg_class src on src.oid = d.refobjid
    where src.relnamespace = 'mm_backup'::regnamespace and r.ev_class <> src.oid
  ) then
    raise exception 'Another object depends on a backup view';
  end if;
end $$;

-- Recreate every view from the current source columns, exactly as the
-- provisioning script does, so stream-backup.sql's manifest check matches.
do $$
declare
  v name;
  t text;
  cols text;
begin
  for v in select relname from pg_class
           where relnamespace = 'mm_backup'::regnamespace and relkind = 'v' order by relname loop
    execute format('drop view mm_backup.%I', v);  -- no CASCADE
  end loop;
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

revoke all on schema mm_backup from public, anon, authenticated, service_role;
grant usage on schema mm_backup to moneymate_backup;
revoke all on all tables in schema mm_backup from public, anon, authenticated, service_role, moneymate_backup;
grant select on all tables in schema mm_backup to moneymate_backup;

-- Verify effective access and the export manifest before committing.
do $$
declare
  reader name := 'moneymate_backup';
  mismatches int;
begin
  if has_schema_privilege(reader,'auth','usage')
    or has_schema_privilege(reader,'mm_backup','create')
    or not has_schema_privilege(reader,'mm_backup','usage')
    or exists (select from pg_namespace where nspname in
      ('public','private','auth','storage','vault','supabase_migrations')
      and has_schema_privilege(reader,oid,'create'))
    or exists (select from pg_roles where rolname in ('anon','authenticated','service_role')
      and has_schema_privilege(oid,'mm_backup','usage'))
  then raise exception 'Unsafe schema permissions'; end if;

  if exists (
    select from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p','v','m','f')
      and n.nspname in ('auth','public','private','storage','vault','mm_backup','supabase_migrations')
      and (has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        or has_any_column_privilege(reader,c.oid,'INSERT,UPDATE,REFERENCES')
        or (n.nspname <> 'mm_backup' and has_any_column_privilege(reader,c.oid,'SELECT'))
        or (n.nspname = 'mm_backup' and (not has_table_privilege(reader,c.oid,'SELECT')
          or has_table_privilege(reader,c.oid,'SELECT WITH GRANT OPTION')
          or c.relkind <> 'v' or c.relowner <> 'postgres'::regrole
          or not coalesce('security_barrier=true'=any(c.reloptions),false)
          or coalesce('security_invoker=true'=any(c.reloptions),false))))
  ) then raise exception 'Unexpected backup table privileges'; end if;

  if exists (
    select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language l on l.oid=p.prolang
    where n.nspname in ('public','private','mm_backup') and p.prosecdef
      and has_schema_privilege(reader,n.oid,'usage') and has_function_privilege(reader,p.oid,'execute')
      and not (
        n.nspname='public' and p.proname='rls_auto_enable' and p.pronargs=0
        and p.prorettype='event_trigger'::regtype and l.lanname='plpgsql'
        and p.proowner='postgres'::regrole
        and exists (select from pg_event_trigger e where e.evtfoid=p.oid
          and e.evtname='ensure_rls' and e.evtevent='ddl_command_end')
      )
  ) then raise exception 'Unexpected privileged function access'; end if;

  -- Same manifest rule as stream-backup.sql: one exact, unfiltered view per
  -- source table, no extra views, and every new private table covered.
  with sources as (
    select n.nspname, c.relname, c.oid
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where (n.nspname in ('public','private') and c.relkind in ('r','p','S','f'))
       or (n.nspname='auth' and c.relname in ('users','identities'))
       or (n.nspname='supabase_migrations' and c.relname='schema_migrations')
  )
  select count(*) filter (where pg_get_viewdef(to_regclass(format('mm_backup.%I',s.relname)),false)
           is distinct from format(E' SELECT %s\n   FROM %I.%I;', cols.projection, s.nspname, s.relname))
    + abs(count(*) - (select count(*) from pg_class
                      where relnamespace='mm_backup'::regnamespace and relkind='v'))
    into mismatches
  from sources s
  cross join lateral (
    select string_agg(quote_ident(attname), E',\n    ' order by attnum) projection
    from pg_attribute where attrelid=s.oid and attnum>0 and not attisdropped and attgenerated=''
  ) cols;
  if mismatches <> 0 then raise exception 'Backup manifest mismatch'; end if;
end $$;
commit;
