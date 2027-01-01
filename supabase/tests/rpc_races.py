"""Run two-session tests against a seeded local Supabase container."""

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


def race(statement, competing_statement=None, *, error=None, expected=None, actor=owner, waiter=owner):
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
                    if status or loser.stdout.read().strip() != (expected or result):
                        raise RuntimeError(f"Waiting transaction did not return {expected or result}: {loser.stderr.read()}")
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


def concurrent_settlements():
    """#41: two people settle the same debt at once with different request IDs."""
    query(f"""
        begin;
        set local role authenticated;
        set local request.jwt.claim.sub = '{owner}';
        select public.create_expense('{space}', 'Groceries', 10, '{owner}', 'food', now(),
            jsonb_build_array(jsonb_build_object('user_id', '{second}', 'amount_owed', 10)), '{uuid.uuid4()}');
        commit;
    """)
    def net(user):
        return query(f"select private.member_net_balance('{space}', '{user}')")
    owed = net(second)
    if owed != "-10.00":
        raise RuntimeError(f"Unexpected starting balance: {owed}")

    def settle():
        return f"""
            select (public.create_settlement('{space}', '{second}', '{owner}', 10, now(),
                '{uuid.uuid4()}', null, {owed})).id;
        """
    # The debtor and the creditor both record the payment; the second waits for the
    # space lock, then finds the debt already settled.
    race(settle(), settle(), actor=second, waiter=owner, error="MM017")
    count = query(f"select count(*) from public.settlements where space_id = '{space}' and paid_by = '{second}'")
    if count != "1" or net(second) != "0.00":
        raise RuntimeError(f"Settled {count} times, balance {net(second)}")
    # Later checks expect an empty ledger.
    query(f"""
        delete from public.settlements where space_id = '{space}' and paid_by = '{second}';
        delete from public.expenses where space_id = '{space}' and title = 'Groceries';
    """)


def stale_edit():
    """#42: two people edit the same version of an expense at once."""
    expense = query(f"""
        begin;
        set local role authenticated;
        set local request.jwt.claim.sub = '{owner}';
        select (public.create_expense('{space}', 'Rent', 30, '{owner}', 'other', now(),
            jsonb_build_array(jsonb_build_object('user_id', '{owner}', 'amount_owed', 30)),
            '{uuid.uuid4()}', 'March')).id;
        commit;
    """).splitlines()[-1]
    seen = query(f"select updated_at from public.expenses where id = '{expense}'")

    def edit(title, notes):
        return f"""
            select (public.update_expense('{expense}', '{title}', 30, '{owner}', 'other',
                (select date from public.expenses where id = '{expense}'),
                jsonb_build_array(jsonb_build_object('user_id', '{owner}', 'amount_owed', 30)),
                '{notes}', '{seen}')).title;
        """
    # One person renames it while the other, holding the same version, changes only the note.
    race(edit("Flat rent", "March"), edit("Rent", "March and April"), error="MM018")
    row = query(f"select title, notes from public.expenses where id = '{expense}'")
    if row != "Flat rent|March":
        raise RuntimeError(f"Stale edit overwrote the newer one: {row}")
    query(f"delete from public.expenses where id = '{expense}'")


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


