# Issue #9 onboarding validation

The onboarding flow uses `get_my_profile()` to route completed accounts to the authenticated placeholder. New accounts can resume a SecureStore draft scoped to their account. The hosted `complete_onboarding` RPC saves setup atomically and preserves the trigger-created personal space. The app clears the draft after the profile confirms completion.

## Completed automated checks

| Check | Result |
|---|---|
| JavaScript regression suite | 389 passed, including 29 onboarding tests |
| Native JVM checks | 134 passed, including notification consent, lease enforcement, sign-out cleanup, and queue isolation |
| Disposable local Supabase database | 408 pgTAP assertions passed. Concurrency tests passed for lost onboarding replies and competing submissions. |
| Build checks | TypeScript, Expo Doctor (21 checks), Android bundle export, and a locally signed Android debug APK passed. |
| Legacy import graph | The app entry point reaches onboarding and the authenticated placeholder. Legacy group screens, data loaders, and push-registration code remain unreachable. |

The onboarding suite covers all four household paths, Unicode validation, the default avatar, duplicate taps, concurrent submissions, lost replies, draft restoration, stale responses after account changes, profile lookup errors, all three onboarding RPC error codes, and notification consent. It also verifies that an Android notification grant left enabled by one account cannot enable capture for another account.

Regression fixtures cover a failed or rejected native revocation, a listener restart before JavaScript runs, and a stale settings draft after successful opt-out. Setup stays on the disclosure until revocation succeeds. Restoring an unfinished settings step requires a fresh Allow tap to enable capture.

## Completed Pixel checks

The Pixel passed the package collision check before the locally built APK was installed. Tests used distinct approved accounts for Just me and Partner. Hosted results were checked through each test account's authorized session. The consent failure fixes were verified in the automated fixtures after this device run.

| Check | Observed result |
|---|---|
| Just me | Kept the same personal space and active owner membership, created zero shared spaces, saved the default avatar, and recorded completion. |
| Partner | Kept the same personal space and created one `couple` space with the caller as its sole active member and owner. The selected avatar, display name, and completion timestamp matched the submitted setup. Replaying the same payload returned the same space IDs and timestamp without adding spaces or changing the profile. |
| Restore and bypass | Terminating the app mid-setup preserved the Just me draft and restored its step. Completed accounts bypassed onboarding after restart and on subsequent sign-in. |
| Notification access | Tested Not now, returning from Android settings without a grant, explicit consent, OS revocation, and signed-out capture using synthetic alerts. The alert was captured only after consent. No alert was captured after revocation or while signed out. When the Android grant had just been changed during testing, a second tap on Allow confirmed it. Notification access was restored to disabled and the synthetic-only marker removed. |
| App logs | The inspected app log lines contained no detected JWTs, token or nonce values, email addresses, crashes, or React errors. |

## Deferred physical-device checks

The following checks have automated coverage. Run them on physical Android hardware as part of [Issue #13](https://github.com/bhumikabiyani/MoneyMate/issues/13) before MVP release.

- [ ] Family. Verify the original personal space remains and exactly one `family` space is created with the caller as its sole active member and owner. Check profile fields, server completion time, and identical retry.
- [ ] Roommates. Verify the original personal space remains and exactly one `roommates` space is created with the caller as its sole active member and owner. Check profile fields, server completion time, and identical retry.
- [ ] Offline retry. Submit without connectivity, reconnect, and retry the preserved draft. Verify server-confirmed completion and no duplicate spaces.
- [ ] Draft isolation on account switch. Leave an unfinished draft, switch to another account, and return. Verify the second account cannot see the first draft and the first account resumes it.

Use separate approved accounts with unfinished onboarding for Family and Roommates.

## Rollout and dependencies

The deployed onboarding backend is [PR #28](https://github.com/bhumikabiyani/MoneyMate/pull/28). The notification consent gate changes native Android code and requires a new Android build. Onboarding can continue when notification access is skipped. Invitation UI remains in Issue #11, and the authenticated dashboard remains behind Issue #12.
