"""Race two transfers in a freshly seeded local Supabase container."""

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


def transfer(target):
    return f"""
        begin;
        set local statement_timeout = '15s';
        set local idle_in_transaction_session_timeout = '30s';
        set local application_name = 'transfer-{target}';
        set local role authenticated;
        set local request.jwt.claim.sub = '{owner}';
        select (public.change_role('{space}', '{target}', 'owner')).role;
    """


def race():
    with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as winner:
        winner.stdin.write("select pg_backend_pid();\n" + transfer(first) + "\n")
        winner.stdin.flush()
        pid = int(winner.stdout.readline())
        if winner.stdout.readline().strip() != "owner":
            raise RuntimeError("First transfer failed")

        with subprocess.Popen(psql, stdin=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as loser:
            loser.stdin.write(transfer(second) + "commit;\n")
            loser.stdin.close()
            try:
                # Check the second transaction actually waits before committing the first.
                deadline = time.monotonic() + 8
                waiting = f"""
                    select exists(select from pg_stat_activity
                      where application_name = 'transfer-{second}'
                        and {pid} = any(pg_blocking_pids(pid)))
                """
                while query(waiting) != "t":
                    if loser.poll() is not None or time.monotonic() >= deadline:
                        raise RuntimeError("Second transfer did not wait for the first")
                    time.sleep(0.1)
                winner.communicate("commit;\n", timeout=15)
                if winner.returncode:
                    raise RuntimeError("First transfer failed to commit")
                if loser.wait(timeout=15) == 0 or "MM003" not in loser.stderr.read():
                    raise RuntimeError("Former owner must receive MM003 after waiting")
            finally:
                if winner.poll() is None and not winner.stdin.closed:
                    winner.stdin.close()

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
        race()
        print("Concurrent transfer passed: one owner, stale transfer rejected")
    finally:
        query(f"delete from public.spaces where id = '{space}'")