def edge_races():
    guests = [uuid.uuid4(), uuid.uuid4()]
    ids = ", ".join(f"'{user}'" for user in guests)
    query(f"insert into auth.users (id) values ('{guests[0]}'), ('{guests[1]}')")
    try:
        def invite():
            key = uuid.uuid4().hex * 2
            invitation = query(f"""
                insert into public.space_invitations (space_id, created_by, token_hash, code_hash, expires_at)
                values ('{space}', '{owner}', '{key}', '{key[::-1]}', now() + interval '1 day')
                returning id;
            """)
            return key, invitation

        def accept(user, key):
            return f"""
                set local role service_role;
                select coalesce(r->>'error', r->>'role') from public.edge_invite(
                    '{user}', 'accept', jsonb_build_object('token_hash','{key}')) r;
            """

        key, _ = invite()
        winner = race(accept(guests[0], key), accept(guests[1], key), expected="invitation_used")
        if winner != "member":
            raise RuntimeError("First invitation was not accepted")
        key, invitation = invite()
        revoke = f"""
            set local role service_role;
            select public.edge_invite('{guests[0]}','revoke',
                jsonb_build_object('invitation_id','{invitation}'))->>'revoked';
        """
        query(f"update public.space_members set role='admin' where user_id='{guests[0]}' and space_id='{space}'")
        if race(revoke, accept(guests[1], key), expected="invitation_revoked") != "true":
            raise RuntimeError("Revocation did not win")
        if query(f"select count(*) from public.space_members where space_id='{space}' and user_id in ({ids})") != "1":
            raise RuntimeError("A second member joined")

        # One slot remains for two competing lookups.
        query(f"""update private.edge_limits set hits=array_fill(now(),array[29])
                  where subject='{guests[1]}' and bucket='redeem'""")
        attempt = accept(guests[1], uuid.uuid4().hex * 2)
        if race(attempt, expected="rate_limited") != "invitation_invalid":
            raise RuntimeError("Quota was not enforced atomically")

        settlement = query(f"select id from public.settlements where space_id='{space}'")
        push = f"""
            set local role service_role;
            select public.edge_claim_push('{guests[0]}','{space}','settlement_created',
                '{settlement}')->>'already_notified';
        """
        if race(push, expected="true") != "false":
            raise RuntimeError("Notification was not claimed exactly once")
    finally:
        query(f"""
            begin;
            delete from private.edge_limits where subject in ({ids});
            delete from public.spaces where id='{space}' or created_by in ({ids});
            delete from auth.users where id in ({ids});
            delete from public.profiles where id in ({ids});
            commit;
        """)


def deletion_races():
    # Keep the winner open after cleanup so every waiter starts with a
    # snapshot in which this profile is still active.
    for statement, error in [
        ("select public.register_push_token('delete-{user}', 'android');", "MM001"),
        ("insert into public.budgets(user_id,category_id,monthly_limit) values ('{user}','food',10);", "MM001"),
        ("select public.create_space('Late', 'friends');", "MM001"),
        ("insert into public.categories(space_id,name,icon,created_by) "
         "values ('{shared}','Late','X','{user}');", "MM001"),
        ("update public.spaces set name='Late' where id='{shared}';", "MM001"),
        ("set local role service_role; select public.edge_invite('{user}', 'preview', "
         "jsonb_build_object('code_hash','invalid'));", "MM001"),
        ("set local role service_role; select public.edge_account_delete('{user}');", None),
    ]:
        user, shared = uuid.uuid4(), uuid.uuid4()
        delete = f"set local role service_role; select public.edge_account_delete('{user}');"
        query(f"""
            begin;
            insert into auth.users(id) values ('{user}');
            insert into public.spaces(id,type,kind,name,created_by)
              values ('{shared}','shared','friends','Unchanged','{owner}');
            insert into public.space_members(space_id,user_id,role) values
              ('{shared}','{owner}','owner'), ('{shared}','{user}','admin');
            commit;
        """)
        try:
            if race(delete, statement.format(user=user, shared=shared), error=error, waiter=user) != "t":
                raise RuntimeError("Deletion did not commit")
            if query(f"""
                select exists(select from public.push_tokens where user_id='{user}')
                    or exists(select from public.budgets where user_id='{user}')
                    or exists(select from private.edge_limits where subject='{user}')
                    or exists(select from public.categories where created_by='{user}')
                    or exists(select from public.spaces where id='{shared}' and name <> 'Unchanged')
                    or exists(select from public.spaces where created_by='{user}')
                    or exists(select from public.profiles where id='{user}' and deleted_at is null)
            """) != "f":
                raise RuntimeError("Pending write resurrected deleted account data")
        finally:
            query(f"""
                delete from public.push_tokens where user_id='{user}';
                delete from public.budgets where user_id='{user}';
                delete from public.spaces where created_by='{user}' or id='{shared}';
                delete from private.edge_limits where subject='{user}';
                delete from auth.users where id='{user}';
                delete from public.profiles where id='{user}';
            """)


