#!/usr/bin/env bash
# Scheduled runner only. Never write a plaintext dump to disk.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_EVENT_NAME:-} == schedule && ! -t 1 ]] || exit 1
: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}" "${BACKUP_RECIPIENT:?}"
[[ $PGHOST =~ ^[a-zA-Z0-9.-]+\.pooler\.supabase\.com$ && $BACKUP_RECIPIENT == age1* ]] || exit 1
image=postgres:17-alpine@sha256:cc4e2396139bef278ab10859a6c70354cdf388d845381a01ca0aadce12f104c0

# One data-only snapshot. Exclude Auth sessions, service configuration and Vault.
docker run --rm -e PGHOST -e PGUSER -e PGPASSWORD -e PGPORT=5432 \
  -e PGSSLMODE=verify-full -e PGSSLROOTCERT=system -e PGCONNECT_TIMEOUT=30 \
  "$image" pg_dump --dbname=postgres --no-password --format=custom --data-only \
  --no-owner --no-privileges --no-blobs --strict-names --lock-wait-timeout=30s \
  --table='(public|private).*' --table=auth.users --table=auth.identities \
  --table=supabase_migrations.schema_migrations |
  age --encrypt --recipient "$BACKUP_RECIPIENT"
