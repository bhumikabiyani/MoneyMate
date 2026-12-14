# Issue #11 member management and invitations

In the Android development client, sign in and complete onboarding, then open **Preview spaces**. Open a shared space and tap **Members**. The fixture Household gives the account the owner role, Weekend trip gives it the admin role, and Friends gives it the member role. **Enter invite code** in the preview accepts the synthetic test code `JUNN-2345`. This preview uses in-memory invitations and member records. A link created in one fixture instance cannot be redeemed on another phone.

## Contract and runtime boundary

| Action | Interface |
| --- | --- |
| Members and profiles | Issue #10 workspace snapshot with active caller membership, all membership statuses for the shared space, and available profiles including `deleted_at` |
| Change role and transfer ownership | `change_role`. Transfer sets the target to owner and the former owner to admin in one operation. |
| Remove and leave | `remove_member` and the existing `leave_space` workspace action |
| Create and share | `invite-create`; keep the one-time-visible link and code in memory and send them to the native share sheet only on request |
| Pending invitations and revoke | Paginated `list_space_invitations` and `invite-revoke`. Pending rows contain metadata without credentials. |
| Open link or enter code | `invite-preview` followed by explicit confirmation and `invite-accept` |

Owners can invite admins or members, change roles, transfer ownership and remove other active members. Admins can invite members and remove ordinary members only. Both can list and revoke invitations. Membership changes for personal spaces are unavailable. Archived spaces can still display members and pending invitations, and managers can revoke pending invitations. Archived spaces cannot create or accept invitations.

A cold or warm link is held outside the auth navigation stack in memory. A signed-out link is assigned to the first account that signs in, and an account-owned link is discarded on sign-out or account switch. A user who has yet to finish onboarding can save an invitation code for review after completion. Preview and acceptance start only after the profile gate confirms onboarding. No invitation credential is persisted, included in navigation parameters, or written to logs or analytics. An app process death can discard a pending invitation. Reopen the original link or enter the code again.

The hosted adapter is typed against the generated RPCs and validates the Edge Function responses. It pins requests to the checked user's JWT and ignores results after account changes. Issue #12 must inject the hosted adapter behind the authenticated onboarding gate, keep the active membership snapshot current with RLS, and enable the production intake. The release build leaves the invitations UI and link intake disabled. No hosted invitation or member mutation was performed in this round.

Creation cannot be retried automatically after an uncertain response. The pending list is refreshed so the inviter can revoke an unshared invitation before creating another. An uncertain acceptance can be retried explicitly with the same single-use credential. An already-used reply after a timeout does not by itself prove which account accepted the invitation, so the UI asks the user to check their refreshed spaces.

The members screen revalidates pending invitations after each workspace refresh and immediately before sharing. A delayed creation response stays in the same authorized panel until a fresh pending list verifies it. Revoked invitations lose their share controls, and an unavailable pending list keeps credentials hidden. Invitation previews show “Shared space” when the backend kind is null.

## Automated verification

- All 427 JavaScript tests passed. The 23 Issue #11 tests cover role permissions, preview and acceptance, single-use handling, overlapping workspace refreshes, share suppression after revocation or access loss, nullable space kinds, stale authentication, retries, RPC and Edge Function payloads, and pagination.
- TypeScript, 134 native authentication and Inbox checks, all 21 Expo Doctor checks, and Android development and release bundle exports passed. The release bundle scan found neither the fixture records nor the invitation preview UI or hosted Edge Function adapter.
- Legacy import-graph checks keep the legacy database services and the unactivated hosted membership adapter out of the app entry tree.

## Physical-device checks under Issue #13

Run the hosted flows after Issue #12 on two Android phones with separate approved accounts. Use only test invitations and confirm that credentials and test account details are absent from captured evidence.

- On the first phone, create a member invitation and use the Android share sheet to send the link and code. On the second phone, open a fresh link from a cold start while signed out, sign in, and finish onboarding if required. Verify the correct space, inviter and role are shown and membership is created only after tapping **Accept invitation**. Confirm the joined space appears after refresh.
- Repeat warm-link opening while signed in and manual code entry using distinct invitations. Confirm link and code for a single invitation cannot both be redeemed. Verify an owner can invite an admin and an admin can invite only a member.
- Check expired, invalid, revoked, used, archived-space and already-member responses. Revoke a pending invitation from the first phone before attempting it on the second. Check the pending list after an uncertain create, and retry an uncertain acceptance without creating extra memberships.
- Verify owner transfer, role changes, removal, admin restrictions, member-only leave, sole-owner permanent-loss messaging, former-member balances, and deleted-user labels. Revoke or change access on one phone while the members or invitations screen is open on the other. Confirm stale data and share controls disappear when access is revalidated.
- Switch accounts during link preview, after opening the share sheet, and while an acceptance is in flight. Confirm the new account cannot see the old invitation or results. Cancel setup or terminate the app mid-flow and verify the link can be reopened safely. Inspect Logcat and any analytics output for absence of raw links and codes.
- Verify the MVP release build enables only the approved Issue #12 authenticated flow. Confirm an older release with Issue #11 alone keeps the fixture preview and invitation intake disabled.
