"""Exercise the real SQL and stream validator against disposable PostgreSQL 17."""

from pathlib import Path
import re
import runpy
import subprocess
import time
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
IMAGE = re.search(r"^image=(.+)$", (SCRIPTS / "dump-encrypted.sh").read_text(), re.M)[1]
STREAM = (SCRIPTS / "stream-backup.sql").read_bytes()
VALIDATOR = SCRIPTS / "validate-backup.py"
FIXTURE = """
create role anon;
create role authenticated;
create role service_role;
create role moneymate_backup noinherit;
create schema auth;
create schema private;
create schema supabase_migrations;
create table auth.users (id int);
create table auth.identities (id int);
create table public.profiles (id int, display_name text);
create table public.spaces (id int);
create table public.space_members (id int);
create table public.space_invitations (id int);
create table public.categories (id int);
create table public.expenses (id int);
create table public.expense_splits (id int);
create table public.settlements (id int);
create table public.savings (id int);
create table public.budgets (id int);
create table public.push_tokens (id int);
create table private.financial_requests (id int);
create table private.edge_limits (id int);
create table private.push_receipts (id int);
create table supabase_migrations.schema_migrations (version text);
insert into private.edge_limits values (42);
insert into public.profiles values (1, E'line\\nwith\\ttab');
insert into supabase_migrations.schema_migrations values
 ('20261212130000'),('20261212130100'),('20261212130200'),('20261212130300'),
 ('20261212130400'),('20261212130500'),('20261212130600'),('20261212140000'),
 ('20261212150000');
"""


class BackupTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # No network, published ports, production credentials or mounted storage.
        cls.container = subprocess.check_output([
            "docker", "run", "--rm", "-d", "--network", "none",
            "-e", "POSTGRES_HOST_AUTH_METHOD=trust", IMAGE,
        ], text=True).strip()
        cls.addClassCleanup(subprocess.run, ["docker", "stop", cls.container],
                            stdout=subprocess.DEVNULL)
        for _ in range(60):
            if subprocess.run(["docker", "exec", cls.container, "pg_isready",
                               "-h", "127.0.0.1", "-U", "postgres"],
                              stdout=subprocess.DEVNULL).returncode == 0:
                break
            time.sleep(0.5)
        cls.admin(FIXTURE + (SCRIPTS / "setup-backup-views.sql").read_text()
                  + "alter role moneymate_backup login;")

    @classmethod
    def query(cls, role, sql):
        return subprocess.run(["docker", "exec", "-i", cls.container, "psql",
                               "-XqAt", "-v", "ON_ERROR_STOP=1", "-d", "postgres",
                               "-U", role], input=sql, capture_output=True, timeout=30)

    @classmethod
    def admin(cls, sql):
        result = cls.query("postgres", sql.encode())
        if result.returncode:
            raise RuntimeError(result.stderr.decode())

    def snapshot(self):
        result = self.query("moneymate_backup", STREAM)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def reject_change(self, change, undo, reason):
        self.admin(change)
        try:
            result = self.query("moneymate_backup", STREAM)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(reason, result.stderr)
            self.assertFalse(result.stdout, "Data emitted before preflight finished")
        finally:
            self.admin(undo)

    def test_migrations_are_supported(self):
        versions = tuple(sorted(p.name.split("_")[0].encode()
                                for p in (SCRIPTS.parent / "migrations").glob("*.sql")))
        self.assertEqual(versions, runpy.run_path(str(VALIDATOR))["VERSIONS"])

    def test_missing_table(self):
        self.reject_change("alter table private.edge_limits set schema auth;",
                           "alter table auth.edge_limits set schema private;",
                           b"Backup manifest mismatch")

    def test_filtered_or_redirected_view(self):
        view = "create or replace view mm_backup.edge_limits with (security_barrier=true) as select id from "
        for source in ("private.edge_limits where false", "public.spaces"):
            with self.subTest(source=source):
                self.reject_change(view + source, view + "private.edge_limits",
                                   b"Backup manifest mismatch")

    def test_permission_drift(self):
        for grant in ("update on mm_backup.profiles", "update(display_name) on mm_backup.profiles",
                      "select on public.profiles"):
            with self.subTest(grant=grant):
                self.reject_change(f"grant {grant} to moneymate_backup",
                                   f"revoke {grant} from moneymate_backup",
                                   b"Unexpected backup table privileges")

    def test_archive_validation(self):
        archive = self.snapshot()

        def check(data, valid):
            result = subprocess.run(["python3", VALIDATOR], input=data, capture_output=True)
            self.assertEqual(result.returncode == 0, valid)
            if valid:
                self.assertEqual(result.stdout, data)
            else:
                self.assertNotIn(b"mm_backup_complete", result.stdout)

        check(archive, True)
        # Account deletion adds triggers and an RPC but no new tables.
        check(archive.replace(b"20261212150000\n", b"20261212150000\n20261213100000\n"), True)
        limits = b"COPY private.edge_limits (id) FROM stdin;\n42\n\\.\n"
        receipts = b"COPY private.push_receipts (id) FROM stdin;\n\\.\n"
        ledger = b"COPY private.financial_requests (id) FROM stdin;\n\\.\n"
        for block in (limits, receipts, ledger):
            self.assertIn(block, archive)
            check(archive.replace(block, b""), False)
            check(archive.replace(block, block * 2), False)
        check(archive.replace(b"20261212150000", b"20261212160000"), False)
        check(archive[:-1], False)
        check(archive + b"unexpected\n", False)
        eight = archive.replace(limits + receipts, b"").replace(b"20261212150000\n", b"")
        check(eight, True)
        check(eight.replace(ledger, b"").replace(b"20261212140000\n", b""), True)


if __name__ == "__main__":
    unittest.main()
