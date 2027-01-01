# Authentication, sessions and account isolation

Issue #8. How MoneyMate signs people in, keeps them signed in, and keeps one account's data away from another on a shared phone.

## Sign-in: Google only, through Android Credential Manager

Decided in the API contract (§1, #2): no passwords, no email codes; the email provider is disabled on the server.

1. **Account chooser.** `googleAuth.requestIdToken()` (`src/services/googleAuth.ts`) calls our own Expo Kotlin module `modules/google-credential`. It uses Google's official libraries, `androidx.credentials` 1.6.0, `credentials-play-services-auth` 1.6.0 and `googleid` 1.2.0 (the newest stable releases this project's Kotlin 2.1 toolchain can compile; `googleid` 1.2.1 needs Kotlin 2.4); no third-party or paid SDK. The module:
   - creates a fresh nonce per attempt (below)
   - shows Google's "Sign in with Google" account chooser (`GetSignInWithGoogleOption` with the **Web** client ID `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, and `setNonce(hashed nonce)`). This chooser always lets the user pick or add an account, which suits an explicit button and switching accounts.
   - returns `{ idToken, rawNonce }`.
2. **Token exchange.** `authService.signInWithGoogle()` (`src/services/auth.ts`) calls `supabase.auth.signInWithIdToken({ provider: 'google', token, nonce: rawNonce })`. Supabase verifies the token and the nonce. A new user's account is created, and #3's trigger adds exactly one profile and one personal space.
3. **Afterwards.** The Supabase session is stored and refreshed as before. The ID token and raw nonce live only in local variables for that one call: never stored, cached, logged or put in app state.

### Nonce (Supabase nonce validation stays on)

- **The raw nonce:** 32 bytes from `SecureRandom` as 64 lowercase hex characters, new for every attempt (`NonceFactory.kt`).
- **To Google:** SHA-256 over the UTF-8 bytes of the raw nonce string, encoded as 64 lowercase hexadecimal characters. Credential Manager passes it to Google, and Google includes it in the ID token's `nonce` claim. [Supabase Android sign-in guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google?platform=android&queryGroups=platform)
- **To Supabase:** the **raw** value. Supabase hashes it the same way and rejects the token unless the hashes match. It also rejects a token that has a nonce when none is passed, and the reverse. "Skip nonce check" stays **off** (`supabase/config.jsonc`).
- **Effect:** an intercepted ID token cannot be exchanged on its own; it needs the raw nonce, which never leaves the app except in that one TLS request to Supabase.
- **Tests:** the format, the SHA-256 known answer and freshness are covered by JVM tests (`npm run test:native`). The raw-to-Supabase and hash-in-token flow and rejection of mismatched or missing nonces are covered by `npm run test:auth`.

### Outcomes

| Outcome | Result | Shown to the user |
|---|---|---|
| Chooser closed, interrupted, or the app went to the background | `cancelled` | nothing |
| Repeated taps | one chooser and one token exchange, shared (JS single-flight plus a native in-flight guard) | — |
| Already signed in | `alreadySignedIn`, no chooser | (not reachable from the UI) |
| No Google Play services / credential provider (`UNSUPPORTED`), or a binary without the module | `unsupportedDevice` | "isn't available on this device" |
| No usable Google account (`NO_CREDENTIAL`) | `noGoogleAccount` | "Add a Google account" |
| Credential Manager failure (`FAILED`: usually a client ID / package / SHA-1 mismatch, or no network) | `googleFailed` | "couldn't be completed" |
| Not a Google ID token, or a malformed nonce | `configuration` | "isn't set up correctly" |
| Supabase rejects the token (expired, wrong audience or issuer, nonce mismatch) | `invalidToken` | "couldn't verify" |
| Google provider disabled on the server | `configuration` | as above |
| Server error during signup (HTTP 5xx, e.g. the profile trigger failing) | `unavailable` | "temporarily unavailable" |
| Sign-out while the chooser is open, or during the exchange | `cancelled`; any late session is revoked and removed | — |

**Clearing Google's state.** After a failed exchange, and whenever a session ends, the app calls `clearCredentialState()`. That covers sign-out (also offline), expiry, revocation and a finished interrupted sign-out. The next sign-in therefore always shows the chooser, which is how accounts are switched. As Google notes, signing out does not remove the permissions already granted to the app.

### No sign-in links

