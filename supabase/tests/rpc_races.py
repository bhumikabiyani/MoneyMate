"""Race duplicate financial writes and ownership transfers in a freshly seeded local Supabase container."""

import os
import subprocess
import time
import uuid

container = os.environ.get("SUPABASE_DB_CONTAINER", "supabase_db_moneymate")
psql = ["docker", "exec", "-i", container, "psql", "-XqAt", "-U", "postgres",
        "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
# The three synthetic users from seed.sql. Only the temporary space is modified.
owner = "00000000-0000-4000-a000-00000000000a"
first = "00000000-0000-4000-a000-00000000000b"
second = "00000000-0000-4000-a000-00000000000c"
space = uuid.uuid4()


def query(sql):
    result = subprocess.run(psql, input=sql, text=True, check=True,
                            stdout=subprocess.PIPE, timeout=15)
    return result.stdout.strip()


def transaction(statement, actor):
    return f"""
        begin;
        set local statement_timeout = '15s';
        set local idle_in_transaction_session_timeout = '30s';
        set local application_name = 'race-{space}';
        set local role authenticated;
        set local request.jwt.claim.sub = '{actor}';
        {statement}
    """


def race(statement, competing_statement=None, *, error=None, actor=owner, waiter=owner):
    """Hold the first transaction open until the other session blocks on it."""

    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as winner:
        winner.stdin.write("select pg_backend_pid();\n" + transaction(statement, actor) + "\n")
        winner.stdin.flush()
        pid = int(winner.stdout.readline())
        result = winner.stdout.readline().strip()
        if not result:
            raise RuntimeError("First statement returned no result")

        with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as loser:
            loser.stdin.write(transaction(competing_statement or statement, waiter) + "commit;\n")
            loser.stdin.close()
            try:
                # Check the second transaction actually waits before committing the first.
                deadline = time.monotonic() + 8
                waiting = f"""
                    select exists(select from pg_stat_activity
                      where application_name = 'race-{space}'
                        and {pid} = any(pg_blocking_pids(pid)))
                """
                while query(waiting) != "t":
                    if loser.poll() is not None or time.monotonic() >= deadline:
                        raise RuntimeError("Second transaction did not wait for the first")
                    time.sleep(0.1)
                winner.communicate("commit;\n", timeout=15)
                if winner.returncode:
                    raise RuntimeError("First transaction failed to commit")
                status = loser.wait(timeout=15)
                if error is None:
                    if status or loser.stdout.read().strip() != result:
                        raise RuntimeError(f"Retry did not return {result}: {loser.stderr.read()}")
                else:
                    message = loser.stderr.read()
                    if status == 0 or error not in message:
                        raise RuntimeError(f"Expected {error} after waiting, got {message}")
                return result
            finally:
                if winner.poll() is None and not winner.stdin.closed:
                    winner.stdin.close()


def duplicate_creates():
    key = uuid.uuid4()
    expense = race(f"""
        select (public.create_expense('{space}', 'Lunch', 10, '{owner}', 'food', now(),
            jsonb_build_array(jsonb_build_object('user_id', '{owner}', 'amount_owed', 10)),
            '{key}')).id;
    """)
    settlement = race(f"""
        select (public.create_settlement('{space}', '{first}', '{owner}', 5, now(), '{key}')).id;
    """)
    rows = query(f"""
        select (select count(*) from public.expenses where space_id = '{space}'),
               (select count(*) from public.expense_splits where expense_id = '{expense}' and amount_owed = 10),
               (select count(*) from public.settlements where space_id = '{space}'),
               (select id from public.settlements where space_id = '{space}');
    """)
    if rows != f"1|1|1|{settlement}":
        raise RuntimeError(f"Unexpected financial rows: {rows}")
    return expense


def pending_save(user):
    return f"""
        select (public.create_expense('{space}', 'Taxi', 10, '{user}', 'travel', now(),
            jsonb_build_array(jsonb_build_object('user_id', '{user}', 'amount_owed', 10)),
            '{uuid.uuid4()}')).id;
    """


def delete_and_archive(expense):
    race(f"delete from public.expenses where id = '{expense}' returning id;",
         f"""select (public.update_expense('{expense}', 'Edited', 7, '{owner}', 'food', now(),
             jsonb_build_array(jsonb_build_object('user_id', '{owner}', 'amount_owed', 7)))).id;""",
         error="MM015")
    race(f"update public.spaces set archived_at = now() where id = '{space}' returning id;",
         pending_save(owner), error="MM005")
    query(f"update public.spaces set archived_at = null where id = '{space}'")


def remove_during_save():
    race(f"select public.remove_member('{space}', '{second}') is not null;",
         pending_save(second), actor=first, waiter=second, error="MM002")
    if query(f"select count(*) from public.expenses where space_id = '{space}'") != "0":
        raise RuntimeError("Unexpected expense after deletion, archive or removal")


def ownership_transfer():
    def transfer(target):
        return f"select (public.change_role('{space}', '{target}', 'owner')).role;"

    if race(transfer(first), transfer(second), error="MM003") != "owner":
        raise RuntimeError("First transfer failed")
    actual = query(f"select user_id from public.space_members where space_id = '{space}' and role = 'owner' and status = 'active'")
    if actual != first:
        raise RuntimeError(f"Unexpected active owner: {actual}")


if __name__ == "__main__":
    query(f"""
        begin;
        insert into public.spaces (id, type, kind, name, created_by)
        values ('{space}', 'shared', 'friends', 'Transfer test', '{owner}');
        insert into public.space_members (space_id, user_id, role) values
          ('{space}', '{owner}', 'owner'), ('{space}', '{first}', 'member'), ('{space}', '{second}', 'member');
        commit;
    """)
    try:
        expense = duplicate_creates()
        print("Concurrent expense and settlement retries returned the original IDs")
        delete_and_archive(expense)
        print("Pending edit and create rejected after deletion and archive")
        ownership_transfer()
        print("Concurrent transfer passed: one owner, stale transfer rejected")
        remove_during_save()
        print("Pending save rejected after membership removal")
    finally:
        query(f"delete from public.spaces where id = '{space}'")
    if query(f"select count(*) from private.financial_requests where space_id = '{space}'") != "0":
        raise RuntimeError("Deleted space retained financial request keys")
