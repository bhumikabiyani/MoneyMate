-- psql -XqAt. Keep all COPY blocks in one snapshot and in FK order.
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
set local lock_timeout = '30s';
set local datestyle = 'ISO';
set local intervalstyle = 'postgres';
set local timezone = 'UTC';
set local extra_float_digits = 3;
set local row_security = off;
-- Recheck effective permissions on every connection, including column grants.
do $$
declare
  reader name := current_user;
begin
  if reader <> 'moneymate_backup' or not current_setting('transaction_read_only')::boolean
    or exists (select from pg_namespace where nspname in
      ('public','private','auth','storage','vault','supabase_migrations')
      and has_schema_privilege(reader,oid,'create'))
    or has_schema_privilege(reader,'auth','usage')
    or has_schema_privilege(reader,'mm_backup','create')
    or not has_schema_privilege(reader,'mm_backup','usage')
    or exists (select from pg_roles where rolname=reader and
      (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication or rolinherit))
    or exists (select from pg_auth_members where member=reader::regrole)
    or exists (select from pg_roles where rolname in ('anon','authenticated','service_role')
      and has_schema_privilege(oid,'mm_backup','usage'))
  then raise exception 'Unsafe schema or role permissions'; end if;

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

-- Check the source catalog, including tables hidden from information_schema.
-- Never silently omit a new table, sequence or writable column.
with sources as (
  select n.nspname, c.relname, c.oid, c.relkind,
    array_position(array['users','identities','profiles','spaces','space_members',
      'space_invitations','categories','expenses','expense_splits','settlements',
      'savings','budgets','push_tokens','financial_requests','edge_limits',
      'push_receipts','schema_migrations']::name[],c.relname) as pos
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where (n.nspname in ('public','private') and c.relkind in ('r','p','S','f'))
    or (n.nspname='auth' and c.relname in ('users','identities'))
    or (n.nspname='supabase_migrations' and c.relname='schema_migrations')
), manifest as (
  select s.*, cols.names, cols.signature = v.signature
    and pg_get_viewdef(to_regclass(format('mm_backup.%I',s.relname)),false)
      = format(E' SELECT %s\n   FROM %I.%I;',cols.projection,s.nspname,s.relname) as compatible
  from sources s
  cross join lateral (
    -- Match Postgres 17's canonical deparse under the fixed pg_catalog search path.
    select string_agg(quote_ident(attname), ', ' order by attnum) names,
      string_agg(quote_ident(attname), E',\n    ' order by attnum) projection,
      array_agg(row(attname,atttypid,atttypmod) order by attnum) signature
    from pg_attribute where attrelid=s.oid and attnum>0 and not attisdropped and attgenerated=''
  ) cols
  cross join lateral (
    select array_agg(row(attname,atttypid,atttypmod) order by attnum) signature
    from pg_attribute where attrelid=to_regclass(format('mm_backup.%I',s.relname))
      and attnum>0 and not attisdropped
  ) v
), checked as (
  select *, count(*) filter (where pos<=13 or pos=17) over () required_count,
    count(*) over (partition by pos) copies,
    count(*) over () total from manifest
)
-- Gate the first COPY on the entire manifest, including unexpected views.
select case when total=(select count(*) from pg_class where relnamespace='mm_backup'::regnamespace and relkind='v')
       and bool_and(required_count=14 and copies=1 and pos is not null
                    and compatible is true and relkind='r') over ()
       then format('select %L',format('COPY %I.%I (%s) FROM stdin;',nspname,relname,names))
       else 'do $$ begin raise exception ''Backup manifest mismatch''; end $$' end,
       format('copy (select * from mm_backup.%I) to stdout',coalesce(relname,'invalid')),
       format('select %L', E'\\.')
from checked right join (values (1)) guard(x) on true order by pos
\gexec
commit;
select '\set mm_backup_complete true';
