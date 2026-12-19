# MoneyMate beta backup and recovery

**Trial only.** The workflow allows scheduled runs on 13–19 December 2026 UTC
(14–20 December at 01:47 IST). Outside the window it skips all credentialed
steps, even if the switch is on. A late merge or missing secret shortens the
trial. After the trial turn off the repository switch, revoke the OAuth grant
and remove the trial Drive credentials. Keep the recovery key for retained copies.
No ongoing access or publication of the Google OAuth app is authorized.

**Status — prepared, inactive.** The hosted login passed a TLS and metadata check.
Drive upload and production recovery have not been exercised. Complete the activation checks
before collecting beta data. The only backup path is the scheduled GitHub
Actions workflow in [.github/workflows/db-backup.yml](../.github/workflows/db-backup.yml).
There is no manual backup command, alternate storage provider or artifact upload.

## Operating targets

| Item | Beta policy |
| --- | --- |
| Schedule | Daily at 20:17 UTC (01:47 IST the next day), from the default branch `main-revamp` |
| Recovery point objective | At most 24 hours of lost writes when daily snapshots succeed |
| Recovery time objective | Restore service within 4 hours of declaring an incident, subject to a hosted recovery rehearsal |
| Storage | Restricted folder in a dedicated team-controlled Google account’s My Drive, with two-step verification |
| Encryption | PostgreSQL 17 COPY text streamed directly into age hybrid ML-KEM-768 + X25519 encryption. The runner only writes ciphertext. |
| Retention | 30 days. The backup owner reviews and permanently purges expired copies daily, including Drive trash. This is an operational task, not automatic deletion. |
| Access | Named recovery operators only. Keep the private key in the team vault separate from Drive and GitHub. The runner gets only the public recipient. |

