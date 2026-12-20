import { validInviteToken } from '../services/invitations';
import { INVITE_LINK_HOST, tokenFromHttpsInvite } from './inviteLinks';

/**
 * Pure parsing for MoneyMate deep links and notification payloads, so the
 * routing rules can be unit-tested without React Navigation.
 */

/**
 * URL scheme registered for this app (must equal `expo.scheme` in app.json;
 * a test enforces this). Deliberately different from `moneymate://`, which the
 * private finance-management app uses, so the two apps never intercept each
 * other's links.
 */
export const APP_SCHEME = 'moneymateapp';

/** Builds a deep link for this app, e.g. appLink('group/abc'). */
export function appLink(path: string): string {
  return `${APP_SCHEME}://${path.replace(/^\/+/, '')}`;
}

export type DeepLinkTarget =
  | { type: 'add-expense' }
  | { type: 'group'; groupId: string }
  | { type: 'saved' }
  | { type: 'invite'; token: string };

/**
 * <scheme>://add-expense   -> first active group with the add-expense modal
 * <scheme>://group/<id>    -> that group (subject to the membership check in GroupScreen)
 * <scheme>://invite/<token> -> invitation preview after sign-in and onboarding
 * <scheme>://saved         -> Saved Instead tab with the add modal
 * https://<invite host>/invite#<token> -> the same invitation preview (#44), only
 *   on the host this build was configured with
 * Anything else (other schemes included) -> null (ignored)
 */
export function parseDeepLink(url: string | null | undefined, inviteHost: string | null = INVITE_LINK_HOST): DeepLinkTarget | null {
  if (!url || typeof url !== 'string') return null;
  const httpsToken = tokenFromHttpsInvite(url, inviteHost);
  if (httpsToken) return { type: 'invite', token: httpsToken };
  const prefix = `${APP_SCHEME}://`;
  if (!url.toLowerCase().startsWith(prefix)) return null;
  const route = url.slice(prefix.length);
  if (route.startsWith('invite/')) {
    const token = route.slice('invite/'.length);
    return validInviteToken(token) ? { type: 'invite', token } : null;
  }
  const routeUrl = route.replace(/^\/+/, ''); // also accepts scheme:///path
  const [path] = routeUrl.split(/[?#]/);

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
