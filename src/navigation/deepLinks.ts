/**
 * Pure parsing for moneymate:// deep links and notification payloads, so the
 * routing rules can be unit-tested without React Navigation.
 */

export type DeepLinkTarget =
  | { type: 'add-expense' }
  | { type: 'group'; groupId: string }
  | { type: 'saved' };

/**
 * moneymate://add-expense   -> first active group with the add-expense modal
 * moneymate://group/<id>    -> that group (subject to the membership check in GroupScreen)
 * moneymate://saved         -> Saved Instead tab with the add modal
 * Anything else             -> null (ignored)
 */
export function parseDeepLink(url: string | null | undefined): DeepLinkTarget | null {
  if (!url || typeof url !== 'string') return null;
  const routeUrl = url.replace('moneymate://', '');
  const [path] = routeUrl.split('?');

  if (path === 'add-expense') return { type: 'add-expense' };
  if (path === 'saved') return { type: 'saved' };
  if (path.startsWith('group/')) {
    const groupId = path.split('/')[1];
    return groupId ? { type: 'group', groupId } : null;
  }
  return null;
}

/** Group id carried by a push notification's data payload, if any. */
export function groupIdFromNotification(data: unknown): string | null {
  const groupId = (data as any)?.groupId;
  return typeof groupId === 'string' && groupId.trim() !== '' ? groupId : null;
}

/**
 * Holds at most one navigation that was requested before the navigation
 * container was ready. Each entry is tagged with the user it was requested
 * for and only runs if that user is still the signed-in user, so a link or
 * notification for one identity can never open a screen for another.
 */
export class PendingNavigation {
  private pending: { ownerId: string; action: () => void } | null = null;

  /** Runs `action` now if ready, otherwise queues it (replacing any older entry). */
  request(ownerId: string, action: () => void, isReady: boolean): void {
    if (isReady) {
      this.pending = null;
      action();
    } else {
      this.pending = { ownerId, action };
    }
  }

  /** Runs the queued action if it belongs to `currentUserId`; always empties the queue. */
  flush(currentUserId: string | null | undefined): boolean {
    const entry = this.pending;
    this.pending = null;
    if (!entry || !currentUserId || entry.ownerId !== currentUserId) return false;
    entry.action();
    return true;
  }

  /** Drops anything queued (sign-out, user switch, unmount). */
  clear(): void {
    this.pending = null;
  }

  get hasPending(): boolean {
    return this.pending !== null;
  }
}
