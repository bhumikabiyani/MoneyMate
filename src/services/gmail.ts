import * as AuthSession from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import * as SecureStore from 'expo-secure-store';
import { parseEventToExpense, ParsedExpenseDraft, base64UrlToUtf8, htmlToText } from './inboxParse';

/**
 * Gmail source for the Expense Inbox.
 * Read-only OAuth (gmail.readonly). Searches recent mail from known bank alert
 * senders, decodes bodies, and runs the shared inbox parser.
 */

// User supplies this via .env after creating an Android OAuth client in GCP.
const CLIENT_ID = process.env.EXPO_PUBLIC_GMAIL_ANDROID_CLIENT_ID || '';
const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];

const TOKEN_KEY = 'gmail.tokens.v1';
const SEEN_KEY = 'gmail.seen.v1';
const MAX_SEEN = 300;
const FETCH_WINDOW_DAYS = 14;
const MAX_MESSAGES_PER_SYNC = 15;

// Bank alert senders worth scanning (matched against From: address).
const BANK_QUERY =
  'newer_than:' +
  FETCH_WINDOW_DAYS +
  'd (from:icicibank.com OR from:hdfcbank.net OR from:axisbank.com OR from:sbicard.com OR from:sbi.co.in OR from:kotak.com OR from:yesbank.in OR from:idfcfirstbank.com OR from:aubank.in OR from:hsbc.co.in OR from:hsbc.bank.in) (debited OR debit OR spent OR "txn" OR "used for")';

WebBrowser.maybeCompleteAuthSession();

type StoredTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAtMs: number;
};

let discoveryPromise: Promise<AuthSession.DiscoveryDocument> | null = null;
function getDiscovery() {
  if (!discoveryPromise) {
    discoveryPromise = AuthSession.fetchDiscoveryAsync('https://accounts.google.com');
  }
  return discoveryPromise;
}

async function loadTokens(): Promise<StoredTokens | null> {
  try {
    const raw = await SecureStore.getItemAsync(TOKEN_KEY);
    return raw ? (JSON.parse(raw) as StoredTokens) : null;
  } catch {
    return null;
  }
}

async function saveTokens(t: StoredTokens): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify(t)).catch(() => {});
}