- The app handles no auth redirect URLs: `detectSessionInUrl: false`, and there is no deep-link handler. A test fails if `exchangeCodeForSession`, `setSession` or `Linking` appear in the auth layer.
- The only allowed redirect is `moneymateapp://auth/callback`. It is unused by the native flow.

### Package ID and device safety

- **Final ID:** `com.moneymate.app`.
- **The collision.** A separate private app on some of our devices uses the same ID. Android lets an APK replace an installed app with the same ID **only if it is signed with the same key**, and the replacement inherits that app's data.
- **What prevents it.** MoneyMate's local builds are therefore signed with a **dedicated** debug key, never React Native's shared debug key; EAS builds use the EAS key. An accidental install over the other app is then refused by Android rather than taking over its data.
- **Rules:**
  1. Never uninstall, clear or overwrite the other app.
  2. Before any install, check the target device with `scripts/safe-install-android.sh`. It refuses if an app with this ID is installed and was not signed with our certificate.

### Local debug signing

- **The key.** It lives outside the repository, for example `~/.android/moneymate/moneymate-debug.keystore` (PKCS12, RSA 3072, `chmod 600`). Its password is random and stored only in the developer's `~/.gradle/gradle.properties`:
  ```properties
  MONEYMATE_DEBUG_STORE_FILE=/Users/<you>/.android/moneymate/moneymate-debug.keystore
  MONEYMATE_DEBUG_STORE_PASSWORD=<from the password manager>
  MONEYMATE_DEBUG_KEY_ALIAS=moneymate-debug
  MONEYMATE_DEBUG_KEY_PASSWORD=<same>
  ```
- **The plugin.** `plugins/withMoneyMateDebugSigning.js` rewrites the debug signing config on every `expo prebuild`. If the key is not configured, packaging a local APK **fails** rather than falling back to the shared key. EAS builds (`EAS_BUILD=true`) are left alone. `*.keystore` is gitignored.
- **Registered fingerprint.** Run `apksigner verify --print-certs <apk>` and compare the SHA-1 with the Android OAuth client registration for `com.moneymate.app` in Google Cloud.
- **Sharing.** Another developer needs this exact keystore (shared through the password manager), or their own key with its own registered SHA-1.

### What the hosted setup must match (owner: Sujal; see docs/BACKEND_SETUP.md §4–§7)

| Setting | Required value | Status (2026-12-13) |
|---|---|---|
| Package ID | `com.moneymate.app` everywhere (app.json, Firebase Android app, OAuth clients, EAS keystore) | decided |
| Google provider | enabled; Client IDs = the **Web** client ID first; "Skip nonce check" **off** | as configured in #1 |
| Email provider | disabled | as configured in #1 |
| Android OAuth clients (`com.moneymate.app`) | EAS production/preview key; **the MoneyMate debug key above**; Play App Signing key later | Sujal confirmed debug registration. The local APK matches the registered SHA-1. |
| Consent screen | Testing, with the test Google accounts as Test users | four accounts added |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | in each EAS environment and the local environment | Local ID matches the supplied Firebase file. EAS setup previously confirmed. |
| #3 migrations on the hosted project | applied before the first tester signs in | deployed |

### Final integration results (2026-12-13)

The Android debug APK built locally with Gradle. The package and signing SHA-1 match the confirmed Android registration. The Firebase JSON matches the expected project and package, and its Web client matches the local environment. The hosted Auth settings endpoint accepted the publishable key and reported Google enabled. The Firebase export contains the Web client but omits the Android OAuth certificate, so the signing comparison uses the fingerprint confirmed by Sujal.

The local integration passed 358 JavaScript tests, 101 native JVM checks, typecheck, 21 Expo Doctor checks, Android bundle export, and five install-guard scenarios with simulated ADB. After fast-forwarding to `main-revamp` commit `7c66ed4`, the APK rebuilt locally and the app checks passed again. The updated backend suite passed 376 pgTAP assertions against a disposable local database, database lint and concurrency checks, the generated database type comparison, Edge Function typecheck and 19 handler tests, and 13 backup regression tests.

The first phone already had `com.moneymate.app` installed with a different signing certificate. The check-only guard found the collision and left the existing app and its data untouched. The second phone passed the collision check, installed the rebuilt APK, and reached the sign-in screen through the local development server over USB.

