#!/usr/bin/env bash
# Only for a fresh, migrated, unseeded local Supabase scratch project.
# The caller must independently authenticate the archive's origin.
set -euo pipefail
umask 077
target=${1:?target required}
export PATH="$HOME/.local/bin:$PATH"
identity=${2:?age identity required}
archive=${3:?encrypted backup required}
[[ $target =~ ^supabase_db_mmrestore[a-zA-Z0-9_-]*$ && -s $identity && -s $archive ]] || exit 1
# No SQL or row data in terminal output. Without COMMIT, psql disconnects
# and rolls the transaction back, even if a truncated stream ends at valid SQL.
{
  cat <<'SQL'
\set mm_backup_complete false
begin;
set local datestyle = 'ISO';
set local intervalstyle = 'postgres';
set local lock_timeout = '5s';
do $$
begin
  if to_regclass('private.edge_limits') is not null then
    if exists(select from private.edge_limits) then raise exception 'nonempty scratch target'; end if;
  end if;
  if exists(select from auth.users) or exists(select from public.profiles)
     or exists(select from public.spaces)
     or exists(select from public.categories where space_id is not null)
  then raise exception 'nonempty scratch target'; end if;
end $$;
create temp table expected_versions on commit drop as select version from supabase_migrations.schema_migrations;
delete from supabase_migrations.schema_migrations;
delete from public.categories where space_id is null;
-- The dump includes profiles, memberships and financial request keys.
-- Preserve FK checks and deferred ownership checks during the load.
alter table auth.users disable trigger on_auth_user_created;
select to_regclass('private.financial_requests') is not null as has_ledger \gset
\if :has_ledger
alter table public.expenses disable trigger reserve_expense_request;
alter table public.settlements disable trigger reserve_settlement_request;
\endif
SQL
  age --decrypt -i "$identity" "$archive" |
    python3 "$(dirname "$0")/validate-backup.py" || exit 1
  cat <<'SQL'
\if :mm_backup_complete
\else
do $$ begin raise exception 'Incomplete backup'; end $$;
\endif
alter table auth.users enable trigger on_auth_user_created;
\if :has_ledger
alter table public.expenses enable trigger reserve_expense_request;
alter table public.settlements enable trigger reserve_settlement_request;
\endif
do $$
begin
  if exists(select version from expected_versions except select version from supabase_migrations.schema_migrations)
     or exists(select version from supabase_migrations.schema_migrations except select version from expected_versions)
  then raise exception 'unexpected migration versions'; end if;
  if exists(select from public.expenses e left join public.expense_splits s on s.expense_id=e.id
            group by e.id having sum(s.amount_owed) is distinct from e.amount)
  then raise exception 'invalid financial totals'; end if;
end $$;
commit;
SQL
} | docker exec -i "$target" psql -Xq -v ON_ERROR_STOP=1 -U supabase_admin -d postgres >/dev/null 2>&1
