#!/usr/bin/env bash
# Regenerates src/types/database.ts from the local database, i.e. from
# supabase/migrations/*. Run `supabase start` (or `supabase db reset`) first.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/src/types/database.ts"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

cd "$ROOT"
supabase gen types typescript --local --schema public > "$TMP"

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
  echo "// Source: supabase/migrations/* (schema v2)."
  echo "// Regenerate with: supabase/scripts/gen-types.sh"
  echo
  cat "$TMP"
} > "$OUT"

echo "Wrote $OUT"