| Samsung device check | Observed result |
|---|---|
| Fresh launch and picker cancellation | The app reached sign-in after installation and returned there when the picker was cancelled. |
| Two approved Google accounts and hosted nonce validation | Both accounts signed in. A one-time device probe supplied an incorrect raw nonce for the second account. Hosted Supabase rejected it as a nonce mismatch without issuing a session, then accepted the original nonce for the same Google token. |
| Hosted signup records | Each account had exactly one profile, one personal space, and one active owner membership. The local database suite also verifies creation from a fresh signup. |
| Session persistence and refresh | The first account survived normal and offline process restarts and reconnecting. A forced refresh through the app's Supabase client rotated the refresh token for each account. |
| Sign-out and switching | The first account signed out online and the second signed in. The second signed out offline and remained signed out after restart and reconnection. |
| Notification capture isolation | The two synthetic payments landed in two distinct account queues. A third payment posted while signed out was discarded. Notification access was revoked and the synthetic-only marker was removed after testing. |
| Device logs | A scan of 2,831 app UID log lines found no JWTs, email addresses, token or nonce values, or fatal exceptions. The phone was left signed out with the debug APK installed. |

The device refresh check called the real refresh path directly. Automated regression checks cover expired-session refresh and recovery from interrupted sign-out.

The hosted settings reported by Sujal are a one-hour access-token lifetime, refresh-token rotation, and no session inactivity timeout. Track an app lock and a hosted inactivity timeout as follow-ups outside Issue #8.

The API contract still references the retired Google sign-in library and its `revokeAccess()` method. Sujal owns the contract update for Credential Manager and Google access revocation during account deletion.

### Profile and personal space at signup (#3)

- **What happens.** A user's first successful `signInWithIdToken` inserts an `auth.users` row. The `on_auth_user_created` trigger, in the same transaction, then creates:
  - **one** profile (`display_name` null, `onboarding_completed_at` null)
  - **one** personal space, with the user as `owner`.
- **Guarantees.**
  - `profiles.id` is the primary key, and the `spaces_one_personal_per_user` unique index allows only one personal space per user.
  - Signing in again updates the user and creates nothing new.
  - If the trigger fails, the signup fails as a whole (HTTP 500, which the app shows as "temporarily unavailable"); no half-created account remains.
- **Verified locally** against the `main-revamp` migrations on a disposable database: Sujal's 95 pgTAP tests pass, plus our own checks of signup, repeat sign-in, a rejected second personal space, RLS per user, and no access for an account without a profile or for `anon`.
- **Notes for #9.**
  - Read the own profile with `get_my_profile()`: column grants hide `onboarding_completed_at` from a plain `select`.
  - A caller without an active profile gets `MM001` from every RPC and no rows from any table.
- **Prerequisite.** The hosted project must have the migrations **before** the first tester signs in. A user created earlier has no profile and cannot use the app.

### Device test checklist (two of the four test Google accounts, A and B)

**Before you start:**
- The debug key's SHA-1 is registered.
- Run `scripts/safe-install-android.sh <apk> <serial> --check-only` before installation. For the initial test install, use `--fresh-only` to stop if the package exists under any device user or profile.
- Both test accounts are added to the device, and the debug-only synthetic marker is created **before** notification access is granted (see below).

1. **Fresh install.** The splash goes straight to the sign-in screen, with no flash.
2. **Cancel.** Tap "Continue with Google", then close the chooser: no error. Double-tap the button: only one chooser opens.
3. **Sign in as A.** The account screen shows A's email. In SQL (dashboard), A has exactly 1 profile, 1 personal space and 1 owner membership:
   ```sql
   select u.email,
     (select count(*) from public.profiles p where p.id = u.id) as profiles,
     (select count(*) from public.spaces s where s.created_by = u.id and s.type = 'personal') as personal_spaces,
     (select count(*) from public.space_members m join public.spaces s on s.id = m.space_id
       where m.user_id = u.id and s.type = 'personal' and m.role = 'owner' and m.status = 'active') as owner_rows
   from auth.users u where u.email in ('<A>', '<B>');
   ```