async function loadSeen(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(SEEN_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

async function saveSeen(ids: string[]): Promise<void> {
  await SecureStore.setItemAsync(SEEN_KEY, JSON.stringify(ids.slice(-MAX_SEEN))).catch(() => {});
}

// ----------------------------------------------
// Gmail REST helpers (no SDK needed)
// ----------------------------------------------
async function gmailGet(token: string, path: string): Promise<any> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Gmail API ${res.status}`);
  return res.json();
}

function headerValue(headers: any[] | undefined, name: string): string {
  const h = (headers ?? []).find((x) => x?.name?.toLowerCase() === name.toLowerCase());
  return h?.value ?? '';
}

function extractBodyText(payload: any): string {
  // Prefer text/plain parts; fall back to stripped text/html; then the main body.
  const queue: any[] = [];
  if (payload?.parts) queue.push(...payload.parts);
  while (queue.length) {
    const part = queue.shift();
    if (!part) continue;
    if (part.mimeType === 'text/plain' && part.body?.data) {
      return base64UrlToUtf8(part.body.data);
    }
    if (part.parts) queue.push(...part.parts);
  }
  // Second pass for html
  const htmlQueue: any[] = payload?.parts ? [...payload.parts] : [];
  while (htmlQueue.length) {
    const part = htmlQueue.shift();
    if (!part) continue;
    if (part.mimeType === 'text/html' && part.body?.data) {
      return htmlToText(base64UrlToUtf8(part.body.data));
    }
    if (part.parts) htmlQueue.push(...part.parts);
  }
  if (payload?.body?.data) return base64UrlToUtf8(payload.body.data);
  return '';
}

export const GmailService = {
  isConfigured(): boolean {
    return CLIENT_ID.trim() !== '';
  },

  async isConnected(): Promise<boolean> {
    return (await loadTokens()) !== null;
  },

  /** Interactive Google sign-in. Resolves true when tokens were stored. */
  async connect(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const clientShort = CLIENT_ID.replace(/\.apps\.googleusercontent\.com$/, '');
    const redirectUri = `com.googleusercontent.apps.${clientShort}:/oauth`;
    const discovery = await getDiscovery();

    const request = new AuthSession.AuthRequest({
      clientId: CLIENT_ID,
      redirectUri,
      scopes: SCOPES,
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
      extraParams: { access_type: 'offline', prompt: 'consent' },
    });
    const result = await request.promptAsync(discovery);
    if (result.type !== 'success' || !result.params.code) return false;

    const tokenResponse = await AuthSession.exchangeCodeAsync(
      {
        clientId: CLIENT_ID,
        code: result.params.code,
        redirectUri,
        extraParams: { code_verifier: (request as any).codeVerifier ?? '' },
      },
      discovery
    );
    const expiresAtMs = Date.now() + (tokenResponse.expiresIn ? tokenResponse.expiresIn * 1000 : 3600 * 1000);
    await saveTokens({
      accessToken: tokenResponse.accessToken,
      refreshToken: tokenResponse.refreshToken,
      expiresAtMs,
    });
    return true;
  },

  async disconnect(): Promise<void> {
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
  },

  async getValidAccessToken(): Promise<string | null> {
    const stored = await loadTokens();
    if (!stored) return null;
    // 2-minute early-refresh margin
    if (stored.expiresAtMs - 2 * 60 * 1000 > Date.now()) return stored.accessToken;
    if (!stored.refreshToken) return null;
    try {
      const discovery = await getDiscovery();
      const refreshed = await AuthSession.refreshAsync(
        { clientId: CLIENT_ID, refreshToken: stored.refreshToken },
        discovery
      );
      const next: StoredTokens = {
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken ?? stored.refreshToken,
        expiresAtMs: Date.now() + (refreshed.expiresIn ? refreshed.expiresIn * 1000 : 3600 * 1000),
      };
      await saveTokens(next);
      return next.accessToken;
    } catch (e) {
      console.warn('Gmail token refresh failed:', e);
      return null;
    }
  },

  /**
   * Poll recent bank-alert mail and return parsed expense drafts.
   * Messages are marked seen regardless of parse outcome, so promos aren't retried.
   */
  async fetchNewExpenses(): Promise<ParsedExpenseDraft[]> {
    if (!this.isConfigured()) return [];
    const token = await this.getValidAccessToken();
    if (!token) return [];

    const list = await gmailGet(
      token,
      `messages?q=${encodeURIComponent(BANK_QUERY)}&maxResults=${MAX_MESSAGES_PER_SYNC}`
    );
    const ids: string[] = (list?.messages ?? []).map((m: any) => m.id).filter(Boolean);
    if (ids.length === 0) return [];

    const seen = new Set(await loadSeen());
    const drafts: ParsedExpenseDraft[] = [];
    const newSeen: string[] = [];

    for (const id of ids) {
      if (seen.has(id)) continue;
      newSeen.push(id);
      try {
        const msg = await gmailGet(token, `messages/${id}?format=full`);
        const subject = headerValue(msg?.payload?.headers, 'Subject');
        const bodyText = extractBodyText(msg?.payload) || msg?.snippet || '';
        const postTime = Number(msg?.internalDate ?? Date.now());
        const parsed = parseEventToExpense({
          key: `gmail:${id}`,
          packageName: 'gmail',
          title: subject,
          text: bodyText,
          postTime,
        });
        if (parsed) drafts.push(parsed);
      } catch (e) {
        console.warn('Gmail message parse failed:', e);
      }
    }

    if (newSeen.length > 0) await saveSeen([...seen, ...newSeen]);
    return drafts;
  },
};
