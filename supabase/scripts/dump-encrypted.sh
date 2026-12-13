#!/usr/bin/env bash
# The workflow checks the opt-in and commit for manual verification. Never write a plaintext dump to disk.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_REF:-} == refs/heads/main-revamp && ! -t 1 ]] || exit 1
case ${GITHUB_EVENT_NAME:-} in
  schedule|workflow_dispatch) ;;
  *) exit 1 ;;
esac
: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}" "${BACKUP_RECIPIENT:?}"
[[ $PGHOST =~ ^[a-zA-Z0-9.-]+\.pooler\.supabase\.com$ && $BACKUP_RECIPIENT == age1* ]] || exit 1
image=postgres:17-alpine@sha256:cc4e2396139bef278ab10859a6c70354cdf388d845381a01ca0aadce12f104c0

# One data-only snapshot. Exclude Auth sessions, service configuration and Vault.
scripts=$(cd "$(dirname "$0")" && pwd)
docker run --rm -i -v "$scripts/prod-ca-2021.crt:/ca.crt:ro" -e PGHOST -e PGUSER -e PGPASSWORD -e PGPORT=5432 \
  -e PGSSLMODE=verify-full -e PGSSLROOTCERT=/ca.crt -e PGCONNECT_TIMEOUT=30 \
  "$image" psql -XqAt --dbname=postgres --no-password -v ON_ERROR_STOP=1 \
  <"$scripts/stream-backup.sql" |
  python3 "$scripts/validate-backup.py" |
  age --encrypt --recipient "$BACKUP_RECIPIENT"