4. **Restore, refresh, and offline.** Restart and verify A returns without the chooser. Verify refresh around the one-hour token lifetime by reopening the app and confirming a refresh in Supabase Auth logs without copying tokens. Restart in airplane mode and verify A stays signed in, then reconnect and verify the offline banner clears if it appeared.
5. **Capture (synthetic mode).** Post a synthetic payment: it lands only in A's queue (`files/inbox_owned/<A id>/`).
6. **Sign out.** The capture owner is cleared, SecureStore holds no session, and a payment posted now is discarded. The next "Continue with Google" shows the chooser (no automatic re-selection of A).
7. **Sign in as B.** Same SQL: B has 1, 1, 1. B sees none of A's data, and a payment lands only in B's queue.
8. **Back to A.** Sign out B and sign in as A again: same user id, still 1 profile and 1 personal space.
9. **Interrupted sign-out.** In airplane mode, tap sign-out and kill the app immediately. Relaunch: A is signed out, not restored.
10. **Logs.** Search `adb logcat` for `eyJ`, both emails, `refresh_token` and `nonce`: no matches. No crashes in `adb logcat -b crash`.
11. **Cleanup.** Revoke notification access, delete the synthetic marker, dismiss the test notifications, and uninstall **only** our build (after `safe-install-android.sh` confirms the installed `com.moneymate.app` is signed with our key).

## Session storage

- **SecureStore only.** The session lives only in Expo SecureStore (`src/services/secureSessionStorage.ts`). There is no AsyncStorage fallback.
- **Chunked.** It is split into chunks of at most 1,800 bytes. A real session is about 2.2 KB, so 2 chunks.
- **Crash-safe replacement.** A new value is written to the inactive slot, a single manifest write commits it, and the old slot is then deleted.
- **Corrupted or unreadable data** (bad manifest, missing chunk, checksum mismatch, keystore error) is wiped and treated as signed out. It is never used.
- **Interrupted deletes.** The manifest is removed first. The first read in each process that finds no manifest sweeps any leftover chunks, which could hold a refresh token.
- **Backups.** SecureStore entries are `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` (iOS). All app data is excluded from Android backup and device transfer (`plugins/withNoBackup.js`).

## Session lifecycle

| Situation | Result |
|---|---|
| Cold start, valid token | Signed in from storage without waiting for the network. A background server check can then confirm the session and renew capture. |
| Cold start, expired token | Refreshed (rotated) before the app shows. |
| No network or a gateway error while refreshing | Stays signed in with `offline: true`. The session is kept. Retried in the background and when the app returns to the foreground. `getSession` answers within 6 s instead of waiting out supabase-js's ~30 s retry loop. |
| Refresh token rejected (revoked, reused, expired) | Session wiped, state `signedOut` / `expired`. |
| Session or user deleted on the server | Detected by `validateSession` (at most every 5 min in the foreground). Wiped, state `signedOut` / `revoked`. |
| Background / foreground | Token refresh runs only in the foreground (`supabase.ts`). The foreground policy is in `src/hooks/authLifecycle.ts`. |

**Ordering guarantees** (`createAuthService`):

- Every state change goes through one queue.
- When a session ends (sign-out, expiry, revocation, account switch), the `onSessionEnded` hooks for that account finish before any listener hears about the next state.
- A session read that started before a sign-out or expiry is discarded, so it cannot sign the user back in.
- Concurrent sign-outs share one run.

## Sign-out, and its offline limitation

`signOut()` always runs these, in order:

1. Save a "sign-out pending" marker in SecureStore.
2. Stop notification capture and unbind the Expense Inbox (awaited), **before any network request**. Nothing can re-enable capture until a new session is verified.
3. Run the cleanup hooks (delete widget selections, blank placed widgets).
4. Revoke this device's session on the server (`scope: local`).
5. Delete the session and any PKCE verifier from SecureStore.
6. Show the sign-in screen. Clear the marker once both local session removal and native capture cleanup are confirmed.

If the app dies part-way, the next start sees the marker and finishes the sign-out instead of restoring the session.

**Offline:** steps 1–3, 5 and 6 still happen and the result says `revokedOnServer: false` (only step 4 fails).

- The session is gone from this device: nothing on the device can use it any more.
- **On the server, that refresh token may remain valid until it is revoked or otherwise invalidated.** Supabase refresh tokens do not expire on a timer by default. The session ends only when:
  - it is revoked: a sign-out that reaches the server, "sign out everywhere", account deletion, or an admin action
  - or the project's session policies invalidate it: time-boxed sessions, an inactivity timeout, or refresh-token reuse detection.
- The app does not retry the revocation later because it deleted the on-device token. A hosted inactivity timeout is tracked as a follow-up outside Issue #8.

