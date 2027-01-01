import { sameInvite, validInviteToken, type InviteCredential } from '../services/invitations';
import { parseDeepLink } from './deepLinks';

export type PendingInviteIntent = { id: number; accountId: string | null; credential: InviteCredential };

/** Held in memory outside the keyed auth navigation trees. Never put a bearer invitation in navigation params. */
export function createInviteIntent() {
  let pending: PendingInviteIntent | null = null;
  let accountId: string | null = null;
  let revision = 0;
  let nextId = 0;
  const listeners = new Set<() => void>();

  function publish(value: PendingInviteIntent | null) {
    pending = value;
    for (const listener of listeners) listener();
  }

  function queue(credential: InviteCredential) {
    if (pending?.accountId === accountId && sameInvite(pending.credential, credential)) return;
    revision += 1;
    publish({ id: ++nextId, accountId, credential });
  }

  return {
    snapshot: () => pending,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setAccount(next: string | null) {
      if (accountId === next) return;
      const previous = accountId;
      accountId = next;
      if (previous !== null) {
        revision += 1;
        publish(null);
      } else if (pending) {
        publish({ ...pending, accountId: next });
      }
    },
    queue,
    receiveUrl(url: string | null | undefined, expectedRevision?: number) {
      if (expectedRevision !== undefined && expectedRevision !== revision) return;
      const link = parseDeepLink(url);
      if (link?.type === 'invite') queue({ token: link.token });
    },
    /** A token recovered after install. Ignored once a link arrived after `expectedRevision`. */
    receiveToken(token: string | null, expectedRevision?: number) {
      if (expectedRevision !== undefined && expectedRevision !== revision) return;
      if (token && validInviteToken(token)) queue({ token });
    },
    initialRevision: () => revision,
    dismiss(id: number) {
      if (pending?.id === id) {
        revision += 1;
        publish(null);
      }
    },
  };
}
