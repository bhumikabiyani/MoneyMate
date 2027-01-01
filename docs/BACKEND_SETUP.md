# Backend setup (Supabase, Firebase / Google Cloud, EAS)

Owner: Sujal (issue #1). This is the list of every backend resource MoneyMate
uses, who owns it, how to set it up from scratch and how to rotate its keys.

MoneyMate's backend is fully separate from finance-management: no Supabase
project, key, Firebase project or `google-services.json` from it is reused.

**No secret values go in this repository.** Keys live only in the Supabase
dashboard, the Firebase / Google Cloud console, EAS environment variables and our
password manager. `.env.example` lists variable names only.

Sign-in is **Google only** (docs/API_CONTRACT.md §1): no email codes, no
passwords, so there is no email sender to run.

## 1. Environments

| Environment | Used by | Supabase | Firebase / Google Cloud | EAS environment / channel |
|---|---|---|---|---|
| Local development | developers | local stack (`supabase start`, Docker) | `money-mate-3a330` | `development` |
| Beta (closed beta) | testers, preview builds | hosted project `money-mate` | `money-mate-3a330` | `preview` |
| Production | Play Store users | reuses `money-mate` until launch, then a new `moneymate-prod` project | `money-mate-3a330` | `production` |

One hosted Supabase project is enough for the beta (Free tier). Before the public
launch we create a separate production project, so test data never mixes with real
users' data. That move gets its own issue.

## 2. Resource inventory

Fill in the "Owner account" column when the resource is created. Use the shared
team accounts, not personal ones, wherever the service allows it.

| Resource | Name / id | Owner account | Where its secrets live |
|---|---|---|---|
| Supabase organization (v2) | `infra` (Free) | vjsujal | — |
| Supabase organization (v1) | bhumikabiyani's Org | bhumikabiyani | — |
| Supabase project (v1, live) | `moneymate` (`mjlnzmbhuwpdjmhufwdx`), Mumbai | bhumikabiyani | Serves the current v1 app and its data. **Not used by v2: never link, push config or run migrations against it.** |
| Supabase project (beta) | `money-mate` (`wlvewgfjyyirmmqtzqbb`), Mumbai (`ap-south-1`) | `infra` org | Database password and secret/service-role key: password manager only. Publishable (anon) key: EAS env vars |
| Firebase / Google Cloud project | `money-mate` (project id `money-mate-3a330`) | vjsujal | `google-services.json`: EAS file env var `GOOGLE_SERVICES_JSON`. FCM V1 service-account key: EAS credentials |
| Firebase Android app | package `com.moneymate.app` | (in the Firebase project) | — |
| Google OAuth clients | Web client "MoneyMate Supabase"; Android client(s) per signing key | (in the Google Cloud project) | Web client secret: Supabase dashboard and password manager only. Client IDs are public |
| Expo / EAS project | `@sujalvj/moneymate-app`, project id `d88a7db5-739f-4eeb-92ae-b3f63e07c2ab` | `sujalvj` | EAS env vars and credentials |
| EAS Android keystore | `MoneyMateProd` (default for all profiles), `com.moneymate.app`, SHA-1 `D9:37:68:81:41:1D:00:85:CD:F2:A0:3F:B5:14:4F:56:D4:ED:DB:0B` | `sujalvj` (on EAS) | The keystore itself stays on EAS; the fingerprint is public. An unused keystore for the old id `com.bhumikabiyani.moneymate` also exists on EAS |

## 3. Local development

Needs Docker (OrbStack or Docker Desktop) and the Supabase CLI
(`brew install supabase/tap/supabase`).

```bash
supabase start      # first run downloads the images (a few GB)
supabase status     # prints the local URLs and keys
supabase stop       # keeps the data; add --no-backup to wipe it
```

Configuration is in `supabase/config.jsonc` (the CLI's current format; older docs
call it `config.toml`). It sets:

- **Auth:** Google is the only provider; the email provider is off. Tests create
  users with the admin API (service-role key from `supabase status`).
- **Redirects:** only `moneymateapp://auth/callback` (unused by the native Google
  flow, kept for a future browser-based flow).
- **Data API:** new tables aren't exposed automatically; migrations grant access.
- **Off:** Realtime and Storage (not used yet).

To sign in with Google against the local stack, create `supabase/.env` (gitignored)
with the Web client from §6:

```bash
SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID=<web-client-id>.apps.googleusercontent.com
SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET=<web-client-secret>
```

Without it the stack still starts; Google sign-in just fails locally.

To point the app at the local stack, copy `.env.example` to `.env` and fill in:

- `EXPO_PUBLIC_SUPABASE_URL`: `http://127.0.0.1:54321` from an iOS simulator,
  `http://10.0.2.2:54321` from the Android emulator, or `http://<your-computer's-LAN-IP>:54321`
  from a phone on the same Wi-Fi.
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`: the `PUBLISHABLE_KEY` from `supabase status`.
- `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`: the Web client ID from §6.

After `supabase link`, the CLI pins the hosted service versions in
`supabase/.temp/`. If `supabase start` then fails to pull an image that doesn't
exist yet (we hit this with `postgrest:v17.1`), delete that one pin, e.g.
`rm supabase/.temp/rest-version`, and start again.

### 3.1 Database: migrations, seed, tests

The schema lives in `supabase/migrations/` (tables, access rules, triggers,
membership RPCs, built-in categories). `supabase/seed.sql` adds synthetic local
data: three users (Asha, Ben, Chen) and a shared space "Flat 4B". They can't
sign in; sign in with your own Google account to get a real user.

```bash
supabase db reset                 # rebuild the local database: migrations, then seed.sql
supabase test db                  # pgTAP tests in supabase/tests/database/
supabase db lint --level warning  # must print "No schema errors found"
supabase/scripts/gen-types.sh     # regenerate src/types/database.ts after a schema change
```

New migration: `supabase migration new <name>`, write the SQL, then run all four
commands above. Every new table needs `enable row level security`, explicit
grants to `authenticated` (nothing to `anon`), and policies.
`00_structure.test.sql` fails if a table has RLS off or `anon` has any grant.

### Onboarding (#9)

Run `python3 supabase/tests/rpc_races.py` on the seeded local stack to verify
replay after a committed request loses its response and two simultaneous
submissions return identical results.

On a hosted instance with backups, follow [Upgrading the backup views](BACKUP_RECOVERY.md#upgrading-the-backup-views)
when applying `20261214100000_complete_onboarding.sql`. It adds a profile
column and removes direct client updates to intent and completion time.
Deploy the matching backup validator before re-enabling exports. Roll out
the onboarding UI only after confirming the hosted migration history,
the authenticated RPC signature, and the nine profile columns in order
in both the source and backup view. Verify backup login and scheduling
have returned to their prior state within the trial window.

## 4. Hosted beta project (Supabase)

### 4.1 Create it
1. In the Supabase dashboard, in the **infra** organization, create the project
   (ours is `money-mate`) in Mumbai (`ap-south-1`): untick "Grant API access to new
   tables automatically", tick "Enable RLS on new tables automatically". Don't reuse
   the v1 `moneymate` project in bhumikabiyani's Org: it holds the live v1 data.
2. Generate the database password with the password manager and store it there.
3. Link the CLI (asks for the password; nothing is written to the repo):
   ```bash
   supabase link --project-ref <project-ref>
   ```

### 4.2 Auth settings
Apply them from `supabase/config.jsonc`, with `supabase/.env` filled in (§3), since
the CLI reads the Google client ID and secret from it:

```bash
supabase config push    # shows the diff and asks before changing anything
```

**Never push without `supabase/.env`:** the preview would show
`google.client_id` as a literal `env(...)` and the secret as "will not be
pushed", and pushing would enable Google with no usable client ID. Answer no if
you see that.

What the hosted project should show (Authentication):

| Setting | Value |
|---|---|
| Sign In / Providers → Google | Enabled; Client IDs = the Web client ID; secret = the Web client secret; "Skip nonce check" off |
| Sign In / Providers → Email | Disabled |
| Anonymous sign-ins | Off |
| URL Configuration → Site URL | `moneymateapp://auth/callback` |
| URL Configuration → Redirect URLs | `moneymateapp://auth/callback` only (no `localhost`, no wildcards) |
| Multi-factor (TOTP) | Left at the default (on); the app doesn't offer it yet |
| Data API → "Grant API access to new tables automatically" | Off (migrations grant access explicitly) |
| "Enable RLS on new tables automatically" | On |
| Rate limits | Sign-ups and sign-ins 30 / 5 min per IP |

### 4.3 API keys for the app
Project Settings → API Keys: the app uses the **publishable** key (it's public by
design; RLS protects the data). The **secret / service-role** key bypasses RLS:
it only goes into Supabase Edge Function secrets (#6, #15) and the password
manager, never into the app, EAS env vars or this repo.

## 5. Firebase (push notifications; also the Google Cloud project for sign-in)

1. In the Firebase console create the project (ours is `money-mate`, id
   `money-mate-3a330`; Analytics off). This
   also creates the Google Cloud project that holds the sign-in clients (§6).
2. Add an Android app with package `com.moneymate.app`. Download its
   `google-services.json`. Keep it out of git (it is in `.gitignore`); for local
   builds put it in the project root.
3. Store it in EAS for each environment (file variable, secret):
   ```bash
   eas env:set --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment development --environment preview --environment production
   ```
   `app.config.js` uses it at build time.
4. Project Settings → Service accounts → generate a new private key (JSON). Upload
   it to EAS as the **FCM V1** key, then delete the downloaded file:
   ```bash
   eas credentials -p android   # → build profile → Google Service Account → FCM V1
   ```
   Expo's push service uses it to deliver notifications sent by `notify-space`
   (#6).

## 6. Google sign-in (Google Cloud OAuth)

All in the Google Cloud console of the same project
(<https://console.cloud.google.com>, project picker → `money-mate`).

1. **Google Auth Platform → Branding / Audience** (OAuth consent screen):
   - User type **External**; app name `MoneyMate`; support and developer contact
     email: a team address.
   - Scopes: only `openid`, `email`, `profile` (non-sensitive, so no Google
     security review).
   - Authorized domain: `<project-ref>.supabase.co` (`supabase.co` itself is refused
     because it is a public suffix). Only the browser flow needs it; the native
     Android flow works without it.
   - **Closed beta: stay in "Testing"** and add each tester's Google address under
     Audience → Test users (at most 100 over the app's lifetime). Testing mode's
     7-day expiry only affects the Google grant: the app uses the ID token once
     and then runs on its own Supabase session, so testers stay signed in.
   - **Before the public release: publish the app** ("In production"). Google
     requires a homepage URL and a privacy policy URL on the Branding page first
     (Google Play needs the same privacy policy). Brand verification (logo on the
     consent screen) can follow.
2. **Clients → Create client → Web application**, name `MoneyMate Supabase`.
   Authorized redirect URI: `https://wlvewgfjyyirmmqtzqbb.supabase.co/auth/v1/callback`.
   Its client ID is the one the app and Supabase use (the ID token's audience).
   Save the client secret in the password manager.
3. **Clients → Create client → Android**, package `com.moneymate.app`,
   one client per signing key's SHA-1. Without a matching one, sign-in fails with
   `DEVELOPER_ERROR` on that build:
   - **EAS build key** (preview and production builds): `eas credentials -p android`
     → the build profile → shows the keystore's SHA-1.
   - **Local debug key** (if anyone runs `npx expo run:android`):
     `keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android -keypass android`.
   - **Play App Signing key** (once the app is on Google Play): Play Console →
     Test and release → App integrity → App signing → SHA-1.
   Android clients have no secret and don't go into Supabase.
4. Put the Web client ID in EAS (§7) and in your local `.env`.
5. Put the Web client ID and secret in `supabase/.env` (§3) and run
   `supabase config push` (§4.2). That enables Google with them and turns off the
   Email provider. (Alternatively enter them in Supabase → Authentication → Sign In /
   Providers → Google, and disable Email there.)

iOS (later): add an iOS client, its ID to Supabase's "Client IDs" (after the Web
one), turn on "Skip nonce check", and add Sign in with Apple (App Store 4.8).

## 7. EAS environment variables

Per environment (`development`, `preview`, `production`), see
`docs/BUILD_AND_RELEASE.md` §1 for the exact commands:

| Name | Type / visibility | Value |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | string / plaintext | `https://<project-ref>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | string / sensitive | the project's publishable key |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | string / plaintext | the Web OAuth client ID (public) |
| `GOOGLE_SERVICES_JSON` | file / secret | the Firebase Android config |

Set with `eas env:set` (`env:create` is deprecated), e.g.
`eas env:set --name EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID --value <id> --type string --visibility plaintext --environment development --environment preview --environment production`.
Leave out `--value` for the publishable key so it's prompted for, not saved in
shell history. All four are set in all three environments (as of 2026-12-12).

For `development`, the URL and key can also point at a developer's local stack
through their own `.env` instead.

Check (names only, never paste values into a PR):
```bash
eas env:list --environment preview
```

## 8. Rotating keys

| Key | When | How |
|---|---|---|
| Supabase publishable key | If abused (spam sign-ups) | Dashboard → API Keys → create a new publishable key, update `EXPO_PUBLIC_SUPABASE_ANON_KEY` in EAS, publish an OTA update (`docs/BUILD_AND_RELEASE.md`), then disable the old key once updated apps have rolled out |
| Supabase secret / service-role key | If it may have leaked; when someone leaves the team | Dashboard → API Keys → create a new secret key, update Edge Function secrets (`supabase secrets set`), redeploy functions, delete the old key |
| Database password | If it may have leaked; when someone leaves | Dashboard → Database → Reset password; update the password manager; re-run `supabase link` |
| Google Web client secret | If it may have leaked; when someone leaves | Google Cloud → Clients → the Web client → add a secret, paste it into Supabase's Google provider, then delete the old secret. The client ID doesn't change, so the app needs no update |
| Android OAuth client | When a signing key changes | Add a client with the new SHA-1 before the new build ships; delete the old one after |
| FCM V1 service-account key | Yearly, or if leaked | Firebase → Service accounts → generate a new key, `eas credentials` → replace FCM V1 key, then delete the old key in Google Cloud → IAM → Service accounts → Keys |
| `google-services.json` | Only if the Firebase app is recreated | Download again and replace the EAS file variable in each environment |

## 9. Verification (issue #1 checks)

```bash
# fresh clone: local stack starts from config alone
supabase start && supabase status

# hosted settings match the config (expect no changes besides Google provider fields)
echo n | supabase config push

# variables exist (names only)
eas env:list --environment preview

# nothing from other projects is referenced
git grep -n -i 'finance-management' -- ':!docs/BACKEND_SETUP.md'
```

Sign-in check on a preview build: a Google account signs in, a profile row is
created, the session survives a restart, sign-out shows the account picker again.

## 10. Invitations, push delivery and account deletion (#6 and #15)

### Local checks

Use a disposable seeded stack for these tests. The smoke test creates two
synthetic Auth accounts and a shared space. It uses local admin-generated
links and needs no real Google login or Expo credentials. Network access
for the smoke test is restricted to loopback.

```sh
supabase start
supabase test db
python3 supabase/tests/rpc_races.py
npx --yes deno@2.9.9 check supabase/functions/*/index.ts supabase/tests/edge_smoke.ts
npx --yes deno@2.9.9 test supabase/tests/functions
supabase functions serve
```

From another terminal in the same checkout, pipe local keys directly to
the smoke test. Do not print, save or share the status JSON.

```sh
supabase status -o json | npx --yes deno@2.9.9 run \
  --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY \
  --allow-net=127.0.0.1 supabase/tests/edge_smoke.ts
```

This exercises all six served routes and runs the notification handler
against real local Auth and PostgREST with an in-memory Expo replacement.
The notification test retries the same expense and checks one submission.
The deletion test commits cleanup for a synthetic owner before retrying
through the served endpoint. It verifies denial of other actions during
that gap, account removal and rejection of old access and refresh tokens.
It also tests the ordinary deletion path with the second account.

### Hosted rollout

1. Verify the selected project. Apply migrations through
   `20261213100000_account_delete.sql` before deploying. The six
   `edge_*` RPCs are service-only. Keep gateway JWT verification enabled.
   These migrations add three private tables, so follow
   [Upgrading the backup views](BACKUP_RECOVERY.md#upgrading-the-backup-views)
   around the migration: pause the backup job and login first, upgrade the
   views afterwards.
2. Confirm the runtime supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY`. Store a unique random 32-byte hex value
   as the `PUSH_RECEIPT_SECRET` function secret. Set `EXPO_ACCESS_TOKEN`
   if Expo push access security is enabled. Keep FCM credentials in EAS.
   Never put privileged keys in the app, repository or logs.
3. Deploy all six functions with `supabase functions deploy`. Leave the
   client switch to #11 and #12. Verify the invite link on a test device
   and check a notification with two test accounts before rollout.
4. Configure the receipt schedule below. Without it, only immediate
   Expo errors are processed. An accepted ticket does not confirm delivery.

### Deletion rollout

Run the backup checks and review the [recovery procedure](BACKUP_RECOVERY.md#deletion-requests)
before accepting live deletions. Verify the separate Settings confirmation,
Google access revocation, local sign-out and deleted member labels on a test
account. If Auth deletion fails, the de-identified account loses data access
immediately. Have the same user retry the confirmed request. Investigate
persistent failures with a trusted operator and never restore the profile
to regain access.

### Delayed Expo receipts

Enable Supabase Cron and pg_net. In Vault, store the project URL without
a trailing slash as `mm_project_url`, the legacy **anon JWT** as
`mm_anon_jwt`, and the same scheduler secret as `mm_receipt_secret`.
Only trusted operators should have access to Vault and HTTP request logs.
Rotate the function secret and its Vault copy together. Run the following
in the target project's SQL editor after verifying the Vault entries.

```sql
select cron.schedule('mm-push-receipts', '*/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mm_project_url')
           || '/functions/v1/notify-space',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mm_anon_jwt'),
      'x-receipt-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mm_receipt_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);
```

The worker returns only a processed count. It checks up to 1,000 tickets
per run beginning 15 minutes after submission. Missing receipts become
eligible again after five minutes. Tickets age out after 24 hours.
Check the HTTP response status as well as the Cron job status. A 401
indicates a credential mismatch. A 503 leaves the batch eligible for
another check. The worker never resends a notification. See
[Expo delivery receipts](https://docs.expo.dev/push-notifications/sending-notifications/)
and [Supabase scheduling](https://supabase.com/docs/guides/functions/schedule-functions).
