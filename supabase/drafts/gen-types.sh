#!/usr/bin/env bash
# Regenerates src/types/database.ts from supabase/drafts/schema_v2.sql.
#
# Loads the draft into a throwaway Postgres container and runs
# `supabase gen types typescript` against it. Needs Docker and the Supabase CLI.
# Once #3 lands real migrations, use `supabase gen types typescript --local`
# against `supabase start` instead and delete this script.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CONTAINER="moneymate-typegen-$$"
PORT="${TYPEGEN_PORT:-54329}"
PASSWORD="typegen"
OUT="$ROOT/src/types/database.ts"

cleanup() { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD="$PASSWORD" -p "127.0.0.1:$PORT:5432" postgres:17-alpine >/dev/null

for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
# pg_isready can pass before the init restart finishes
sleep 2

for f in auth_stub.sql schema_v2.sql; do
  docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres < "$ROOT/supabase/drafts/$f"
done

TMP="$(mktemp)"
supabase gen types typescript \
  --remote="postgresql://postgres:$PASSWORD@127.0.0.1:$PORT/postgres" \
  --schema public > "$TMP"

# The CLI prints unformatted TypeScript; reprint it with the project's own
# TypeScript compiler so diffs stay readable (no extra formatter dependency).
node -e '
  const fs = require("fs");
  const ts = require(require.resolve("typescript", { paths: [process.argv[2]] }));
  const file = process.argv[1];
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  fs.writeFileSync(file, ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(sf));
' "$TMP" "$ROOT"

{
  echo "// GENERATED FILE — do not edit by hand."
  echo "// Source: supabase/drafts/schema_v2.sql (schema v2 draft, issue #2)."
  echo "// Regenerate with: supabase/drafts/gen-types.sh"
  echo
  cat "$TMP"
} > "$OUT"
rm -f "$TMP"

echo "Wrote $OUT"