def overlapping_deletions():
    a, b = uuid.uuid4(), uuid.uuid4()
    x, y = uuid.uuid4(), uuid.uuid4()
    query(f"""
        begin;
        insert into auth.users(id) values ('{a}'), ('{b}');
        insert into public.spaces(id,type,kind,name,created_by) values
          ('{x}','shared','friends','First','{a}'), ('{y}','shared','friends','Second','{b}');
        insert into public.space_members(space_id,user_id,role) values
          ('{x}','{a}','owner'), ('{y}','{b}','owner'),
          ('{y}','{a}','admin'), ('{x}','{b}','admin');
        commit;
    """)
    try:
        def remove(user):
            return f"set local role service_role; select public.edge_account_delete('{user}');"

        # A new membership committed outside the initial lock set. Cleanup
        # must roll back rather than silently miss the new space.
        created = race("select (public.create_space('New', 'friends')).id;",
                       remove(a), actor=a, error="40001")
        if race(remove(a), remove(b), expected="t") != "t":
            raise RuntimeError("Overlapping deletion failed")
        if query(f"""
            select count(*) from public.spaces where id in ('{x}','{y}','{created}') and is_archived
              and not exists(select from public.space_members where space_id=spaces.id and status='active')
        """) != "3":
            raise RuntimeError("Missing archive after concurrent owner departures")
    finally:
        query(f"""
            delete from public.spaces where created_by in ('{a}','{b}');
            delete from auth.users where id in ('{a}','{b}');
            delete from public.profiles where id in ('{a}','{b}');
        """)


def onboarding_retries():
    lost, concurrent = uuid.uuid4(), uuid.uuid4()
    submit = "select public.complete_onboarding('First', 'A', 'family', 'Home');"
    try:
        query(f"insert into auth.users (id) values ('{lost}'), ('{concurrent}');")
        # COMMIT succeeds but the client never receives the RPC response.
        subprocess.run(psql, input=transaction(submit, lost) + "commit;",
                       stdout=subprocess.DEVNULL, text=True, check=True, timeout=15)
        original = query(f"""
            select row(s.id, p.onboarding_shared_space_id, p.usage_intent, p.onboarding_completed_at)
            from public.profiles p join public.spaces s on s.created_by=p.id
            where p.id='{lost}' and s.type='personal' and p.onboarding_completed_at is not null
              and p.onboarding_shared_space_id is not null;
        """)
        if not original or query(transaction(submit, lost) + "commit;") != original:
            raise RuntimeError("Lost response retry changed the committed result")

        # Verify a second connection blocks, then receives the winner's entire result.
        race(submit, "select public.complete_onboarding('Second', 'B', 'partner', 'Other');",
             actor=concurrent, waiter=concurrent)
        for actor in (lost, concurrent):
            rows = query(f"""
                select count(*), count(*) filter (where s.id=p.onboarding_shared_space_id
                    and s.name='Home' and s.kind='family' and p.display_name='First'
                    and p.avatar='A' and p.usage_intent='family' and p.onboarding_completed_at is not null)
                from public.spaces s join public.profiles p on p.id=s.created_by
                where p.id='{actor}' and s.type='shared';
            """)
            if rows != "1|1":
                raise RuntimeError("Expected exactly one shared space and the original profile")
        # Deletion takes the personal space lock first. The waiting replay
        # must recheck the profile before returning any stored result.
        race(f"set local role service_role; select public.edge_account_delete('{lost}');",
             submit, actor=lost, waiter=lost, error="MM001")
    finally:
        query(f"""
            delete from public.spaces where created_by in ('{lost}','{concurrent}');
            delete from auth.users where id in ('{lost}','{concurrent}');
            delete from public.profiles where id in ('{lost}','{concurrent}');
        """)


if __name__ == "__main__":
    onboarding_retries()
    print("Onboarding returned the original result after response loss and concurrent submissions")
    overlapping_deletions()
    deletion_races()
    print("Concurrent deletion, private writes, shared writes and quotas passed")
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
        concurrent_settlements()
        print("Two settlements of one debt: one recorded, the other refused with MM017")
        stale_edit()
        print("Two edits of one version: the first kept, the stale one refused with MM018")
        delete_and_archive(expense)
        print("Pending edit and create rejected after deletion and archive")
        ownership_transfer()
        print("Concurrent transfer passed: one owner, stale transfer rejected")
        remove_during_save()
        print("Pending save rejected after membership removal")
        edge_races()
        print("Concurrent acceptance, revocation, quota and notification claims passed")
    finally:
        query(f"delete from public.spaces where id = '{space}'")
    if query(f"select count(*) from private.financial_requests where space_id = '{space}'") != "0":
        raise RuntimeError("Deleted space retained financial request keys")
