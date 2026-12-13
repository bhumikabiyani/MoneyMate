-- psql -XqAt. Keep all COPY blocks in one snapshot and in FK order.
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
set local lock_timeout = '30s';
set local datestyle = 'ISO';
set local intervalstyle = 'postgres';
set local timezone = 'UTC';
set local extra_float_digits = 3;
set local row_security = off;
do $$
begin
  if current_user <> 'moneymate_backup' or
     has_schema_privilege(current_user,'auth','USAGE') or
     exists (select from pg_roles where rolname=current_user and rolbypassrls)
  then raise exception 'Unexpected backup role privileges'; end if;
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
  select s.*, cols.names, cols.signature = v.signature as compatible
  from sources s
  cross join lateral (
    select string_agg(quote_ident(attname), ', ' order by attnum) names,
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
    count(*) over (partition by pos) copies from manifest
)
select case when required_count=14 and copies=1 and pos is not null and compatible and relkind='r'
       then format('select %L',format('COPY %I.%I (%s) FROM stdin;',nspname,relname,names))
       else 'do $$ begin raise exception ''Backup manifest mismatch''; end $$' end,
       format('copy (select * from mm_backup.%I) to stdout',coalesce(relname,'invalid')),
       format('select %L', E'\\.')
from checked right join (values (1)) guard(x) on true order by pos
\gexec
commit;
select '\set mm_backup_complete true';
