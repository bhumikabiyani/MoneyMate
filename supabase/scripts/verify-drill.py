"""Compare two static, synthetic local stacks without printing row contents."""

import re
import subprocess
import sys


def query(container, sql):
    return subprocess.check_output(
        ["docker", "exec", container, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
         "-U", "postgres", "-d", "postgres", "-c", sql],
        stderr=subprocess.DEVNULL, text=True, timeout=60,
    ).strip()


def snapshot(container):
    tables = query(container, """
        select format('%I.%I', schemaname, tablename) from pg_tables
        where schemaname in ('public', 'private')
           or (schemaname = 'auth' and tablename in ('users','identities'))
           or (schemaname = 'supabase_migrations' and tablename = 'schema_migrations')
        order by 1
    """).splitlines()
    result = {}
    for table in tables:
        if not re.fullmatch(r"[a-z_]+\.[a-z_]+", table):
            raise ValueError("Unexpected drill table")
        # Compare every column. Sorting row digests ignores physical row order.
        result[table] = query(container, f"""
            select count(*), coalesce(string_agg(digest, '' order by digest), '')
            from (select encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') digest
                  from {table} t) rows
        """)
    return result


if __name__ == "__main__":
    source, target = sys.argv[1:]
    if (source == target or not re.fullmatch(r"supabase_db_[a-zA-Z0-9_-]+", source)
            or not re.fullmatch(r"supabase_db_mmrestore[a-zA-Z0-9_-]*", target)):
        sys.exit("Expected distinct local source and scratch containers")
    before, after = snapshot(source), snapshot(target)
    if before != after or any(not before.get(t, "0|").split("|")[1] for t in
                              ("auth.users", "public.expenses", "public.expense_splits")):
        sys.exit("Restore mismatch or missing synthetic fixtures")
    for table, value in before.items():
        print(table, value.split("|")[0], "matched")
    print("All table counts and row digests match")
