import { InboxService } from './inbox';

export type InboxExpenseResult<T> =
  | { status: 'created'; value: T; inboxMarked: boolean }
  | { status: 'duplicate'; reason: 'already-added' | 'in-progress' }
  | { status: 'failed'; error: unknown };

/**
 * Creates an expense that may come from an Expense Inbox item, so that:
 * - the item is reserved first (a double tap or a second screen cannot create
 *   the same expense twice while one attempt is running or after it succeeded);
 * - the item is marked added only after the expense was created;
 * - if creation fails, the item goes back to pending (nothing is lost).
 *
 * `inboxMarked: false` with status 'created' means the expense exists but the
 * item could not be marked (storage failure): it will show as "may already be
 * added" and the caller should tell the user.
 *
 * Without an inbox item id this just runs `create`.
 */
export async function createExpenseFromInbox<T>(
  inboxItemId: string | undefined,
  create: () => Promise<T>
): Promise<InboxExpenseResult<T>> {
  let claimed = false;
  if (inboxItemId) {
    let claim;
    try {
      claim = await InboxService.claimForAdd(inboxItemId);
    } catch {
      return { status: 'failed', error: new Error('The Inbox claim could not be saved.') };
    }
    if (claim === 'already-added' || claim === 'in-progress') return { status: 'duplicate', reason: claim };
    if (claim !== 'claimed') return { status: 'failed', error: new Error('The Inbox claim is unavailable.') };
    claimed = true;
  }

  let value: T;
  try {
    value = await create();
  } catch (error) {
    if (claimed) await InboxService.releaseClaim(inboxItemId!).catch(() => false);
    return { status: 'failed', error };
  }

  let inboxMarked = true;
  if (claimed) {
    inboxMarked = await InboxService.completeAdd(inboxItemId!).catch(() => false);
  }
  return { status: 'created', value, inboxMarked };
}
