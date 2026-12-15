# MoneyMate beta validation

Baseline: `main-revamp` at `83dd101`. Validation began 14 December 2026.

Current decision: **single-device validation resumed**. The merged Issue #33 fix passed the quick regression on the Pixel 11. Remaining physical-device and release checks are open.

## Execution order

1. Check the fetched baseline, local configuration, hosted route reachability and APK provenance.
2. Run the app and native regressions, isolated database and Edge suites, all five authenticated integrations, and Android exports.
3. Review this report before starting the physical pass. Use the checked APK and approved accounts for launch, session, onboarding, financial and privacy checks. Use two approved phones for invitations, revocation, push and widget isolation. Group Android permission prompts and account selection into the same session.
4. Use disposable Supabase with synthetic accounts for security and destructive scenarios. Keep live identifiers, payment content and credentials out of evidence. Confirm hosted deployment and backups with the backend owner.
5. Obtain explicit approval before any EAS build or OTA. Record defect triage, evidence and both developers’ sign-off in Issue #13 before closure.

P0 covers security, privacy, data loss, incorrect financial records and crashes blocking core flows. P1 covers important functional failures. P2 covers non-blocking usability and reliability. P3 covers cosmetic or future improvements.

## Open release dependencies

- **P1 — Account deletion.** The endpoint responds, but the current app has no Delete Account entry point. End-to-end deletion is blocked. [Issue #15](https://github.com/bhumikabiyani/MoneyMate/issues/15)
- **P2 — Android permission reference.** The checked APK registers the widget. The reference still says it is unregistered. [Android permissions](ANDROID_PERMISSIONS.md)
- Hosted migration and RPC versions, deployed Edge versions, receipt scheduling and the Android OAuth fingerprint in Google Cloud need confirmation from an authorized project operator.
- The backup runbook records a disposable restore, and a scheduled run succeeded. Restoring a hosted backup and documenting recovery objectives remain open. [Issue #7](https://github.com/bhumikabiyani/MoneyMate/issues/7)
- The second phone and fresh approved Google accounts are dependencies for the physical pass. EAS and OTA require separate approval.

## Issue #13 acceptance criteria

The original 25 criteria below retain their wording and order. Each remains open until all parts have the required evidence. [Issue #13](https://github.com/bhumikabiyani/MoneyMate/issues/13)

- [ ] Checklist above completed with evidence in the issue (no screenshots of personal data).
- [ ] No open P0 defects; P1s triaged.
- [ ] Both developers sign off.
- [ ] **Issue #9 device validation · Family.** On physical Android hardware, use a fresh approved account. Verify its original personal space is preserved, exactly one `family` space and one active owner membership are created, profile fields and the server completion time are correct, and identical retry leaves the result unchanged.
- [ ] **Issue #9 device validation · Roommates.** Repeat with a different fresh approved account and verify exactly one `roommates` space, the original personal space, sole active owner membership, profile and completion time, and retry safety.
- [ ] **Issue #9 device validation · Offline retry.** Submit onboarding without connectivity, reconnect, retry the saved draft, and verify server-confirmed completion without duplicate spaces.
- [ ] **Issue #9 device validation · Draft isolation on account switch.** Save an unfinished draft, sign out and switch accounts, then return to the first account. Verify the draft is visible only to its original account and resumes at the saved step.
- [ ] **Issue #10 device validation · Release gating.** On the Android release candidate, confirm Preview spaces and synthetic records are unavailable. On the development build, verify the post-onboarding fixture preview opens for a signed-in account.
- [ ] **Issue #10 device validation · Rapid switching and account isolation.** Switch quickly among Personal, multiple shared spaces, Archived and All my spaces while changing Analytics dates and opening History. Switch Google accounts during a load and while preparing a CSV. Verify no previous-space or previous-account figures, rows, filters or exports carry over.
- [ ] **Issue #10 device validation · Role, archive and leave rules.** After Issue #12, use approved owner, admin and member accounts to verify create, rename, change kind, archive, restore and leave. Confirm a personal space cannot be archived or left, owners with other active members cannot leave, and sole-owner leave warns of permanent loss of access. Confirm archived history remains readable, archived financial writes are rejected, and settlement editing is unavailable.
- [ ] **Issue #10 device validation · Membership revocation.** After Issue #12, revoke access from a second approved account while the space is open. Verify revalidation removes the space from the switcher, details, totals and CSV. A failed refresh must not restore known revoked data.
- [ ] **Issue #10 device validation · CSV export.** Check the Android share sheet and exported content for a filtered space and for All my spaces. Verify escaped text, settlement rows, account-only savings scope, and exclusion of activity after space access is lost.
- [ ] **Issue #11 device validation · Share and accept on two phones.** After Issue #12, use separate approved accounts. Create an invitation on Android phone one and send its link and code with the native share sheet. On phone two, cold-start from the link while signed out, sign in, finish onboarding if needed, verify the space, inviter and role, then explicitly accept. Check that membership appears only after confirmation and the space appears on refresh.
- [ ] **Issue #11 device validation · Warm links, manual codes and single use.** Open a fresh link while already signed in and enter a different invitation code by hand. Verify that link and code for the same invitation cannot both be redeemed. Verify owner invitations for admins and members, and admin invitations for members only.
- [ ] **Issue #11 device validation · Invitation failures and retry.** Check expired, invalid, revoked, used, archived-space and already-member responses. Revoke a pending invitation on phone one before opening it on phone two. Interrupt creation and acceptance responses. Verify the refreshed pending list, safe retry, and absence of duplicate memberships.
- [ ] **Issue #11 device validation · Membership and ownership.** Verify owner-only role changes and transfer, admin removal of ordinary members only, member leave, permanent-loss messaging for a sole owner, former-member history and deleted-user labels. Check the active owner before and after transfer and revoke access from the other phone while the members screen is open.
- [ ] **Issue #11 device validation · Account isolation and token privacy.** Switch accounts during preview or in-flight acceptance and while returning from the share sheet. Verify that old invitation state and results are unavailable to the new account. Restart during onboarding and reopen the original link. Check out-of-app evidence, Logcat and analytics for raw links and codes without recording any live credentials.
- [ ] **Issue #11 device validation · Release gating.** Confirm a release with Issue #11 alone leaves the fixture preview and invite intake disabled. After Issue #12, confirm the MVP release exposes only the authenticated production flow after onboarding.
- [ ] **Native rebuild and installation.** Build a fresh Android binary for Issue #12 with the approved package ID and signing configuration. The widget receiver and launcher configuration activity require a native rebuild. Check package and signing compatibility before installing on either test phone. Confirm notification permissions and that Android backup remains disabled.
- [ ] **Hosted configuration and authorization.** Use approved test accounts and the authorized beta Supabase project. Verify the deployed API contract, Edge Functions, Expo credentials and receipt scheduler. Check cross-space reads and writes, owner/admin rules, private budgets and savings, and session restoration across device restart. Keep credentials and account details out of test evidence.
- [ ] **Financial writes and recovery.** Verify manual expense create, edit and delete, splits, settlement create and delete, and affected dashboard, History, Analytics and Budgets totals. Lose a response during a write, restart the app and retry. Verify one expense or settlement and one split set, including after account switching. Check archive and revocation boundaries.
- [ ] **Inbox capture and confirmation.** On Android, test allow, skip and revoke separately from push permission. Confirm account isolation with an Android grant already enabled on the phone. Capture and review a synthetic payment, confirm it in an authorized space, interrupt the response, and retry after restart. Verify the original destination is retained and a deleted expense is never recreated.
- [ ] **Real push on two phones.** Check token registration and rotation, online and offline sign-out, and token ownership transfer between approved accounts. Confirm manual expenses, Inbox expenses and settlements trigger a single generic notification. Check failure recovery, receipt processing, foreground/background/cold-start taps, and denial after membership is revoked. Verify expense edits and deletes send no push.
- [ ] **Launcher widget and shortcuts.** Place and configure the Android widget using an accessible space. Verify a balance refresh, the add-expense shortcut, and neutral rendering when access cannot be verified. Sign out, switch accounts, and revoke membership from the other phone. Verify the previous balance and space name clear on revalidation and the shortcut cannot reopen the old space.
- [ ] **Final release privacy and navigation.** Confirm the release has no fixture data or preview controls. Exercise all live tabs, invite links, account controls, History CSV sharing and Saved Instead. Review Logcat and share evidence for sensitive data without recording invitation codes, push tokens, notification contents, or personal financial records.

## Physical pass on the Pixel 11

The fresh APK passed its checksum and signing guard and was installed in place. ADB confirmed launch, foreground return and process restart. During that launch window, 496 app-process Logcat lines produced no fatal or unhandled JS exception and no checked JWT, bearer, push token, invitation credential, private key or email pattern. The broader log checks for real invitations and payment capture remain open.

### PIX-01. Negative expense amount becomes a positive amount

**Severity: P0 (data integrity).** On the fresh APK, a signed-in approved test account can reach an enabled Save Expense control after the form silently changes the sign of the entered amount.

1. Open Dashboard, select the personal space, and tap **Add Expense**.
2. Enter a synthetic title and enter `-24.99` in Amount.
3. Inspect the field, dismiss the keyboard, and scroll to **Save Expense**.

Expected: the form rejects the negative amount and prevents submission. Actual: the field showed `24.99` with no amount validation message, and Save Expense was enabled. The tester closed the form without tapping Save. No financial record was created. [Amount input](../src/components/AmountInput.tsx)

Testing stopped at this defect. The remaining single-device tests retain their prior statuses. A second phone was not requested. [Issue #33](https://github.com/bhumikabiyani/MoneyMate/issues/33)

**Fix under review.** The shared amount field stripped the minus sign before validation. The fix preserves input, shows an inline error and disables invalid submissions. The financial writer checks the positive amount, range and decimal precision again, including during retries. Custom split shares permit zero and must sum to the expense amount in paise. The backend rules were preserved.

**Automated retest.** The full 632-check JavaScript suite and TypeScript passed. The new regressions exercised the actual personal, shared, edit, settlement, Inbox, budget, savings and custom split forms and checked that invalid cases issued zero financial mutation requests. The three authenticated finance, Inbox and push suites and 84 financial pgTAP assertions passed against disposable Supabase. The following device retest is tracked separately.

**Pixel retest with the signed fix APK.** The in-place install passed the signing guard. Add Expense preserved and rejected `-24.99`, `-100`, `0.00`, and `24.999`. The same form accepted `0.01` and `24.99`. Configure Budget and Saved Instead also blocked `-24.99` and re-enabled their save buttons for valid decimals. The tester closed the forms without saving, and the synthetic title was absent from the personal ledger and savings log. The short retest Logcat scan found zero matching crash or credential patterns in 170 app-process lines. Shared expenses, edit, custom splits, settlements and Inbox were verified in automation for this fix.

## Resumed on the merged build

15 December 2026. Fast-forwarded `chore/beta-validation` to `c803f50` after PR #34 merged. The rebuilt release APK matched the previously tested fix APK byte for byte. The dedicated signer matched the installed MoneyMate test app before the in-place update. JavaScript (632 checks) and TypeScript passed.

The approved session reopened the authenticated Dashboard after a force-stop. On the merged APK, Expense entry preserved and blocked `-24.99`, `0.00`, and `24.999`; `0.01` enabled Save. The form was closed without submitting. A 91-line app-process Logcat sample contained no checked crash or credential patterns.

**Personal financial fixture.** Created a ₹12.34 expense and verified the exact Dashboard delta. History showed its synthetic note, and a filtered personal CSV opened the Android share sheet without sending data. Edited the fixture to ₹18.76 with a new title. The original row disappeared and the Dashboard's delta versus the original baseline became exactly ₹18.76. Save-to-visible samples were 5.26 seconds for creation and 5.50 seconds for editing, including ADB sampling overhead.

**Shared spaces.** Created two separate synthetic fixtures, renamed the Friends fixture and changed its kind to Family. Confirmed the sole-owner permanent-loss warning and cancelled it. Created a synthetic ₹4.21 shared expense. After archiving, the activity remained visible and add, edit and delete controls were absent. Restoring the fixture brought back Add Expense. The 248-line Logcat window had zero checked crash or credential matches.

**PIX-02 · P2 · History has no date-range filter.** Open History → Filter on the merged Pixel build. The sheet shows category, payer and amount controls. It offers no date selector, and the screen implements no date-range controls. The rest of History remained usable.

**Offline restart and Inbox disclosure.** Opened the Inbox disclosure with Android notification access disabled. The disclosure described payment notification previews, on-device handling, explicit sync and the controls to turn capture off. After a controlled network disconnect and force-stop, the app showed Retry before exposing financial data. Restored the Pixel's connection and the same authenticated Dashboard reopened. Android reported 357 ms for the cold activity start during this sample.

**PIX-03 · P1 · Budget deletion is unavailable in the app.** Open Budgets after creating a category budget. The list shows the saved amount and offers the add/update form. The budget row has no delete action.

**PIX-04 · P1 · Saved Instead entries cannot be edited or deleted in the app.** Open Saved Instead, create a synthetic entry, and inspect that row in Savings History. Its amount and date are shown. No edit or delete action is available. The synthetic entry increased the total by exactly ₹7.43.

**Budget, Analytics and performance sample.** The synthetic category budget was created with a ₹45.67 limit and then updated to ₹50.25. The category row displayed ₹50.25 afterward. Analytics loaded both monthly presets and accepted its custom date-range form. A single post-navigation app-process PSS sample was 198,309 KiB.

**Launcher widget.** Android listed the native provider. Placed the widget in an open area via the Pixel launcher and selected the synthetic Family fixture in MoneyMate’s configuration activity. The placed widget rendered the synthetic space name and “All settled,” consistent with the sole-owner fixture.

**Widget shortcut and online sign-out.** Tapped the widget’s Add Expense action, opened the authorized Family fixture, and closed the form without saving. Confirmed online sign-out. On Home, the widget switched to “Open the app to see your spending”; the synthetic Family name, status and expense shortcut were no longer visible.

**Onboarding evidence carried forward.** Issue #9 validated Just me and Partner physically on the Pixel using distinct approved accounts. The run checked the preserved personal space, new shared-space type and ownership where applicable, and the completed profile. Those accounts were already completed and were kept intact. [Prior Pixel evidence](ONBOARDING_VALIDATION.md#completed-pixel-checks)

**Samsung handoff.** The user connected a Samsung Galaxy S23 Ultra in place of the Pixel for the fresh-account onboarding checks. The Samsung’s existing MoneyMate test app matched the dedicated signer, and the c803f50 APK updated it in place. It opened to Set up your profile. Account authorization is required before saving any onboarding data on this phone.

## Test results

PASS requires evidence in the stated environment. BLOCKED identifies a missing dependency. NOT RUN means the scenario has no result in the current pass. Automated coverage does not close a physical-device criterion.

### 1. Environment and build validation

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 01.01 | Verify latest main-revamp and clean working tree. | Fetched main-revamp at 83dd101. Starting tree was clean. | PASS | Local checkout | Git fetch, rev-parse and status |
| 01.02 | Verify Supabase project configuration. | Approved beta project and publishable key matched the bundled configuration. Google Auth enabled. | PASS | Local build and hosted beta | Read-only Auth settings and build inspection |
| 01.03 | Verify deployed database migrations, RPCs and Edge Functions. | Six Edge routes responded to read-only checks. The hosted migration ledger, RPC versions, deployed function versions and receipt scheduler still need admin verification. | BLOCKED | Hosted beta | Routes returned HTTP 405; absent control route returned 404 |
| 01.04 | Verify Firebase and Google OAuth configuration. | Firebase Android app and Google Web OAuth matched. Android SHA-1 is absent from the local Firebase file. Sign-in on the prior APK worked. | BLOCKED | Local build, Pixel 11 and hosted beta | Build config and prior Google sign-in; Google Cloud registration pending |
| 01.05 | Verify Expo project, environment and update configuration. | Expo owner, slug, project, runtime configuration and package matched the approved configuration. | PASS | Local build | Expo app config and merged manifest |
| 01.06 | Verify package ID, signing certificate and OAuth fingerprints. | Package ID and APK signing verified. Current Google Cloud Android OAuth fingerprint still needs confirmation. | BLOCKED | Local APK and Google Cloud | apksigner plus Firebase config comparison |
| 01.07 | Verify native module registration. | Credential Manager and Expense Inbox classes, notification listener and widget components are packaged. | PASS | Fresh local release APK | APK dex, manifest and widget provider |
| 01.08 | Verify Android permissions. | Verified protected notification listener and push declaration. Storage and overlay permissions are absent. | PASS | Fresh local release APK | aapt2 merged manifest and badging |
| 01.09 | Verify Android backup and device-transfer restrictions. | Backup disabled; packaged cloud backup and device-transfer rules exclude app storage. | PASS | Fresh local release APK | aapt2 manifest and compiled backup rule resources |
| 01.10 | Build a fresh locally signed Android APK. | Fresh standalone release build succeeded. Dedicated signer SHA-1 and SHA-256 matched; 16 KiB zip alignment passed. | PASS | Fresh local release APK | android/issue13-artifacts/MoneyMate-beta-validation-83dd101.apk |
| 01.11 | Verify installation safety before installing. | The APK hash matched and the signing guard confirmed the installed package used the same dedicated signer before the update. | PASS | Pixel 11, fresh beta APK | ADB check-only and guarded install |
| 01.12 | Never overwrite, uninstall or clear the private finance-management application. | The guard updated the existing compatible test build in place. No uninstall or data clear was performed. | PASS | Pixel 11, fresh beta APK | ADB guarded install succeeded |
| 01.13 | Verify cold launch, warm launch and process restart. | Cold launch, warm return and launch after force-stop reached the authenticated Dashboard. The process remained running for warm return and changed after restart. | PASS | Pixel 11, fresh beta APK | ADB am start -W, process IDs and redacted UI markers |
| 01.14 | Verify production build contains no fixtures, preview controls or mock data. | Checked fixture, preview and legacy markers were absent in both production artifacts. Live navigation verification remains in the physical pass. | PASS | Release export and fresh local APK | Hermes bundle scan |

### 2. Authentication and session management

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 02.01 | First-time Google sign-in. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.02 | Existing-user Google sign-in. | An approved existing-user account reached the authenticated Dashboard. | PASS | Pixel 11, previous Issue #13 APK | Google sign-in and redacted screen markers |
| 02.03 | Google account selection. | Google account picker appeared and the approved account signed in. | PASS | Pixel 11, previous Issue #13 APK | Google picker and redacted Dashboard markers |
| 02.04 | Cancelled authentication. | Closed the native Google account picker and returned to the signed-out MoneyMate screen. | PASS | Pixel 11, c803f50 APK | Google Credential Manager picker and retryable sign-in screen |
| 02.05 | Failed authentication and retry. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.06 | Session restoration after app restart. | The authenticated Dashboard returned after force-stop and relaunch without a new sign-in prompt. | PASS | Pixel 11, fresh beta APK | ADB force-stop, PID change and redacted UI markers |
| 02.07 | Session restoration after device restart. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.08 | Automatic token refresh. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.09 | Expired and revoked sessions. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.10 | Offline application launch. | While offline, process restart restored the session to the protected Retry gate instead of exposing financial content or asking for fresh sign-in. | PASS | Pixel 11, c803f50 APK | Controlled airplane mode and ADB force-stop |
| 02.11 | Online sign-out. | Confirmed online sign-out and returned to Google sign-in. | PASS | Pixel 11, c803f50 APK | Account screen and confirmation dialog |
| 02.12 | Offline sign-out. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.13 | Switching between Google accounts. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.14 | Rapid sign-out and sign-in. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.15 | Account switching during active requests. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.16 | Secure session storage. | Supabase writes session data through chunked SecureStore. Crash recovery and cleanup passed in the auth suite. | PASS | Source and automated regression | src/services/secureSessionStorage.ts and scripts/auth.test.mjs |
| 02.17 | No credentials or tokens in logs. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 02.18 | No previous-account financial data visible after switching. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 3. Onboarding

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 03.01 | Just me. | Kept the trigger-created personal space and sole owner, created no shared space and confirmed the default avatar and completion. | PASS | Pixel 11, prior Issue #9 build | [Historical physical evidence](ONBOARDING_VALIDATION.md#completed-pixel-checks) |
| 03.02 | Partner. | Kept the original personal space, created one couple space with the caller as its sole owner, and verified retry idempotency. | PASS | Pixel 11, prior Issue #9 build | [Historical physical evidence](ONBOARDING_VALIDATION.md#completed-pixel-checks) |
| 03.03 | Family. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.04 | Roommates. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.05 | Display name validation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.06 | Avatar selection and default avatar. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.07 | Shared space name validation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.08 | Exactly one personal space per account. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.09 | Correct shared space type creation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.10 | Correct owner membership. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.11 | Back navigation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.12 | Draft persistence after process death. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.13 | Offline submission and retry. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.14 | Interrupted server response. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.15 | No duplicate spaces after repeated completion. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.16 | Draft isolation between accounts. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.17 | Completed onboarding is not repeated. | The previously onboarded account went straight to the authenticated Dashboard. | PASS | Pixel 11, previous Issue #13 APK | Redacted Dashboard markers |
| 03.18 | Invitation received before onboarding is handled afterward. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.19 | Notification-access disclosure is displayed correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 03.20 | Allow, skip and deny notification access. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 4. Personal and shared spaces

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 04.01 | Personal space appears automatically. | The signed-in test account’s existing Personal card was visible on Dashboard and opened successfully. | PASS | Pixel 11, fresh beta APK | Redacted Dashboard and Space Details markers |
| 04.02 | Create multiple shared spaces. | Created two owner fixtures with Friends and Roommates kinds on the approved account. | PASS | Pixel 11, c803f50 APK | Dashboard and shared-space cards |
| 04.03 | Switch between personal and shared spaces. | Opened the approved account’s personal space and the distinct shared fixture during the same session. | PASS | Pixel 11, c803f50 APK | Space Details labels |
| 04.04 | All my spaces view. | Dashboard showed the all-spaces aggregate and listed the personal space and shared fixtures. | PASS | Pixel 11, c803f50 APK | Monthly spending and Active spaces |
| 04.05 | Rename shared space. | The synthetic Friends space accepted a new name. | PASS | Pixel 11, c803f50 APK | Edit space and updated UI |
| 04.06 | Change shared space kind. | Changed the renamed shared space from Friends to Family; Family and owner were displayed. | PASS | Pixel 11, c803f50 APK | Shared-space details |
| 04.07 | Archive shared space. | Archived the synthetic Family space using the confirmation dialog. | PASS | Pixel 11, c803f50 APK | Archived read-only marker |
| 04.08 | Restore shared space. | Restored the same fixture and Add Expense returned. | PASS | Pixel 11, c803f50 APK | Restore space and Space Details |
| 04.09 | Archived history remains readable. | The existing synthetic ₹4.21 shared expense remained visible after archive. | PASS | Pixel 11, c803f50 APK | Archived ledger |
| 04.10 | Archived financial writes are rejected. | Archived-space add, edit and delete controls were absent. Physical evidence is the UI; direct denial was covered in local integration. | PASS | Pixel 11, c803f50 APK | Archived release APK, with local API regression |
| 04.11 | Personal space cannot be archived or left. | Archive and Leave controls were absent in the personal space. Device evidence covers the UI; authorization is covered by the local regression. | PASS | Pixel 11, fresh beta APK | Redacted personal Space Details controls |
| 04.12 | Member leaves shared space. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 04.13 | Owner with active members cannot leave without transferring ownership. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 04.14 | Sole-owner leave displays permanent-access-loss warning. | Sole-owner leave displayed permanent loss of access; the test cancelled the action. | PASS | Pixel 11, c803f50 APK | Leave confirmation dialog |
| 04.15 | Rapid space switching. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 04.16 | Membership revoked while viewing a space. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 04.17 | Revoked space disappears from totals, navigation and exports. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 04.18 | Failed refresh cannot restore previously revoked data. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 04.19 | Space creation timeout does not encourage duplicate creation. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 5. Invitations and member management

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 05.01 | Owner creates member invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.02 | Owner creates admin invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.03 | Admin creates member invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.04 | Admin cannot invite another admin. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.05 | Native invitation sharing. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.06 | Accept using invitation link. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.07 | Accept using manually entered code. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.08 | Cold-start invitation link. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.09 | Warm-start invitation link. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.10 | Invitation while signed out. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.11 | Invitation during onboarding. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.12 | Preview before acceptance. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.13 | Explicit acceptance required. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.14 | Expired invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.15 | Invalid invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.16 | Revoked invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.17 | Already-used invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.18 | Already-member response. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.19 | Archived-space invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.20 | Single-use enforcement across link and code. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.21 | Interrupted invitation creation response. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.22 | Interrupted acceptance response. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.23 | Pending invitation list refresh. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.24 | Revoke pending invitation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.25 | Owner changes member role. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.26 | Owner transfers ownership. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.27 | Exactly one active owner remains. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.28 | Admin removes ordinary member. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.29 | Admin cannot remove owner or another admin. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.30 | Ordinary member cannot escalate privileges. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.31 | Former-member history remains available. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.32 | Deleted-user labels render correctly. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.33 | Account switching during invitation preview or acceptance. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 05.34 | No invitation credentials in logs, analytics or persistent storage. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |

### 6. Expense management

#### Creation

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 06.01 | Create personal expense. | The approved test account saved one synthetic ₹12.34 personal expense. The title and amount appeared in the personal ledger. | PASS | Pixel 11, c803f50 APK | Space Details after Save Expense |
| 06.02 | Create shared expense. | Saved a sole-participant synthetic ₹4.21 shared expense and confirmed its ledger row. | PASS | Pixel 11, c803f50 APK | Shared Space Details |
| 06.03 | Select category. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.04 | Select payer. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.05 | Select participants. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.06 | Equal split. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.07 | Custom split. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.08 | Uneven paise rounding. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.09 | Correct remainder assignment. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.10 | Single-participant expense. | The personal expense used the account as the sole participant and contributed its full ₹12.34 to Dashboard spending. | PASS | Pixel 11, c803f50 APK | Personal ledger and exact Dashboard spending delta |
| 06.11 | Expense involving multiple members. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.12 | Expense notes. | A synthetic note was visible next to the matching personal expense in History. | PASS | Pixel 11, c803f50 APK | Redacted History result and note markers |
| 06.13 | Historical expense date. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.14 | Invalid amount rejection. | Add Expense preserved excessive precision and showed validation with Save disabled. | PASS | Pixel 11, signed Issue #33 APK | PIX-01 fix retest on Pixel 11 |
| 06.15 | Zero and negative amount rejection. | Add Expense retained both negative values and rejected zero. Save stayed disabled; valid decimals re-enabled it. | PASS | Pixel 11, signed Issue #33 APK | PIX-01 fix retest on Pixel 11 |
| 06.16 | Excessive decimal precision rejection. | The amount remained 24.999 and Save Expense was disabled with a precision error. | PASS | Pixel 11, c803f50 APK | Merged-build quick regression |
| 06.17 | Invalid participant rejection. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.18 | Split total mismatch rejection. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.19 | Category belonging to another space is rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |

#### Editing and deletion

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 06.20 | Edit expense title, amount, category, payer and date. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.21 | Edit participants and splits. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.22 | Verify atomic replacement of splits. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.23 | Verify rollback after failed edit. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.24 | Delete expense. | Confirmed deletion for the known synthetic personal expense. Its row then disappeared from the personal ledger. | PASS | Pixel 11, c803f50 APK | Synthetic row scoped Delete confirmation |
| 06.25 | Associated splits are removed. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.26 | Unauthorized editing and deletion are blocked. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.27 | Archived-space editing and deletion are blocked. | The archived synthetic expense remained visible with no edit or delete controls. | PASS | Pixel 11, c803f50 APK | Archived Space Details verified on Pixel |
| 06.28 | Former-member historical expenses display correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |

#### Reliability

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 06.29 | Double-tap save. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.30 | Concurrent submissions. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.31 | Offline submission. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.32 | Lost server response. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.33 | Retry after timeout. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.34 | Restart during submission. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.35 | Account switching during submission. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.36 | Membership revoked during submission. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.37 | Uncertain edit reconciliation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.38 | MM016 handling. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.39 | Exactly one expense and one split set after repeated retries. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 06.40 | Dashboard, History, Analytics and Budgets update correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 7. Settlement management

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 07.01 | Correct outstanding balances. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.02 | Create settlement. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.03 | Partial settlement. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.04 | Full settlement. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.05 | Multiple settlements. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.06 | Correct payer and recipient. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.07 | Same payer and recipient rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.08 | Invalid amount rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.09 | Settlement deletion. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.10 | Balance recalculation after deletion. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.11 | Unauthorized deletion blocked. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.12 | Archived-space writes blocked. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.13 | Duplicate submission prevention. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.14 | Lost-response recovery. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.15 | Restart recovery. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.16 | Settlement editing is unavailable. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 07.17 | Former-member balances remain historically correct. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 8. Dashboard

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 08.01 | Correct personal spending. | The addition of the synthetic personal expense increased the Dashboard total by exactly ₹12.34. | PASS | Pixel 11, c803f50 APK | Before and after Dashboard readings |
| 08.02 | Correct shared spending. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.03 | Current user's actual expense shares. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.04 | Correct outstanding balances. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.05 | All accessible spaces aggregate correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.06 | Current-month calculations. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.07 | Empty-account state. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.08 | All shortcuts work. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.09 | Pull-to-refresh. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.10 | Background Inbox synchronization does not block dashboard. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.11 | Updated totals after financial mutations. | Dashboard increased by exactly ₹12.34 after create and changed to exactly ₹18.76 above the original baseline after edit. | PASS | Pixel 11, c803f50 APK | Personal create and edit with paired Dashboard readings |
| 08.12 | Correct totals after membership changes. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 08.13 | Loading, offline, error and retry states. | Offline app showed Retry before opening Dashboard. Restoring connectivity allowed the authenticated Dashboard to reload. | PASS | Pixel 11, c803f50 APK | Offline profile gate and online recovery |
| 08.14 | No stale data after account switching. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 9. History and CSV exports

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 09.01 | Personal history. | History displayed the personal expense, payer and synthetic note, and title search located the expected entry. | PASS | Pixel 11, c803f50 APK | Redacted History result |
| 09.02 | Shared-space history. | The shared scope showed the synthetic shared title and excluded the personal title. | PASS | Pixel 11, c803f50 APK | History space switcher and matching rows |
| 09.03 | All my spaces history. | All my spaces History showed both synthetic expense titles before deletion. | PASS | Pixel 11, c803f50 APK | History with the synthetic prefix filter |
| 09.04 | Expense and settlement entries. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.05 | Correct chronological ordering. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.06 | Category, payer and date filters. | Category and payer controls were visible. The History filter had no date-range control. | FAIL | Pixel 11, c803f50 APK | PIX-02 · P2 |
| 09.07 | Pagination and infinite scrolling. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.08 | No duplicate or missing records. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.09 | Large dataset exceeding 1,000 records. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.10 | Rapid filter switching. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.11 | CSV export for selected space. | The filtered synthetic personal expense opened a CSV export in the Android share sheet. The sheet was dismissed before sending. | PASS | Pixel 11, c803f50 APK | Personal scope and title search; native CSV share sheet |
| 09.12 | CSV export for all accessible spaces. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.13 | Correct escaping of commas, quotes and newlines. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.14 | Private savings remain account-scoped. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.15 | Native Android share sheet. | The Android share sheet opened for the synthetic expense CSV and returned to MoneyMate on dismissal. | PASS | Pixel 11, c803f50 APK | Native Android UI after Export CSV |
| 09.16 | No revoked-space data in exports. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.17 | Account switching during export preparation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 09.18 | Failed data loading cannot generate misleading exports. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 10. Analytics

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 10.01 | Correct total spending. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.02 | Category-wise spending. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.03 | Personal versus shared-space scope. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.04 | Current user's expense shares. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.05 | Date-range filters. | Analytics loaded This Month and Last Month, showed start/end controls for the custom range, and accepted Apply Range. | PASS | Pixel 11, c803f50 APK | Analytics range controls |
| 10.06 | Month boundaries. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.07 | Year boundaries. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.08 | Local timezone handling. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.09 | Empty analytics. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.10 | Large transaction history. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.11 | Updated charts after create, edit and delete. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.12 | No stale charts during rapid space or date switching. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 10.13 | Correct exclusion of inaccessible spaces. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 11. Budgets

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 11.01 | Create category budget. | Created a ₹45.67 budget for the synthetic shared-space category. | PASS | Pixel 11, c803f50 APK | Budget form and synthetic budget row |
| 11.02 | Update budget. | Updated the same category budget to ₹50.25 and verified that exact value on its row. | PASS | Pixel 11, c803f50 APK | Budget row after reopening the tab |
| 11.03 | Delete budget. | The created synthetic category budget had no delete action in the budget list. | FAIL | Pixel 11, c803f50 APK | PIX-03 · P1 |
| 11.04 | Correct spent and remaining amounts. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.05 | Exact-limit and over-budget behavior. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.06 | Monthly reset calculations. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.07 | Expense edits update budget consumption. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.08 | Expense deletion updates budget consumption. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.09 | Personal and shared expense shares contribute correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.10 | Budgets remain private to the account. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.11 | Invalid amounts rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 11.12 | Account switching clears previous budget data. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 12. Categories

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 12.01 | Built-in categories load correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 12.02 | Create custom category. | Created a synthetic category in the owned Family fixture and found it in that space’s expense form. | PASS | Pixel 11, c803f50 APK | Custom Categories and Expense form |
| 12.03 | Custom category is scoped to its space. | The category was visible in its shared expense form and absent from the inspected personal expense categories. | PASS | Pixel 11, c803f50 APK | Shared-space and personal Expense forms |
| 12.04 | Category appears in relevant expense forms. | The new synthetic category appeared when opening Add Expense within that space. | PASS | Pixel 11, c803f50 APK | Category selector on the merged APK |
| 12.05 | Authorized category deletion. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 12.06 | In-use category deletion is safely rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 12.07 | Unauthorized category mutation is rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 12.08 | Category cache updates after mutation. | Opening Add Expense immediately after creating a custom category loaded the new category without restarting the app. | PASS | Pixel 11, c803f50 APK | Category mutation and refreshed form |
| 12.09 | No category leakage between spaces or accounts. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 12.10 | Historical transactions remain readable. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 13. Saved Instead

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 13.01 | Create savings entry. | Saved one synthetic ₹7.43 entry and saw it in Savings History. | PASS | Pixel 11, c803f50 APK | Log Avoided Purchase and Savings History |
| 13.02 | Edit savings entry. | The synthetic Saved Instead entry exposes no edit action. | FAIL | Pixel 11, c803f50 APK | PIX-04 · P1 |
| 13.03 | Delete savings entry. | The synthetic Saved Instead entry exposes no delete action. | FAIL | Pixel 11, c803f50 APK | PIX-04 · P1 |
| 13.04 | Category selection. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.05 | Correct saved totals. | Saved Instead increased the displayed monthly total by exactly ₹7.43. | PASS | Pixel 11, c803f50 APK | Before and after Saved This Month value |
| 13.06 | Date handling. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.07 | Empty state. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.08 | Invalid amount validation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.09 | Savings remain private to their owner. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.10 | Account switching. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.11 | Offline and retry behavior. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 13.12 | CSV and dashboard integration where applicable. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 14. Automatic expense capture

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 14.01 | UPI application payment notification. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.02 | Bank application notification. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.03 | SMS payment notification. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.04 | Gmail payment notification preview. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.05 | Debit detection. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.06 | Credit detection. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.07 | Amount extraction. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.08 | Merchant extraction. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.09 | Payment timestamp handling. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.10 | Failed payment ignored. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.11 | Declined payment ignored. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.12 | Reversed payment ignored. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.13 | Unrelated notification ignored. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.14 | Group-summary notification ignored. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.15 | Repeated notification deduplication. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.16 | Bank and payment-app cross-channel deduplication. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.17 | Separate genuine payments of identical amounts remain separate. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.18 | Capture while app is in background. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.19 | Capture while app is closed. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.20 | Capture after device restart. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.21 | Multiple queued notifications. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.22 | Malformed notification handling. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.23 | Native queue migration and recovery. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 14.24 | No raw notification contents in logs. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 15. Expense Inbox

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 15.01 | Detected payment appears in Inbox. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.02 | Review detected payment. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.03 | Correct extracted amount and merchant. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.04 | Edit detected payment details. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.05 | Select personal or shared space. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.06 | Select category and splits. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.07 | Explicit confirmation creates expense. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.08 | No expense created automatically without confirmation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.09 | Dismiss or ignore Inbox item. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.10 | Duplicate confirmation prevention. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.11 | Claim persistence failure sends zero RPCs. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.12 | Stable UUID survives restart. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.13 | Lost-response retry creates exactly one expense. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.14 | Original destination preserved during uncertain submission. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.15 | MM016 never recreates a deleted expense. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.16 | Archived destination is rejected. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.17 | Membership revocation handled safely. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.18 | Account switching during confirmation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.19 | Native queue and JS Inbox remain account-isolated. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.20 | No capture while signed out. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.21 | No capture without account-specific consent. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.22 | Existing Android permission does not imply consent for another account. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.23 | Revoking consent stops capture. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.24 | Revoking Android permission stops capture. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 15.25 | Review local notification-data storage, retention and encryption. | Reviewed storage. Native JSON queue is size-bounded and ack-deleted; parsed suggestions use account-scoped AsyncStorage. Both use app-private storage. The native queue has no app-level encryption. | PASS | Source and Android build | InboxEventLog.kt, OwnedInboxStore.kt, src/services/inbox.ts and APK backup rules |

### 16. Push notifications

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 16.01 | Push permission granted. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.02 | Push permission denied. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.03 | Push permission independent of Inbox consent. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.04 | Current-device token registration. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.05 | Token rotation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.06 | Token ownership transfer after account switching. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.07 | Manual expense triggers notification. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.08 | Inbox expense triggers notification. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.09 | Settlement triggers notification. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.10 | Expense editing sends no notification. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.11 | Expense deletion sends no notification. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.12 | Correct authorized recipients. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.13 | No notification sent to unauthorized members. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.14 | No duplicate push submission after retries. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.15 | Notification failure does not roll back expense. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.16 | Foreground notification handling. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.17 | Background notification tap. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.18 | Cold-start notification tap. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.19 | Correct destination space. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.20 | Membership verification before navigation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.21 | Revoked membership blocks navigation. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.22 | Online sign-out removes current device token. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.23 | Offline sign-out and subsequent token ownership transfer. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.24 | Review risk of delivery to a signed-out device. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.25 | Expo receipt processing and scheduler. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.26 | No sensitive financial details in notification previews. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |
| 16.27 | No client reads other users' push tokens. | Pending two-phone validation. | NOT RUN | Two approved Android test devices | — |

### 17. Android widgets

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 17.01 | Widget appears in Android launcher. | The Pixel launcher exposed MoneyMate’s widget picker. | PASS | Pixel 11, c803f50 APK | Android Launcher and registered provider |
| 17.02 | Widget can be placed on home screen. | Placed the widget on the Pixel home screen. | PASS | Pixel 11, c803f50 APK | Launcher placement and cropped widget observation |
| 17.03 | Widget configuration activity opens. | The configuration activity opened and showed the available spaces. | PASS | Pixel 11, c803f50 APK | Select a space activity |
| 17.04 | Only authorized spaces are selectable. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.05 | Correct balance displayed. | The single-owner synthetic Family fixture rendered All settled, as expected. | PASS | Pixel 11, c803f50 APK | Cropped synthetic widget view |
| 17.06 | Balance refresh after expense creation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.07 | Balance refresh after settlement. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.08 | Add-expense shortcut works. | Add Expense opened an expense form for the authorized synthetic Family space. Closed the form without a write. | PASS | Pixel 11, c803f50 APK | Launcher shortcut and resulting Space Details |
| 17.09 | Widget behavior after application restart. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.10 | Widget behavior after device restart. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.11 | Offline behavior. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.12 | Neutral tile when authorization cannot be verified. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.13 | Sign-out clears previous balance and space name. | The Home widget displayed its neutral message after online sign-out; the old name, balance status and shortcut were absent. | PASS | Pixel 11, c803f50 APK | Cropped widget-only observation after sign-out |
| 17.14 | Account switching clears previous selection. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.15 | Membership revocation clears sensitive content on revalidation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 17.16 | Old shortcuts cannot reopen unauthorized spaces. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 18. Security and authorization

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 18.01 | Unauthenticated financial reads and writes denied. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 18.02 | Cross-account profile access restricted. | Cross-account profile visibility and edits obeyed membership and ownership rules. | PASS | Disposable local Supabase | 01_isolation.test.sql |
| 18.03 | Cross-space expense reads denied. | An authenticated outsider could not read another space’s expenses. | PASS | Disposable local Supabase | localStage1Reads.mjs and 01_isolation.test.sql |
| 18.04 | Cross-space expense writes denied. | Unauthorized financial writes were rejected. | PASS | Disposable local Supabase | localStage2Mutations.mjs and 06_financial_isolation.test.sql |
| 18.05 | Cross-space split reads denied. | An authenticated outsider could not read another space’s splits. | PASS | Disposable local Supabase | 01_isolation.test.sql |
| 18.06 | Cross-space settlement access denied. | An authenticated outsider could not access another space’s settlements. | PASS | Disposable local Supabase | 01_isolation.test.sql |
| 18.07 | Unauthorized category access denied. | Inaccessible categories were excluded and unauthorized writes were denied. | PASS | Disposable local Supabase | localStage1Reads.mjs and localStage2Mutations.mjs |
| 18.08 | Other users' savings access denied. | Other accounts’ savings reads and writes were denied. | PASS | Disposable local Supabase | localStage2Mutations.mjs and 01_isolation.test.sql |
| 18.09 | Other users' budgets access denied. | Other accounts’ budget reads and writes were denied. | PASS | Disposable local Supabase | localStage2Mutations.mjs and 01_isolation.test.sql |
| 18.10 | Other users' push tokens inaccessible. | A member could not read peer push tokens. | PASS | Disposable local Supabase | 01_isolation.test.sql |
| 18.11 | Role escalation denied. | An ordinary member could not promote their membership. | PASS | Disposable local Supabase | 01_isolation.test.sql |
| 18.12 | Forged membership insertion denied. | A direct insert could not add unauthorized membership. | PASS | Disposable local Supabase | 01_isolation.test.sql |
| 18.13 | Unauthorized ownership transfer denied. | Role restrictions and stale concurrent ownership transfers were enforced. | PASS | Disposable local Supabase | localStage5App.mjs and rpc_races.py |
| 18.14 | Direct writes bypassing required RPCs denied. | Existing RLS checks denied direct expense, settlement and split writes. | PASS | Disposable local Supabase | 06_financial_isolation.test.sql |
| 18.15 | Archived-space mutation denied. | Financial writes to archived spaces were denied. | PASS | Disposable local Supabase | localStage2Mutations.mjs and localStage3Inbox.mjs |
| 18.16 | Invitation reuse denied. | Single-use acceptance and concurrent invitation claims were enforced. | PASS | Disposable local Supabase | 10_edge_functions.test.sql and rpc_races.py |
| 18.17 | Unauthorized Edge Function calls denied. | An unauthorized notification request was rejected. The separate served-wrapper result is listed below. | PASS | Disposable local Supabase | localStage4Push.mjs |
| 18.18 | Service-role-only functions inaccessible to clients. | Client execution of service-only Edge RPCs was denied. | PASS | Disposable local Supabase | 10_edge_functions.test.sql |
| 18.19 | Deleted or inactive profiles cannot perform protected operations. | De-identified or inactive profiles were denied protected access. | PASS | Disposable local Supabase | 11_account_delete.test.sql |
| 18.20 | No service-role credentials in client bundles. | No service-role JWT, privileged Supabase key pattern or private key block found in either production bundle. | PASS | Release export and fresh local APK | Hermes bundle scan |
| 18.21 | No sensitive logs. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 18.22 | No private finance-management credentials or identifiers. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 19. Account deletion and privacy

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 19.01 | Account deletion entry point available. | The current Account screen has no Delete Account entry point. | FAIL | Source review of 83dd101 | [Issue #15](https://github.com/bhumikabiyani/MoneyMate/issues/15) · P1 |
| 19.02 | Explicit deletion confirmation. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.03 | User can delete only their own account. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.04 | Personal space and personal financial records removed. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.05 | Private savings and budgets removed. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.06 | Push tokens removed. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.07 | Pending invitations revoked. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.08 | Shared financial history preserved. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.09 | Shared balances unchanged. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.10 | Correct ownership transfer when owner deletes account. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.11 | Sole-owner shared space archived. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.12 | Former owner can delete after ownership transfer. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.13 | Deleted user label displayed. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.14 | Failed Auth deletion can be safely retried. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.15 | Deleted account cannot continue accessing old data. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.16 | Local account data and capture ownership cleared. | Physical end-to-end account deletion requires the Issue #15 entry point. Local backend evidence is reported separately. | BLOCKED | Pixel and hosted beta | Issue #15 |
| 19.17 | Privacy policy drafted. | Repository has disclosure notes. The completed draft needs owner confirmation. | BLOCKED | Documentation and release review | docs/ANDROID_PERMISSIONS.md |
| 19.18 | Google Play Data safety answers drafted. | Repository has disclosure notes. The completed draft needs owner confirmation. | BLOCKED | Documentation and release review | docs/ANDROID_PERMISSIONS.md |
| 19.19 | Notification-access disclosure matches actual behavior. | Pending privacy or account-deletion verification. | NOT RUN | Disposable Supabase or review | Issue #15 |
| 19.20 | Backup retention and deletion policy reviewed. | Pending privacy or account-deletion verification. | NOT RUN | Disposable Supabase or review | Issue #15 |

### 20. Performance and reliability

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 20.01 | Cold-start time. | Android reported 279 ms on initial cold launch and 304 ms after force-stop. These are activity start times. | PASS | Pixel 11, fresh beta APK | Two am start -W cold samples |
| 20.02 | Warm-start time. | Android reported a 26 ms foreground return after Home, with the same process. | PASS | Pixel 11, fresh beta APK | One am start -W hot sample |
| 20.03 | Dashboard initial loading time. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.04 | Space-switching latency. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.05 | History scrolling responsiveness. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.06 | Analytics loading time. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.07 | Budget loading time. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.08 | Inbox synchronization time. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.09 | Expense save latency. | The synthetic saved row was observed 5.26 seconds after tapping Save, including the ADB UI sampling interval. | PASS | Pixel 11, c803f50 APK | One instrumented save-to-visible sample |
| 20.10 | Large datasets with 1,000+ transactions. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.11 | Multiple shared spaces. | The approved account displayed two newly created shared spaces alongside its personal space. | PASS | Pixel 11, c803f50 APK | Dashboard space list |
| 20.12 | Bounded concurrent database requests. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.13 | No unnecessary full-ledger reads. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.14 | No excessive duplicate requests. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.15 | No visible UI freezing. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.16 | Memory usage during extended navigation. | Observed app-process PSS of 198,309 KiB after the navigation batch. This is a single sample. | PASS | Pixel 11, c803f50 APK | ADB dumpsys meminfo filtered to total PSS |
| 20.17 | Background battery impact of notification capture. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.18 | Slow network behavior. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.19 | Network disconnection and reconnection. | Temporarily disabled connectivity, reproduced a retry state, restored the device’s settings and returned to the same session. | PASS | Pixel 11, c803f50 APK | ADB airplane mode, Wi-Fi restoration and UI markers |
| 20.20 | Process death recovery. | A forced process restart restored the existing session and opened the Dashboard. In-flight write recovery is tracked separately. | PASS | Pixel 11, fresh beta APK | ADB force-stop and relaunch |
| 20.21 | Repeated navigation and refresh. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 20.22 | No unhandled exceptions or application crashes. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 21. UI and functional usability

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 21.01 | All screens reachable. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.02 | All buttons and shortcuts work. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.03 | Android back navigation. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.04 | Keyboard does not hide important controls. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.05 | Forms scroll correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.06 | Long names and transaction titles render correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.07 | Large monetary values render correctly. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.08 | Loading indicators. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.09 | Empty states. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.10 | Error messages. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.11 | Retry controls. | The offline recovery screen exposed Retry, and the authenticated Dashboard reopened after reconnection. | PASS | Pixel 11, c803f50 APK | Merged APK offline launch |
| 21.12 | Confirmation dialogs. | Archive, sole-owner leave, and synthetic expense deletion all showed a confirmation dialog. | PASS | Pixel 11, c803f50 APK | Observed Android confirmation dialogs |
| 21.13 | Native share sheets. | Android’s native CSV share sheet opened and could be dismissed. | PASS | Pixel 11, c803f50 APK | Native Android UI after Export CSV |
| 21.14 | Small-screen compatibility. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.15 | No clipped or overlapping controls. | Pending physical validation. | NOT RUN | Approved Android test device | — |
| 21.16 | No misleading success or failure messages. | Pending physical validation. | NOT RUN | Approved Android test device | — |

### 22. Automated regression suite

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 22.01 | JavaScript tests | 491 JavaScript checks passed. | PASS | Local automation | npm test |
| 22.02 | Native Kotlin tests | 134 native checks passed. | PASS | Local automation | npm run test:native |
| 22.03 | TypeScript | TypeScript completed with exit code 0. | PASS | Local automation | npm run typecheck |
| 22.04 | Expo Doctor | 21 of 21 checks passed. | PASS | Local automation | Expo Doctor |
| 22.05 | pgTAP database tests | 408 pgTAP assertions passed across 13 SQL files. The CLI did not discover nested files, so each original file ran directly and its TAP plan was verified. | PASS | Disposable local Supabase | Postgres psql and TAP plan/count checks |
| 22.06 | Database concurrency tests | Concurrent expense, onboarding, role/ownership, invite, quota and push-claim checks passed. | PASS | Disposable local Supabase | supabase/tests/rpc_races.py |
| 22.07 | Database schema lint | No warnings or errors in public or private schemas. | PASS | Local automation | Local Supabase schema lint |
| 22.08 | Edge Function handler tests | All six entry points and the smoke script typechecked; 19 handler tests passed. | PASS | Local automation | Deno check and test |
| 22.09 | All authenticated local integration suites | All five authenticated frontend integration suites passed. | PASS | Disposable local Supabase | scripts/localStage1Reads.mjs through scripts/localStage5App.mjs |
| 22.10 | Android development export | Android development export completed. | PASS | Local automation | Expo export --dev |
| 22.11 | Android release export | Android release export completed. | PASS | Local automation | Expo export |
| 22.12 | Release bundle audit | Both production bundles carried the approved public configuration and passed fixture, legacy and privileged-key marker scans. | PASS | Release export and fresh local APK | Hermes bundle scan |
| 22.13 | Git diff and whitespace checks | Whitespace and diff checks pass. Only this new validation report differs from the clean starting checkout. | PASS | Local checkout | Git status and diff --check |

See Additional regression evidence for the individual integration results.
### 23. Backup and disaster recovery

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 23.01 | Scheduled database backup. | Scheduled workflow succeeded on 14 December 2026. | PASS | GitHub Actions | [Backup run](https://github.com/bhumikabiyani/MoneyMate/actions/runs/49249483602) |
| 23.02 | Encrypted private backup storage. | Pending backup evidence. | NOT RUN | Backup workflow or disposable restore | Issue #7 |
| 23.03 | Backup retention policy. | The runbook documents a 30-day retention policy and daily permanent purge. | PASS | Documentation review | docs/BACKUP_RECOVERY.md |
| 23.04 | Access restrictions. | Pending backup evidence. | NOT RUN | Backup workflow or disposable restore | Issue #7 |
| 23.05 | Successful restore into disposable database. | The recorded local restore into an unseeded disposable database succeeded. | PASS | Documented local restore, 13 December 2026 | docs/BACKUP_RECOVERY.md |
| 23.06 | Restored row counts match. | The recorded synthetic restore matched per-table row counts. | PASS | Documented local restore, 13 December 2026 | docs/BACKUP_RECOVERY.md |
| 23.07 | Sample restored financial records match. | Full-row digests matched restored synthetic records; hosted recovery remains pending. | PASS | Documented local restore, 13 December 2026 | docs/BACKUP_RECOVERY.md |
| 23.08 | Recovery time and recovery point documented. | Pending backup evidence. | NOT RUN | Backup workflow or disposable restore | Issue #7 |
| 23.09 | No credentials or database dumps in public repository or workflow artifacts. | Pending backup evidence. | NOT RUN | Backup workflow or disposable restore | Issue #7 |

### 24. EAS and OTA release validation

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| 24.01 | Preview EAS build. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.02 | Correct preview environment and channel. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.03 | Correct Firebase and OAuth signing configuration. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.04 | Fresh APK installation. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.05 | Production-like authentication. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.06 | Publish a harmless test OTA to preview only. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.07 | Verify compatible runtime receives OTA. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.08 | Verify native fingerprint compatibility. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.09 | Verify OTA rollback. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.10 | Verify application data survives compatible updates. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.11 | Confirm production channel remains unaffected. | Requires explicit EAS or OTA approval. | BLOCKED | Expo preview | Issue #13 |
| 24.12 | Document release and rollback procedures. | Release, preview update validation and rollback procedures are written. | PASS | Documentation review | docs/BUILD_AND_RELEASE.md |

### Additional regression evidence

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| AUTO-01 | Authenticated Stage 1 reads | Checked authorization, exact paise, former-member balances and 1,003 unique History rows. | PASS | Disposable local Supabase | scripts/localStage1Reads.mjs |
| AUTO-02 | Authenticated Stage 2 mutations | Checked atomic expense edits, idempotent recovery, archive denial, private savings and budgets. | PASS | Disposable local Supabase | scripts/localStage2Mutations.mjs |
| AUTO-03 | Authenticated Stage 3 Inbox | Checked durable claims, stable destination, account-switch safety and MM016 recovery. | PASS | Disposable local Supabase | scripts/localStage3Inbox.mjs |
| AUTO-04 | Authenticated Stage 4 push | Checked registration, deduplication, receipts and gated routing using the Expo test replacement. | PASS | Disposable local Supabase | scripts/localStage4Push.mjs |
| AUTO-05 | Authenticated Stage 5 app flow | Checked authenticated onboarding, membership updates, invitation confirmation, and widget cleanup and fallback. | PASS | Disposable local Supabase | scripts/localStage5App.mjs |
| AUTO-06 | Backup and Drive regressions | Seven backup regression tests and six simulated Google Drive tests passed. | PASS | Disposable PostgreSQL and simulated Drive | supabase/tests/backup_regression_test.py and drive_backup_test.py |
| AUTO-07 | Serve local Edge Functions | Auth, invitation lifecycle, service permissions, single delivery after retry, and synthetic account deletion passed. An initial HTTP 503 from the VM mount was resolved by using a VM-visible directory. | PASS | Disposable local Supabase with Expo test replacement | supabase/tests/edge_smoke.ts |
| AUTO-08 | Generated public database types | Regenerated and matched the tracked types byte-for-byte after applying the repository formatter and header convention. | PASS | Disposable local Supabase | src/types/database.ts |

## Galaxy M31 functional pass (Issue #15 build)

15 December 2026. Samsung Galaxy M31 (SM-M315F, Android 12), USB and wireless ADB. Debug build of `feat/account-deletion-ui` (uncommitted working tree), signed with the dedicated debug key and loaded from Metro. The safe installer confirmed no existing `com.moneymate.app`; the unrelated `com.bhumikabiyani.moneymate` package was not touched. One approved test account (S) on the hosted beta project; all records are synthetic and prefixed `QA15`. Capture ran in the debug synthetic-only mode (adb-posted notifications only). Destructive account deletion was not performed.

| Test ID | Feature and expected result | Actual result | Status | Environment or device | Evidence or related issue |
| --- | --- | --- | --- | --- | --- |
| M31-01 | Google sign-in and sign-out | Credential Manager picker, sign-in restores the same account and data; sign-out confirmation Cancel keeps the session, Sign out returns to sign-in, unbinds capture and pauses the widget. | PASS | Galaxy M31 | — |
| M31-02 | Onboarding and profile | Display name, Roommates intent, shared space name, capture "Not now", Finish setup created Personal + "QA15 Flat". | PASS | Galaxy M31 | — |
| M31-03 | Personal and shared space creation | "QA15 Flat" (onboarding) and "QA15 Trip" (Create shared space, Friends); rename to "QA15 Trip Goa" saved. | PASS | Galaxy M31 | — |
| M31-04 | Dashboard and navigation | All six tabs render with correct empty and populated states; totals 500.00 → 450.10 → 470.10 → 534.60 → 545.60 matched every change. | PASS | Galaxy M31 | — |
| M31-05 | Expense create, edit, delete | ₹123.45 created, edited to ₹150.10 with a new title, ₹49.90 deleted (Cancel kept it, Delete removed it). Negative amount shows "Negative amounts are not allowed." and Save is disabled. | PASS | Galaxy M31 | PIX-01 retest |
| M31-06 | Shared expense and split | ₹300 Bills with equal split; one-member balance ₹0.00; Custom split shows per-member amounts. | PASS | Galaxy M31 | — |
| M31-07 | Settlements | Needs a second member. | NOT RUN | — | Manual two-account validation |
| M31-08 | History, search, filters, CSV | Search "lunch", Bills filter, CSV via share sheet (not sent). CSV rows correct, deleted expense excluded, temporary file removed after sharing. | PASS | Galaxy M31 | — |
| M31-09 | Analytics | All ₹450.1 (Bills 66.7%, Food 33.3%), per-space totals, empty Last Month, custom category share 11.8%. | PASS | Galaxy M31 | — |
| M31-10 | Budgets | Food ₹200 shows 75% used (₹150.1). No edit or delete action. | FAIL | Galaxy M31 | PIX-03 still reproduces |
| M31-11 | Custom categories | "QA15 Pets" created, used in an expense and analytics; deleting an in-use category is refused with a clear message. | PASS | Galaxy M31 | — |
| M31-12 | Saved Instead | ₹7.43 logged, monthly total correct, not counted as spending. No edit or delete action. | FAIL | Galaxy M31 | PIX-04 still reproduces |
| M31-13 | Notification permission and capture | Disclosure, Android access, per-account consent; synthetic "You paid ₹64.50…" captured and parsed; a declined payment was not captured; nothing captured while signed out. | PASS | Galaxy M31 | Synthetic-only marker |
| M31-14 | Inbox review and confirmation | Review → choose space → Confirm. First attempt returned "Could not confirm the save" during a network stall; the saved submission survived an app restart and the retry saved exactly one ₹64.50 expense. Ignore cleared an item. | PASS | Galaxy M31 | See M31-D4 |
| M31-15 | Widget placement and refresh | Placed via Samsung widget picker, configured to "QA15 Trip", refreshed after rename, paused after sign-out. "+ Add Expense" opened an app chooser listing both MoneyMate packages. | PASS | Galaxy M31 | See M31-D1 |
| M31-16 | Account deletion confirmation and cancellation | Confirmation lists all four consequences; Cancel closes it and keeps the session. Deletion was not confirmed. | PASS | Galaxy M31 | See M31-D2 |
| M31-17 | Offline and error behaviour | Space and History show "Couldn't load…" with Retry; Retry recovers online. Offline expense save kept a saved request; the retry saved exactly one ₹11.00 expense. | PASS | Galaxy M31 | See M31-D3 |
| M31-18 | Responsiveness and usability | Usable overall; issues below. Frequent ADB disconnects were a cable/link problem, not the app. | PASS | Galaxy M31 | — |

**Defects found**

- **M31-D1 · P2 · security/usability.** The widget opens `moneymateapp://add-expense?space=<id>` as an implicit link. Any installed app that claims the scheme appears in an "Open with" chooser (here, the unrelated `com.bhumikabiyani.moneymate`). Only a space ID is exposed and RLS still protects data, but widget intents should target `com.moneymate.app` explicitly.
- **M31-D2 · P2 · UI.** Styles passed to `Pressable` as a function are dropped on device: "Delete my account" renders as dark text with no red background, and "Sign out" loses its centring. Fix: use static style arrays. Affects `src/screens/AccountScreen.tsx` (the delete button is Issue #15 code; the sign-out button predates it). **Fixed (uncommitted)** in `AccountScreen.tsx`, the shared `OnboardingAction` and `GoogleSignInButton`; verified on the Galaxy M31: red "Delete my account" button, bordered Cancel and "Back to dashboard", centred Sign out, Google's dark pill button. Delete confirmation opened and cancelled only.
- **M31-D3 · P2 · loading.** During one network stall a space stayed on a spinner for more than a minute with no error or retry until the app was restarted.
- **M31-D4 · P3.** The widget configuration screen first showed "Open MoneyMate and finish signing in" while signed in; Retry then listed the spaces.
- **M31-D5 · P3 · UI.** Bottom tab icons render as empty boxed glyphs; the status bar area turns white on some screens.
- **Minor:** Analytics and CSV format amounts as `₹450.1`/`150.1` while the Dashboard shows `₹450.10`; the Inbox still says "Capture also requires consent" after consent; switching the History space resets the category filter without indication; the Add Expense sheet has a large gap above Date; delete dialogs do not name the item; the debug-only dev menu button overlaps Account.

No critical security, privacy or financial-correctness defect was found.

**Deferred to manual validation (NOT RUN, pending Bhumika and Sujal):** destructive account deletion and the four Issue #15 scenarios; ownership transfer; multi-account and account-switch edge cases; two-device invitations and push notifications; settlements between members; advanced membership revocation; hosted database verification.
