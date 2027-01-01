/**
 * HTTPS invitation links (#44).
 *
 * WhatsApp and other chat apps only make http(s) links tappable, and Chrome
 * never opens a custom scheme typed into its address bar, so a shared
 * `moneymateapp://invite/<token>` reached nobody. When the build sets
 * EXPO_PUBLIC_INVITE_LINK_HOST, invitations are shared as
 *
 *   https://<host>/invite/<token>
 *
 * which Android opens in MoneyMate through a verified App Link (see
 * app.config.js and docs/INVITE_LINKS.md). Without the app, Firebase Hosting
 * redirects the link to Google Play with the token in the install referrer, and
 * the first launch reads it back (installReferrer.ts). Links shared earlier as
 * `https://<host>/invite#<token>` still open. Without the variable nothing changes.
 *
 * Kept free of React Native imports so it can be tested in plain Node and
 * required by app.config.js.
 */

const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** A bare lower-case hostname, or null when unset. Throws on anything else (a scheme, path, port or typo). */
export function normalizeInviteHost(raw: string | null | undefined): string | null {
  const value = raw?.trim().toLowerCase();
  if (!value) return null;
  if (!HOST_RE.test(value)) {
    throw new Error(`EXPO_PUBLIC_INVITE_LINK_HOST must be a hostname such as invite.example.com, not "${raw}".`);
  }
  return value;
}

/** The host this build shares invitations on, or null to keep custom-scheme links. */
export const INVITE_LINK_HOST = normalizeInviteHost(process.env.EXPO_PUBLIC_INVITE_LINK_HOST);

export function httpsInviteLink(token: string, host: string): string {
  return `https://${host}/invite/${token}`;
}

/**
 * The token of `https://<host>/invite/<token>`, or of the earlier
 * `https://<host>/invite#<token>`, on exactly this host; else null.
 */
export function tokenFromHttpsInvite(url: string, host: string | null): string | null {
  if (!host) return null;
  const match = /^https:\/\/([^/?#@:]+)\/invite(?:\/([^?#/]+)\/?|\/?#([^?#/]+))$/i.exec(url);
  const token = match?.[2] ?? match?.[3];
  if (!match || match[1].toLowerCase() !== host || !token || !TOKEN_RE.test(token)) return null;
  return token;
}

/**
 * The token in a Google Play install referrer. The hosting redirect sends
 * `referrer=invite%3D<token>`, which Play returns as `invite=<token>`, possibly
 * with other parameters, or still encoded. Anything else is null.
 */
export function tokenFromInstallReferrer(referrer: string | null | undefined): string | null {
  if (typeof referrer !== 'string' || referrer.length > 2000) return null;
  for (const text of [referrer, safeDecode(referrer)]) {
    for (const pair of (text ?? '').split('&')) {
      const [key, value] = pair.split('=');
      if (key === 'invite' && value !== undefined && TOKEN_RE.test(value)) return value;
    }
  }
  return null;
}

function safeDecode(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

/** The link to put in a shared invitation: HTTPS when this build has an invite host. */
export function shareableInviteLink(link: string, token: string | null, host: string | null = INVITE_LINK_HOST): string {
  return host && token && TOKEN_RE.test(token) ? httpsInviteLink(token, host) : link;
}
