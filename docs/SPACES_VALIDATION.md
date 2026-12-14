# Issue #10 spaces UI validation

The Android development client exposes **Preview spaces** after the signed-in account passes the onboarding profile gate. The preview uses synthetic records scoped to that account and resets when closed. The release build continues to show the account placeholder until Issue #12 supplies the production adapter.

## Screen scopes

| Screen | Data scope |
| --- | --- |
| Dashboard | Monthly spending, outstanding balances and personal savings across all of the user's accessible spaces. The space list distinguishes active and archived spaces. |
| Space Details | The selected space's activity and balances. Balances include former members with historical transactions. Archived spaces remain readable. |
| History | All accessible spaces or the selected space. Search, category, payer and amount filters apply to displayed activity and the CSV. In an unfiltered all-spaces export, users choose whether to include private savings. |
| Analytics | The user's splits in the selected space or all accessible spaces, using the current and comparison periods. Date ranges include the full final local calendar day. |
| Budgets | The account's category limits and its own splits this month across all accessible spaces. |

The fixture adapter mirrors the generated v2 types and the contract for shared-space creation, owner/admin updates and leaving. The workspace checks active membership, verifies the account before and after a load, and discards stale reads. A known access change requires a fresh read before financial data can reappear. The app retains the account gate, native capture lease and notification consent behavior from Issues #8 and #9.

Issue #12 can inject an authenticated adapter at `SpaceWorkspaceProvider` while keeping the screen renderers and scope calculations. The adapter must derive identity from the current session, deliver fresh active memberships with the batch, paginate or constrain financial reads, and surface lost access as `SpaceAccessError`. Transaction write controls are outside this preview. When those controls are wired, apply the archive guard and verify the database rejects financial writes to archived spaces. Owners and admins can still restore an archived space.

## Completed automated checks

- 404 JavaScript tests passed. Coverage includes switching, account and membership isolation, owner/admin/member permissions, archive and leave rules, scoped calculations, CSV and stale reads. Sequential and overlapping offline retries cannot restore denied data, and a late denial leaves newer authorized data visible. Analytics includes the last millisecond of the selected and comparison days, and users can exclude private savings from the CSV. The import-graph regression still excludes the legacy database modules and screens that depend on them.
- 134 native checks, TypeScript and all 21 Expo Doctor checks passed.
- Android development and release bundle exports passed. The release bundle excludes the sample records.

## Before MVP release under Issue #13

- Open the fixture preview on a physical Android device and switch quickly between Personal, multiple shared spaces, Archived and All my spaces. Repeat across History and Analytics, and change the Analytics date range during a switch. Check loading and error states for stale figures.
- Exercise shared-space creation, owner and admin rename/kind changes, archive and restore, member leave, and sole-owner leave. Confirm personal-space actions and owner leave with other active members are unavailable. Check that archived history remains readable.
- After Issue #12 lands, repeat with real authorized roles. Revoke membership from a second approved account while the space is open. Verify that the access check removes that space from the switcher, Details, totals, and CSV. Confirm a failed refresh cannot restore data from a known revocation.
- Switch Google accounts during a load and while preparing a CSV. Verify that the previous account's spaces, selection, filters and export cannot survive the switch. Confirm the onboarding gate still applies for a fresh account and capture remains scoped to the signed-in account.
- Open the Android share sheet for a filtered CSV and for both all-spaces export choices. Verify the requested scope, quoted text, settlement rows and private savings choice in the receiving app. Repeat after changing space and after leaving a shared space.

Issue #11 owns membership management, invitations and ownership transfer. Issue #12 owns authoritative Supabase reads and mutations, including pagination, date-scoped batching, transaction writes, and RLS verification. The fixture and automated suites exercise the UI contract. The device and hosted checks remain pending.
