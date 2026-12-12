# Backend setup (Supabase, Firebase, EAS)

Owner: Sujal (issue #1). This is the list of every backend resource MoneyMate
uses, who owns it, how to set it up from scratch and how to rotate its keys.

MoneyMate's backend is fully separate from finance-management: no Supabase
project, key, Firebase project or `google-services.json` from it is reused.

**No secret values go in this repository.** Keys live only in the Supabase
dashboard, the Firebase console, EAS environment variables and our password
manager. `.env.example` lists variable names only.

## 1. Environments

| Environment | Used by | Supabase | Firebase | EAS environment / channel |
|---|---|---|---|---|
| Local development | developers | local stack (`supabase start`, Docker) | the beta Firebase project | `development` |
| Beta (closed beta) | testers, preview builds | hosted project `money-mate` | `moneymate` | `preview` |
| Production | Play Store users | reuses `money-mate` until launch, then a new `moneymate-prod` project | `moneymate` | `production` |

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
| Firebase project | `moneymate` | _to fill_ | `google-services.json`: EAS file env var `GOOGLE_SERVICES_JSON`. FCM V1 service-account key: EAS credentials |
| Firebase Android app | package `com.bhumikabiyani.moneymate` | (in the Firebase project) | — |
| Expo / EAS project | `@sujalvj/moneymate-app`, project id `d88a7db5-739f-4eeb-92ae-b3f63e07c2ab` | `sujalvj` | EAS env vars and credentials |
| Auth email sender (SMTP) | _to choose_ (see §4.3) | _to fill_ | SMTP password: Supabase dashboard only |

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

- **Auth:** email sign-in with a 6-digit one-time code (no passwords, no magic
  links), codes valid for 10 minutes, at most one code per minute per address.
  Email template: `supabase/templates/otp_code.html`.
- **Redirects:** only `moneymateapp://auth/callback`.
- **Off:** Realtime and Storage (not used yet).

Local emails are not really sent: open Mailpit at <http://127.0.0.1:54324> to
read the codes.

To point the app at the local stack, copy `.env.example` to `.env` and fill in
the values from `supabase status`:

- `EXPO_PUBLIC_SUPABASE_URL`: `http://127.0.0.1:54321` from an iOS simulator,
  `http://10.0.2.2:54321` from the Android emulator, or `http://<your-computer's-LAN-IP>:54321`
  from a phone on the same Wi-Fi.
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`: the `PUBLISHABLE_KEY`.

After `supabase link`, the CLI pins the hosted service versions in
`supabase/.temp/`. If `supabase start` then fails to pull an image that doesn't
exist yet (we hit this with `postgrest:v17.1`), delete that one pin, e.g.
`rm supabase/.temp/rest-version`, and start again.

Migrations (`supabase/migrations/`) and local seed data (`supabase/seed.sql`)
arrive with #3. Until then the local database has no MoneyMate tables;
`supabase start` warns that `seed.sql` is missing, which is expected.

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
Apply them from `supabase/config.jsonc` instead of clicking through the dashboard:

```bash
supabase config push    # shows the diff and asks before changing anything
```

The table below is what that sets, for checking in the dashboard (Authentication):

| Setting | Value |
|---|---|
| Sign In / Providers → Email | Enabled |
| Email OTP length / expiry | 6 digits / 600 seconds |
| Passwords | Not used by the app (leave the provider default) |
| Anonymous sign-ins | Off |
| Data API → "Grant API access to new tables automatically" | Off (migrations grant access explicitly) |
| "Enable RLS on new tables automatically" | On |
| URL Configuration → Site URL | `moneymateapp://auth/callback` |
| URL Configuration → Redirect URLs | `moneymateapp://auth/callback` only (no `localhost`, no wildcards) |
| Emails → Templates → "Confirm signup" and "Magic Link" | Subject "Your MoneyMate sign-in code", body from `supabase/templates/otp_code.html` (shows `{{ .Token }}`, no link) |
| Rate limits | Token verifications 30 / 5 min per IP; sign-ups and sign-ins 30 / 5 min per IP |

### 4.3 Email sending (needed before the beta)
Supabase's built-in email service only sends a few emails per hour and only to
team members' addresses, so testers wouldn't get their codes. Before inviting
testers, set up a custom SMTP sender (Project Settings → Authentication → SMTP),
for example Resend, Brevo or Amazon SES, with a sender like
`MoneyMate <no-reply@…>` on a domain we control. Then raise the "emails sent per
hour" rate limit to fit the beta (`config.jsonc` sets 100/hour; `supabase config push` applies it). Record the provider in §2.

On the Free plan Supabase also refuses custom email templates until a custom
SMTP sender is set. Until then the hosted project sends its default emails, which
contain a link, not the 6-digit code, so **code sign-in on the hosted project
only works after this step.** Once SMTP is configured, run `supabase config push`
again to apply the templates.

### 4.4 API keys for the app
Project Settings → API Keys: the app uses the **publishable** key (it's public by
design; RLS protects the data). The **secret / service-role** key bypasses RLS:
it only goes into Supabase Edge Function secrets (#6, #15) and the password
manager, never into the app, EAS env vars or this repo.

## 5. Firebase (push notifications on Android)

1. In the Firebase console create the project `moneymate` (Analytics off).
2. Add an Android app with package `com.bhumikabiyani.moneymate`. Download its
   `google-services.json`. Keep it out of git (it is in `.gitignore`); for local
   builds put it in the project root.
3. Store it in EAS for each environment (file variable, secret):
   ```bash
   eas env:create --environment preview --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
   ```
   Repeat for `development` and `production`. `app.config.js` uses it at build time.
4. Project Settings → Service accounts → generate a new private key (JSON). Upload
   it to EAS as the **FCM V1** key, then delete the downloaded file:
   ```bash
   eas credentials -p android   # → production/preview build profile → Google Service Account → FCM V1
   ```
   Expo's push service uses it to deliver notifications sent by `notify-space`
   (#6).

## 6. EAS environment variables

Per environment (`development`, `preview`, `production`), see
`docs/BUILD_AND_RELEASE.md` §1 for the exact commands:

| Name | Type / visibility | Value |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | string / plaintext | `https://<project-ref>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | string / sensitive | the project's publishable key |
| `GOOGLE_SERVICES_JSON` | file / secret | the Firebase Android config |

For `development`, the URL and key can also point at a developer's local stack
through their own `.env` instead.

Check (names only, never paste values into a PR):
```bash
eas env:list --environment preview
```

## 7. Rotating keys

| Key | When | How |
|---|---|---|
| Supabase publishable key | If abused (spam sign-ups) | Dashboard → API Keys → create a new publishable key, update `EXPO_PUBLIC_SUPABASE_ANON_KEY` in EAS, publish an OTA update (`docs/BUILD_AND_RELEASE.md`), then disable the old key once updated apps have rolled out |
| Supabase secret / service-role key | If it may have leaked; when someone leaves the team | Dashboard → API Keys → create a new secret key, update Edge Function secrets (`supabase secrets set`), redeploy functions, delete the old key |
| Database password | If it may have leaked; when someone leaves | Dashboard → Database → Reset password; update the password manager; re-run `supabase link` |
| SMTP password / API key | Per provider policy or if leaked | Rotate at the provider, paste into Supabase → Authentication → SMTP |
| FCM V1 service-account key | Yearly, or if leaked | Firebase → Service accounts → generate a new key, `eas credentials` → replace FCM V1 key, then delete the old key in Google Cloud → IAM → Service accounts → Keys |
| `google-services.json` | Only if the Firebase app is recreated | Download again and replace the EAS file variable in each environment |

## 8. Verification (issue #1 checks)

```bash
# fresh clone: local stack starts from config alone
supabase start && supabase status

# variables exist (names only)
eas env:list --environment preview

# nothing from other projects is referenced
git grep -n -i 'finance-management' -- ':!docs/BACKEND_SETUP.md'
```