If SecureStore cannot delete the session, sign-out reports `storageError` (the user is still shown as signed out).
If native capture cannot confirm the clear, sign-out still removes the local session and reports `captureCleanupPending`. MoneyMate retries on launch, foregrounding, or before another sign-in. A failed Android disk write stops capture in the running process, but a restart can still see the previously persisted grant until cleanup succeeds or the lease expires.

## Account deletion (#15)

**Account → Delete account** opens an explicit confirmation in the same screen. It explains that:
- personal data is deleted
- shared expenses, splits and settlements stay, shown as "Deleted user"
- owned shared spaces pass to another active member, or are archived if nobody is left
- deletion can't be undone.

Cancel closes it. The request (`src/services/accountDeletion.ts`):
- calls the `account-delete` Edge Function with exactly `{ "confirm": "DELETE" }`, the account's own JWT pinned in the header, and a 20 s timeout
- never sends a user id and never calls `edge_account_delete` (a test enforces both)
- runs once even if the button is tapped repeatedly.

| Server answer | App |
|---|---|
| 200 `{ "deleted": true }` | sign out (existing flow: capture stopped first, session removed, Credential Manager cleared, widgets unbound), purge this device's data for the account, then "Your account was deleted" on the sign-in screen |
| 401 confirmed by Auth (`getUser` with the same token answers user/session not found), or a session the server refuses to refresh | same sign-out and purge; the notice says the session is no longer valid. Deletion is **never** claimed without the 200 |
| 503 | stay signed in; "Try again" (safe: the server steps are idempotent) |
| no answer, timeout, other status, unexpected body | stay signed in; "Try again". If the server had in fact deleted the account, the retry gets 401 and ends as above |
| 400 | stay signed in; the request was refused |
| 401 while Auth still knows the user (gateway rejected the JWT, e.g. clock skew), or the confirmation fails on the network or with a 5xx | stay signed in; "Try again". Never treated as deleted |
| session can't be read or refreshed in time (offline, slow refresh) | nothing is sent; stay signed in; "Try again" |

**Before anything is sent.** Two records must be read and saved first, or nothing is sent ("couldn't save what it needs", retry):
- the cleanup record (`account.deletion.v1`): one entry per user id whose local data this device still has to purge. Accounts are tracked and completed independently, so deleting a second account never replaces the first account's unfinished cleanup.
- the server-pending record (`account.deletion.pending.v1.<userId>`), meaning the server may have deleted part of the account.

Both live in protected SecureStore: an unreadable value throws instead of being wiped. It is never treated as absent. A failed read offers a retry ("Your profile couldn't be loaded" → Retry re-checks), and the record stays intact.

Then capture must be confirmed stopped. On Android, the account's capture consent is revoked with `setAccountConsent(id, false)`. If that returns `false` or fails, the records are restored and nothing is sent ("notification capture couldn't be stopped", retry). Where capture cannot run (not Android, no native module) there is nothing to stop.

**Capture during deletion.** Once consent is revoked, no notification is captured while the request is in flight, after a 503, or after a lease renewal. After the 200, sign-out unbinds capture and `forgetOwner` removes the queue and consent. Signing in again with the same Google account creates a new user id, which must consent again.

**Partially deleted account (503 after the data was removed).** The session is kept so deletion can be retried, but the server already refuses every financial call for the de-identified profile (`MM001`, zero rows under RLS; checked against a disposable local database). The app shows "Finish deleting your account" (Try again / Sign out) instead of the profile error, including after a restart. This is driven by the server-pending record, which is keyed by user id and kept separate from local cleanup. Signing out and letting cleanup finish does not remove it, so signing in again as the same user still offers the retry. It is cleared only when the server confirms the account is gone: a 200, or a 401 where Auth reports `user_not_found`. A 401 for a revoked or expired session (`session_not_found`) signs out but keeps the record, because the account's status is unknown. A new account created with the same Google email has a new user id and never inherits it.

**What the purge removes** (`src/services/accountDataPurge.ts`):
- the Inbox queue, plus the native queue and capture consent, via `forgetOwner`, which the native side refuses while the account is still bound
- Inbox submission records
- pending financial requests
- the onboarding draft
- the push-device record
- widget selections and Inbox widget choices.

