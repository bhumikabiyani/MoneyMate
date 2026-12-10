# Expense Inbox: reliability guarantees and known limits

How captured payment notifications move from Android to an expense, what is
guaranteed, and what still needs database-level work.

## Data flow

1. **Capture (native, `InboxListenerService`)** – notifications from watched apps that
   mention an amount and are not failed / declined / reversed are appended to
   `files/inbox_events.ndjson` (app-private storage).
2. **Drain (native ↔ JS)** – `beginDrain()` hands the log to JS as a batch with an id;
   the batch file is deleted only by `ackDrain(id)`.
3. **Persist (JS, `inbox.ts`)** – events are parsed and merged into the signed-in user's
   queue (`expense.inbox.v2.<userId>` in AsyncStorage) under a lock. The batch is
   acknowledged **only after** `AsyncStorage.setItem` resolves (on Android this resolves
   after the SQLite write commits). A failed write leaves the batch on disk.
4. **Add (JS, `inboxExpense.ts`)** – the item is claimed (`adding`), the expense is
   created, then the item is marked `added`; on failure it returns to `pending`.

## Guarantees

| Situation | Behaviour |
|---|---|
| App killed after drain, before persisting | Same batch is delivered again; ids de-duplicate it |
| Storage write fails | Batch not acknowledged; retried on next sync |
| Torn record (process killed mid-append) | Only that record is skipped |
| Trim / migration interrupted | Temp file + rename: old or new file, never half-written |
| Old native JSON queue | Converted once, idempotently, before the old file is deleted |
| Sync while user taps Add / Ignore | Serialized; neither overwrites the other |
| Two syncs at once | Share one run |
| Same notification re-posted within 10 s | Captured once (native) |
| Two genuine identical payments | Kept as two items (distinct notification key / time) |
| Payment app + bank SMS/email for one payment | Merged one-to-one within 15 minutes |
| Already handled item re-delivered | Ignored (up to 1,000 remembered ids) |
| User switches profile during a sync | Sync abandoned; events delivered to the next session |
| Double tap on Save / Add | Second attempt refused while the first runs or after it succeeded |

## Retention limits (the only places data is dropped)

- Native log: when it exceeds 512 KB, the newest 250 events are kept.
- User queue: up to 300 pending items (pending are never trimmed for handled ones);
  newest 100 handled items; 1,000 remembered ids.
- Raw notification text: capped at 2,000 characters natively, 500 in the queue, and
  removed when an item is added or ignored.

## Ownership

Notifications are captured for the **device**, not for a profile. New events belong
to the profile that is signed in when they are drained.

The single device-wide queue from earlier versions (`expense.inbox.v1`) has no known
owner. It is **never assigned automatically**: it stays on the device unchanged, the
Inbox shows only how many items it contains, and its items move into a profile only
after the signed-in person confirms "Import". The legacy copy is deleted only after
the import has been written.

## Remaining database-level requirements (not yet implemented)

1. **Atomic expense creation.** `addExpense` inserts the expense and then its splits
   in two requests. If the second fails, an expense without splits remains, the inbox
   item goes back to pending, and a retry creates a second expense. Needed: one
   server-side function (Postgres RPC) that inserts expense + splits in a transaction.
2. **Idempotent creation.** If the app dies after the expense is created but before
   the item is marked added, the item reappears flagged "may already be added" after
   2 minutes; the user must check. Needed: an idempotency key per creation (e.g. a
   client-generated expense id or an `inbox_item_id` column with a unique constraint
   per user), so a retry returns the existing expense instead of inserting again.
3. **Same for settlements** (currently guarded only against double taps in the UI).

Until then, the UI guards (claim, disabled Save button, "may already be added" flag)
reduce but do not eliminate duplicate expenses.