The snapshot includes all public and private tables, Auth users and identities,
and migration history from the same database snapshot. The migration files in
Git reconstruct the schema, functions and policies. Keep the corresponding
commit available. If hosted migrations lag behind the workflow revision,
inspect the archive's migration history on the isolated recovery machine
and use only the migrations that were deployed when the dump was taken.
The workflow commit in the filename identifies the backup code. It does
not certify the database revision. Auth sessions, Storage object bytes, Vault secrets, platform
configuration, function secrets and external provider settings require separate
recovery. See [Supabase backup scope](https://supabase.com/docs/guides/platform/backups)
and [PostgreSQL logical dumps](https://www.postgresql.org/docs/17/app-pgdump.html).

## Activation

1. On an encrypted recovery workstation, outside the checkout, use
   [age](https://github.com/FiloSottile/age) v1.4.0 to generate a hybrid identity
   with `age-keygen -o beta.agekey`. Protect the identity with permissions
   0600 and escrow it in the team vault. Use the public `age1pq1…` recipient
   from `age-keygen -y beta.agekey` for the workflow. Verify recovery access
   independently before enabling the schedule.
2. Use a dedicated Google Cloud OAuth client with Drive API enabled.
   Request offline consent for only
   [drive.file](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
   from the backup account. Keep the app in Testing for this trial. The
   [Testing grant expires after seven days](https://support.google.com/cloud/answer/15549945?hl=en).
   Use the desktop client with a loopback callback, PKCE and a state check.
   Do not renew the grant or publish the app for this trial.
3. With that same OAuth client create the destination in the root of My Drive.
   In the authorized API request step, POST JSON to
   `https://www.googleapis.com/drive/v3/files?fields=id` with content type
   `application/json`. Use the returned folder ID. A manually created folder
   may be invisible to this limited scope. Keep General access **Restricted**
   and do not add collaborators or place it inside a shared parent.

   ```json
   {"name":"MoneyMate beta backups","mimeType":"application/vnd.google-apps.folder"}
   ```

4. Create a fresh role with `CREATE ROLE moneymate_backup NOLOGIN NOINHERIT;`
   if it does not already exist. As `postgres`, run
   [setup-backup-views.sql](../supabase/scripts/setup-backup-views.sql)
   once in the SQL editor. This transaction checks privileges before commit.
   Leave login off until review. Never expose `mm_backup` via the Data API.
   Its owner-rights views expose all users' data in the selected tables,
   including sensitive Auth fields. Only the backup role gets SELECT.
   It needs neither direct table grants nor BYPASSRLS. The read-only session
   default is a precaution. Grants enforce the write restrictions.

   The scheduled job uses psql COPY in one repeatable-read transaction because
   pg_dump omits ordinary view contents. Generated columns are recomputed on
   restore. Before exporting any rows, the job checks the role's effective
   permissions and compares each view with the PostgreSQL 17 definition of
   a direct projection of the expected source columns. Filtered views,
   changed sources, extra grants and unsupported definitions stop the job.
   A PostgreSQL upgrade that changes view formatting requires another drill.

   Export and recovery both run [the stream validator](../supabase/scripts/validate-backup.py)
   with Python 3. It requires exactly 14, 15 or 17 ordered COPY sections for
   seven, eight or nine migrations respectively, including empty tables.
   Migrations ten through twelve keep the same 17 tables. Migration eleven
   (`20261214100000_complete_onboarding.sql`) adds
   `profiles.onboarding_shared_space_id`. Refresh the backup views during
   rollout even when upgrading from migration ten. The validator requires
   all nine profile columns in schema order for migrations eleven and twelve.
   Migration twelve (`20261215120000_get_my_space_ids.sql`) adds only an RPC.
   Merge the updated validator before applying it. The views from migration eleven
   need no changes. An unknown version, missing section or duplicate section
   blocks upload or
   rolls back recovery. Review the version list with each migration.
   If the table list or columns change, upgrade the views in place as
   described in [Upgrading the backup views](#upgrading-the-backup-views)
   before another drill. This includes applying migrations eight to eleven to
   the seven-migration database. Never rerun the provisioning script on a
   provisioned environment.
   After review, set a random password using psql's `\password moneymate_backup`
   over a verified admin connection. The database password has no expiry
   (`ALTER ROLE moneymate_backup LOGIN VALID UNTIL 'infinity';`). The Drive
   trial cutoff does not disable this login. Rotate on compromise and disable
   the role with `NOLOGIN` when retired.

   The runner verifies the pooler hostname using the
   [Supabase public CA](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt)
   in `supabase/scripts/prod-ca-2021.crt`. Review and replace it before
   26 April 2031 or when Supabase rotates the CA.

5. Create the GitHub Actions environment `beta-backup` and restrict deployment
   to `main-revamp`. Review changes to the workflow and backup scripts before
   merging. Store the following values only as environment secrets. Do not
   paste secrets into issues, logs, YAML or shell command arguments.

   | Secret | Value |
   | --- | --- |
   | `BACKUP_DB_HOST` | Supabase session pooler hostname ending in `.pooler.supabase.com`, port 5432, TLS hostname verification required |
   | `BACKUP_DB_USER` | `moneymate_backup.<project-ref>` for the session pooler |
   | `BACKUP_DB_PASSWORD` | Dedicated backup role password |
   | `BACKUP_AGE_RECIPIENT` | Verified public age recipient |
   | `BACKUP_DRIVE_CLIENT_ID`, `BACKUP_DRIVE_CLIENT_SECRET` | Dedicated Google OAuth client |
   | `BACKUP_DRIVE_REFRESH_TOKEN` | Offline grant for the backup account |
   | `BACKUP_DRIVE_FOLDER_ID` | Private folder created above |

6. After merge and review, within the trial window only, set the **repository variable** `DB_BACKUP_ENABLED`
   to `true`. Leave debug logging off. The next scheduled run must pass and
   create a new `beta-<run>-<attempt>-<commit>.sql.age` file. The uploader
   verifies ownership, privacy, parent, byte count and SHA-256 reported by
   [Drive](https://developers.google.com/workspace/drive/api/reference/rest/v3/files).
   Verify that first file with a controlled restore before beta launch.

Check the latest verified snapshot daily. Escalate failed, skipped or missing
runs immediately, including if no snapshot has succeeded in 24 hours. Check
provider quota, OAuth expiry, DB permissions and GitHub schedule status. GitHub
[can delay or disable schedules after inactivity](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).
Resolve the cause and verify the next scheduled upload. Pause new beta writes
if the recovery objective cannot be met. Do not count an unverified file as a backup.
Rotate a compromised grant or DB password immediately. Retain previous age
identities until every corresponding backup has expired.

## Upgrading the backup views

Each view lists its source columns explicitly, so a migration that adds a
table or column leaves the views stale. The export then stops with
`Backup manifest mismatch` and uploads nothing. To bring the views up to date
without touching the role's password, its expiry or the GitHub secrets:

1. Set the repository variable `DB_BACKUP_ENABLED` to `false` and confirm no
   backup run is in progress. Record the previous value.
2. Over a verified admin connection, as `postgres`, disable the backup login.
   This keeps the password and `VALID UNTIL 'infinity'`:

   ```sql
   ALTER ROLE moneymate_backup NOLOGIN;
   ```

3. Apply the migrations. Then run
   [upgrade-backup-views.sql](../supabase/scripts/upgrade-backup-views.sql)
   as `postgres`. In one transaction it checks that the login is disabled, no
   backup session is connected, `mm_backup` holds only the owner-rights views
   and nothing depends on them. It drops the views (never the schema, never
   `CASCADE`), recreates one security-barrier view per source table from the
   current columns, re-grants only `SELECT` to the backup role and verifies
   effective privileges and the export manifest before `COMMIT`. Any failed
   check rolls back the whole upgrade, leaving the previous views in place.
4. Re-enable the login with `ALTER ROLE moneymate_backup LOGIN;` and restore
   `DB_BACKUP_ENABLED` if the trial window is still open. Every scheduled run
   rechecks permissions and the manifest before exporting a row.

`python3 -B supabase/tests/backup_regression_test.py` covers the upgrade from
the seven-migration shape (14 views) to all twelve migrations (17 views), the
unchanged password hash and expiry, a no-op rerun, and rollback when a
dependent object, an extra object, an unreviewed table or a wider grant exists.

## Recovery

1. Freeze writes and outgoing notifications. Identify the latest verified file
   before the incident. Match the filename to the successful Actions run and
   trusted commit, and check Drive activity for modifications. Encryption alone
   does not authenticate the sender. Never restore an untrusted archive.
2. Download ciphertext onto a restricted encrypted workstation outside the
   checkout. Use the matching migration revision and Supabase/Postgres 17
   versions in a fresh, isolated local project. In a separate scratch directory
   copy only `supabase/config.jsonc` and `supabase/migrations/`. Set the project
   ID to `mmrestore7`, disable seeding under `db.seed`, disable external login
   providers and choose unused local ports. Run `supabase db start` from that
   scratch directory. Keep the database inaccessible to other users.
3. With Python 3, Docker and age available, run the restore from the trusted checkout with the identity path and
   ciphertext path. The helper only accepts local scratch container names
   beginning with `supabase_db_mmrestore`. It checks for an empty target, uses
   the local admin role to suspend the three automatic creation triggers, loads
   the snapshot, restores triggers, checks migration versions and expense totals
   and commits only after successful decryption and import. On failure discard
   the scratch project and investigate the archive and migration versions.

   ```sh
   bash supabase/scripts/restore-scratch.sh supabase_db_mmrestore7 /secure/beta.agekey /secure/snapshot.sql.age
   ```

4. Compare counts and representative records with trusted pre-incident totals.
   Verify profile and identity links, one active owner per occupied space,
   financial request keys, split totals and member isolation. For a static
   synthetic drill, compare every row using the command below. Never publish
   real records, identifiers or production counts.

   ```sh
   python3 supabase/scripts/verify-drill.py supabase_db_SOURCE supabase_db_mmrestore7
   ```

5. Reapply all deletions and access changes since the snapshot before any
   user access. Invalidate restored login challenges and pending invitations,
   clear stale device registrations and receipt jobs, require fresh sign-in
   and re-registration. Keep outgoing jobs off. Validate the sanitized data
   in a replacement hosted project with the matching migrations and Supabase
   support for managed Auth restoration. The local helper cannot target hosted
   databases. Reconfigure secrets, OAuth, functions and schedules, validate
   authorization and balances, then switch clients and resume writes. Record
   actual loss and elapsed time. Securely dispose of scratch copies and keys
   retrieved from the vault.

## Deletion requests

Apply the account-deletion procedure in [the API contract](API_CONTRACT.md#account-delete)
to live data, preserving de-identified shared financial history. The endpoint
does not modify existing encrypted files. Track the minimum identifiers
and deletion times needed for replay in a restricted register separate from the
database backups. Check that register during every recovery. Before reopening
access, migrate a restored instance through `20261214100000_complete_onboarding.sql`.
For each verified deletion after the snapshot, have a trusted operator run
`edge_account_delete` for the original UUID when its profile exists. Verify
success before removing the matching Auth user through the admin API.
Also check for de-identified profiles with unfinished Auth cleanup. Never
match on email or delete a new account created with a different UUID.
This reconciliation is manual. Encrypted snapshots
cannot be selectively edited in place. Keep affected files quarantined from
normal use until expiry and verify permanent deletion, including trash and
downloaded copies. If earlier removal is required, verify a clean post-deletion
snapshot first, permanently purge all affected older copies and document the
loss of older recovery points. Remove the replay entry when no affected copy remains.

## Restore drill — 13 December 2026

The restricted-view export ran against two local Supabase Postgres 17
projects with synthetic seed data and three synthetic Google identities.
The source connected locally as `moneymate_backup` without BYPASSRLS.
The target started unseeded. Using a disposable age key, the restore matched
counts and sorted full-row SHA-256 digests, including generated Auth columns.

| Schema | Tables matched | Rows matched |
| --- | ---: | ---: |
| Seven migrations | 14 | 43 |
| Nine migrations | 17 | 49 |

The nine-migration drill included one synthetic rate-limit row. Removing
its COPY section from an otherwise complete encrypted archive caused recovery
to roll back. A clean retry matched every row. Some optional tables were empty. Direct Auth, profile and Vault
reads, view writes and schema creation were denied. A missing view, an
unexpected table and column drift each stopped export. Truncated ciphertext
failed and the clean retry succeeded. A populated target rejected reimport.
The drill did not exercise hosted TLS, Google Drive or a hosted recovery.

A separate ten-migration recovery drill after two synthetic account deletions
matched all 17 tables by count and digest. Both de-identified profiles remained
and neither deleted Auth user was present.

Run `python3 -B supabase/tests/backup_regression_test.py` with Docker to
test schema, view and permission changes in an isolated Postgres container.
The eight-migration case uses a synthetic archive, without a full restore.
Run `python3 -B supabase/tests/drive_backup_test.py` for the simulated Drive
checks. They cover upload, plaintext refusal, folder privacy, redirect safety
and response verification. They do not establish that hosted credentials work.
Repeat the recovery drill after schema changes and at least quarterly.