Order matters so that a failed or interrupted cleanup can always retry:
- Inbox submission records are removed before the queue that lists their ids. The queue is kept until every record is gone.
- Pending financial requests are found through `financial.index.v1.<userId>`, which the request writer updates before storing each request. Requests saved by earlier versions (no index) are indexed when the space list loads, or when a space's pending requests are read, while the membership is still active. A request in a space the user left before running this version cannot be found: RLS no longer lists that space. Backend support is needed to list a caller's former space ids. They are not found only through the server's membership list, which no longer includes spaces whose membership ended (and is empty if the query fails). The index is removed last.

The session itself was already removed by sign-out. A marker (`{accountId, spaceIds}`) records any attempt that wasn't fully cleaned up, including a purge interrupted by the app being killed. Once the app is no longer signed in as that account (and never while the session is still restoring), the purge runs or is completed. Everything is keyed by the old user id, so it can never touch a new account created later with the same Google email. Server push tokens and all server data are removed by the Edge Function itself.

**Contract note:** §7 says the app calls `GoogleSignin.revokeAccess()`. With Credential Manager there is no revoke call; the app clears the credential state on sign-out. Deleting the Auth user also removes the linked Google identity on the server. The user can remove MoneyMate from their Google account permissions themselves.

## Expense Inbox isolation

Payment notifications are captured natively, so isolation is enforced natively (`OwnedInboxStore.kt`) and in JS (`src/services/inbox.ts`).

- **Capture only for a bound account with a valid lease.** The native capture grant (account id + lease deadline) is saved in private SharedPreferences.
  - Signing out clears it before the next account can appear.
  - While no account is bound, or its lease has run out, captured notifications are dropped. Nothing captured without a confirmed account can be given to anyone.
- **One queue per account.** Native queues live in `files/inbox_owned/<account-id>/`, and JS queues under `expense.inbox.v3.<account-id>`.
  - A drain is honoured only for the current capture owner.
  - The owner check and the append share one lock: once capture is stopped, no capture already in progress can still write into the previous account's queue.
- **A's data stays with A.** A's pending notifications stay in A's queue when A signs out. B can neither see nor drain them, and A gets them back on the next sign-in.
- **Session restore.** The grant is saved, so capture continues for the restored account while the app starts (within its lease). If the stored session turns out to be expired or revoked, capture is stopped as soon as that is known.

### Capture lease (app closed)

The notification listener runs even when the app is closed, and cannot check a session by itself. Capture is therefore authorised by a **lease**:

- **What renews it.** A successful sign-in, token refresh, or server validation for the same account authorises capture for 7 more days (`CAPTURE_LEASE_MS`, renewed at most hourly).
- **Cached restores.** Restoring an unexpired token or binding the account preserves the existing deadline. A failed server check leaves the deadline in place.
- **Cap.** Native code caps any lease at 30 days (`MAX_LEASE_MS`), whatever JavaScript asks for.
- **When capture stops.** If the app is not opened, or cannot confirm the session, for 7 days, capture stops by itself. Events captured before that stay in the account's queue and are drained normally.
- **Remaining limitation.** If a session is revoked or expires on the server while the app stays closed, capture can continue until the lease runs out, at most 7 days after the last confirmation. The app checks the session on startup and when it returns to the foreground after the validation interval. Once the server rejects the session, the app clears the grant or keeps cleanup pending until the native write succeeds.
- **Old binaries.** A binary without per-account queues syncs nothing, because its device-wide queue has no owner.

### Quarantine of pre-account data

This data has no known account. It is never read, moved, shown or deleted automatically:

| Where | What |
|---|---|
| native `files/inbox_events*` | device-wide queue of earlier binaries |
| AsyncStorage `expense.inbox.v1` | device-wide JS queue |
| AsyncStorage `expense.inbox.v2.<device-id>` | queues of device-id profiles |

Only `expense.inbox.v1` can be imported:

- only with `importLegacyInbox({ userConfirmed: true })`, after the user confirms in a prompt
- calls without that confirmation are rejected.

There is no import path for the other two.

### Native fixes and the debug-only test mode

