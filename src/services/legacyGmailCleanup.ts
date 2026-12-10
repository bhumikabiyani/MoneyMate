/**
 * One-time cleanup for the removed Gmail API integration.
 *
 * Earlier versions could store a Google OAuth token (gmail.readonly scope) and a
 * list of already-imported message ids in SecureStore. That code is gone, so the
 * token is now an unused credential on the device. This module:
 *   1. revokes the token at Google (so the grant disappears from the user's
 *      Google Account, not just from this phone), then
 *   2. deletes exactly the two legacy keys below, and nothing else.
 *
 * If revocation can't reach Google (offline, server error) the token is kept and
 * the cleanup is retried on a later app start, up to MAX_ATTEMPTS; after that
 * the local copy is deleted anyway and the user can still remove the access at
 * https://myaccount.google.com/permissions.
 *
 * Pure (storage and network are injected) so it can be unit-tested in Node.
 * The token value is never logged.
 */

export const LEGACY_GMAIL_KEYS = {
  tokens: 'gmail.tokens.v1',
  seenMessageIds: 'gmail.seen.v1',
  cleanupAttempts: 'gmail.cleanup.attempts.v1',
} as const;

export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const MAX_ATTEMPTS = 5;
const DEFAULT_REVOKE_TIMEOUT_MS = 8000;

export interface CleanupDeps {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: unknown }) => Promise<{ ok: boolean; status: number }>;
  /** Hard limit for the revoke request (default 8s). Exposed for tests. */
  revokeTimeoutMs?: number;
}

export type CleanupOutcome =
  | 'nothing-to-clean'
  | 'revoked-and-deleted'
  | 'deleted-already-invalid'
  | 'deleted-unreadable'
  | 'deleted-after-max-attempts'
  | 'retry-later';

async function deleteAll(deps: CleanupDeps): Promise<void> {
  for (const key of Object.values(LEGACY_GMAIL_KEYS)) {
    try {
      await deps.deleteItem(key);
    } catch {
      // Missing key or storage hiccup: nothing else to do
    }
  }
}

function extractToken(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw);
    // A refresh token revokes the whole grant; fall back to the access token
    const token = parsed?.refreshToken || parsed?.accessToken;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

/**
 * Never rejects: any unexpected failure resolves to 'retry-later' so app startup
 * can never be affected (the caller does not await it either).
 */
export async function purgeLegacyGmailData(deps: CleanupDeps): Promise<CleanupOutcome> {
  try {
    return await purge(deps);
  } catch {
    return 'retry-later';
  }
}

async function purge(deps: CleanupDeps): Promise<CleanupOutcome> {
  const raw = await deps.getItem(LEGACY_GMAIL_KEYS.tokens).catch(() => null);
  if (!raw) {
    // No credential; drop the (non-sensitive) seen-id list if it is still there
    const seen = await deps.getItem(LEGACY_GMAIL_KEYS.seenMessageIds).catch(() => null);
    if (seen) {
      await deleteAll(deps);
    }
    return 'nothing-to-clean';
  }

  const token = extractToken(raw);
  if (!token) {
    await deleteAll(deps);
    return 'deleted-unreadable';
  }

  let status: number | null = null;
  const timeoutMs = deps.revokeTimeoutMs ?? DEFAULT_REVOKE_TIMEOUT_MS;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    // Hard timeout via race: resolves even if the fetch implementation ignores the abort signal
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('revoke timeout'));
      }, timeoutMs);
    });
    const res = await Promise.race([
      deps.fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `token=${encodeURIComponent(token)}`,
        signal: controller?.signal,
      }),
      timeout,
    ]);
    status = res.status;
    if (res.ok) {
      await deleteAll(deps);
      return 'revoked-and-deleted';
    }
  } catch {
    status = null; // network error / timeout
  } finally {
    if (timer) clearTimeout(timer);
  }

  // 400 = invalid_token: already expired or revoked, so nothing left to revoke
  if (status === 400) {
    await deleteAll(deps);
    return 'deleted-already-invalid';
  }

  // Offline, timeout or a server error: keep the token and retry later (bounded)
  const previous = Number(await deps.getItem(LEGACY_GMAIL_KEYS.cleanupAttempts).catch(() => null)) || 0;
  const attempts = previous + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await deleteAll(deps);
    return 'deleted-after-max-attempts';
  }
  await deps.setItem(LEGACY_GMAIL_KEYS.cleanupAttempts, String(attempts)).catch(() => {});
  return 'retry-later';
}
