"""Stream only complete MoneyMate COPY archives. Never log a row or write plaintext."""

import re
import sys

BASE = (
    b"auth.users", b"auth.identities", b"public.profiles", b"public.spaces",
    b"public.space_members", b"public.space_invitations", b"public.categories",
    b"public.expenses", b"public.expense_splits", b"public.settlements",
    b"public.savings", b"public.budgets", b"public.push_tokens",
)
HISTORY = b"supabase_migrations.schema_migrations"
VERSIONS = (
    b"20261212130000", b"20261212130100", b"20261212130200", b"20261212130300",
    b"20261212130400", b"20261212130500", b"20261212130600",
    b"20261212140000", b"20261212150000", b"20261213100000", b"20261214100000",
    b"20261220100000", b"20261220110000", b"20261220120000",
)
LEDGER = (b"private.financial_requests",)
EDGE = (b"private.edge_limits", b"private.push_receipts")
EXPECTED = {
    VERSIONS[:7]: BASE + (HISTORY,),
    VERSIONS[:8]: BASE + LEDGER + (HISTORY,),
    VERSIONS[:9]: BASE + LEDGER + EDGE + (HISTORY,),
    VERSIONS[:10]: BASE + LEDGER + EDGE + (HISTORY,),
    VERSIONS[:11]: BASE + LEDGER + EDGE + (HISTORY,),
    VERSIONS[:12]: BASE + LEDGER + EDGE + (HISTORY,),
    VERSIONS[:13]: BASE + LEDGER + EDGE + (HISTORY,),
    VERSIONS: BASE + LEDGER + EDGE + (HISTORY,),
}
PROFILE_FIELDS_V11 = (
    b"id, display_name, avatar, usage_intent, onboarding_completed_at, deleted_at, "
    b"created_at, updated_at, onboarding_shared_space_id"
)
PROFILE_FIELDS_V14 = PROFILE_FIELDS_V11 + b", push_details"


def profile_fields_ok(versions, fields):
    if b"20261220120000" in versions:
        return fields == PROFILE_FIELDS_V14
    return b"20261214100000" not in versions or fields == PROFILE_FIELDS_V11


HEADER = re.compile(rb"COPY ([a-z_]+\.[a-z_]+) \(([a-z_]+(?:, [a-z_]+)*)\) FROM stdin;\n")
END = b"\\set mm_backup_complete true\n"


def validate(source, target):
    tables, versions = [], []
    profile_fields = None
    for line in source:
        if line == END:
            if (EXPECTED.get(tuple(sorted(versions))) != tuple(tables)
                    or not profile_fields_ok(versions, profile_fields)
                    or source.read(1)):
                raise ValueError
            target.write(END)
            return
        header = HEADER.fullmatch(line)
        if not header:
            raise ValueError
        table, fields = header.groups()
        if table in tables or table not in EXPECTED[VERSIONS]:
            raise ValueError
        tables.append(table)
        columns = fields.split(b", ")
        if table == b"public.profiles":
            profile_fields = fields
        if table == HISTORY:
            version_index = columns.index(b"version")
        target.write(line)
        for row in source:
            if row == b"\\.\n":
                target.write(row)
                break
            if b"\r" in row or row.count(b"\t") != len(columns) - 1 or not row.endswith(b"\n"):
                raise ValueError
            if table == HISTORY:
                version = row[:-1].split(b"\t")[version_index]
                if version not in VERSIONS or version in versions:
                    raise ValueError
                versions.append(version)
            target.write(row)
        else:
            raise ValueError
    raise ValueError


if __name__ == "__main__":
    try:
        validate(sys.stdin.buffer, sys.stdout.buffer)
    except (ValueError, OSError):
        sys.exit("Incomplete or unsupported backup. Check migration history and COPY sections.")