- **Pre-existing bug, fixed:** `InboxCapturePolicy` used the regex flag `(?U)`. Android's ICU regex engine rejects that flag, so the class failed to load on devices and every notification was silently dropped from commit `1c46955` onwards. The JVM tests passed because the desktop JVM accepts the flag. It is now an explicit character class equal to JavaScript's `\s`, and a test rejects Android-unsupported regex flags in the module's code.
- **Synthetic test mode (debug builds only):** while `files/inbox_synthetic_only` exists, the listener accepts only notifications posted from adb (`com.android.shell`) and ignores every real app. Three conditions must all hold, so it cannot turn on in a release build:
  - the library's compile-time `BuildConfig.DEBUG`, which is a constant `false` in release variants, so the branch is dead code there
  - the installed app being debuggable (`FLAG_DEBUGGABLE`)
  - the marker file, which only `adb shell run-as` can create, and only for debuggable apps.

  A test fails if the gate or `buildConfig true` is removed. To use it:
  1. create the marker first: `adb shell run-as <package> touch files/inbox_synthetic_only`
  2. then grant notification access: `adb shell cmd notification allow_listener <package>/expo.modules.expenseinbox.InboxListenerService`
  3. post a payment: `adb shell "cmd notification post -S bigtext -t 'Payment' tag 'You paid Rs 120.00 to TEST SHOP'"`
  4. afterwards, revoke access with `disallow_listener` and delete the marker.

## Sign-in screen and temporary theme

- **One screen.** `SignInScreen` has a short introduction and a "Continue with Google" button, plus a spinner while busy and messages for the outcomes above. There are no text inputs, so no keyboard handling is needed.
- **The button** (`src/components/GoogleSignInButton.tsx`) follows Google's Sign in with Google branding guidelines for the dark theme: fill `#131314`, 1px `#8E918F` border, `#E3E3E3` Roboto Medium 14/20, 40dp high, 12dp padding, 10dp gap, pill shape, and Google's standard four-colour "G". These are Google's values, deliberately kept out of the app theme; a test checks them.
- **Temporary palette.** Matte midnight blue in `src/theme/authTheme.ts`: background `#101827`, surface `#23334D`, text `#EDF1FA`, accent `#8EA8FF`. The sign-in, account and loading screens and the navigation theme read only these tokens; a test fails if a hard-coded colour appears in those screens. The full UI redesign can replace the file.
- **No logo assets** were created or changed.

## Device-id identity (removed)

- **Gone:** the device id, the locally stored profile, the auto-created "Partner" user and the push-token sync.
- **Legacy cleanup at launch:** `clearLegacyDeviceIdentity` removes the old SecureStore profile and device-id keys.
- **Old screens not loaded:** the v1 financial screens, `db.ts` and `notification.ts` are not imported by the app, so they are not in the bundle. A test walks the import graph to prove it. They are kept for porting to schema v2 (#12).
- **Push registration** stays off. It moves to `register_push_token` (#3), with the device token deleted before sign-out (#12).
- **Widget:** paused. It shows a neutral tile, has no user picker and runs no queries.

## Native changes (need a new build)

A new development build is needed for:

- `modules/google-credential` (Credential Manager; replaces `@react-native-google-signin/google-signin`, which is removed)
- `plugins/withMoneyMateDebugSigning.js` (applied at prebuild)

and the `modules/expense-inbox` changes:

- per-account queues and the capture lease
- new functions `setCaptureOwner`, `renewCaptureLease`, `getCaptureOwner`, `beginOwnedDrain` and `ackOwnedDrain`
- the old `beginDrain`, `ackDrain` and `drainEvents` are removed
- the regex fix in `InboxCapturePolicy`
- the debug-only synthetic test mode, and `buildConfig true` in the module's `build.gradle`.

The runtime version uses the native fingerprint, so OTA updates will not reach older binaries.

## Tests

| Suite | Covers |
|---|---|
| `npm run test:auth` | storage adapter, Credential Manager service and auth service (real supabase-js against a scripted GoTrue with the `id_token` grant and nonce check): cancellation, repeated taps, unsupported devices, nonce handling and replay, invalid tokens, network, restore, sign-out races |
| `npm run test:signing` | the debug-signing plugin: dedicated key, no shared-key fallback, EAS untouched, idempotent |
| `npm run test:authui` | sign-in screen logic and messages, navigation gate, no URL auth, Google-only, theme tokens, widget lockdown, legacy code unreachable |
| `npm run test:isolation` | session lifecycle and account isolation end to end (Google sign-in), account switching, races, capture lease, no ID or session tokens in logs or AsyncStorage |
| `npm run test:inbox` | inbox reliability with per-account native queues |
| `npm run test:native` | `OwnedInboxStore` and queue, plus the nonce factory, on the JVM |
