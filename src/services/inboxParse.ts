import type { RawInboxEvent } from 'expense-inbox';

/**
 * Pure notification-text -> expense parser.
 * Kept free of any react-native imports so it can be unit-tested with plain Node:
 *   node scripts/inboxParse.test.mjs
 */

export type InboxItem = {
  id: string;
  amount: number;
  payee: string;
  source: string; // friendly app name, e.g. "GPay"
  whenMs: number;
  rawTitle?: string;
  rawText?: string;
  status: 'pending' | 'added' | 'ignored';
};

export type ParsedExpenseDraft = Omit<InboxItem, 'status'>;

// ----------------------------------------------
// Notification source labels
// ----------------------------------------------
const SOURCE_LABELS: Record<string, string> = {
  'com.google.android.apps.nbu.paisa.user': 'GPay',
  'net.one97.paytm': 'Paytm',
  'com.phonepe.app': 'PhonePe',
  'in.org.npci.upiapp': 'BHIM',
  'com.amazon.mShop.android.shopping': 'Amazon Pay',
  'com.mobikwik_new': 'MobiKwik',
  'com.freecharge.android': 'Freecharge',
  'com.myairtelapp': 'Airtel',
  'com.hdfcbank.payzapp': 'PayZapp',
  'com.snapwork.hdfc': 'HDFC Bank',
  'com.csam.icici.bank.imobile': 'ICICI iMobile',
  'com.sbi.lotusintouch': 'YONO SBI',
  'com.axis.mobile': 'Axis Bank',
  'com.msf.kbank.mobile': 'Kotak 811',
  'com.google.android.apps.messaging': 'SMS',
  'com.samsung.android.messaging': 'SMS',
  'com.android.messaging': 'SMS',
  'com.android.mms': 'SMS',
  'com.google.android.gm': 'Gmail',
  'gmail': 'Gmail',
};

// ----------------------------------------------
// Classification
// ----------------------------------------------
// Non-transactional outcomes — drop immediately.
const IGNORE_RE = /\b(failed|declined|reversed|reversal|cancelled|unsuccessful)\b/i;
// Money OUT of your account. If this matches, you spent money — even if the text
// also says the *payee* was "credited" (ICICI style), so debit is checked first.
// Money OUT of your account. If this matches, you spent money — even if the text
// also says the *payee* was "credited" (ICICI style), so debit is checked first.
// "was/has been used for" covers card phrasing (HSBC): "card xx1234 was used for INR 500 at MERCHANT".
const DEBIT_RE = /\b(debited?|paid|payment|spent|sent|purchase|transferred|withdrawn|charged)\b|\b(?:was|has been|been) used for\b/i;
// Money INTO your account (checked only when no debit verb is present).
const ACCOUNT_CREDIT_RE =
  /a\/?c\s*[x*]*\d*\s+(?:is\s+)?credited|credited\s+(?:to|in(?:to)?|with)\s+(?:your\s+|rs|₹|inr)/i;

const AMOUNT_RE = /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i;

// Payee extraction, in order of specificity:
// 1. ICICI:  "...; JOHN DOE credited."
const SEMI_CREDIT_PAYEE_RE = /;\s*([A-Za-z][A-Za-z0-9 '&.-]{1,40}?)\s+credited\b/i;
// 2. Card spends (SMS/email): "spent on ... card xx1111 at UPI/FLIPKART PAYMENTS on 10-10-2026"
const CARD_SPEND_PAYEE_RE = /\bat\s+([A-Z0-9][A-Za-z0-9 .&'/()-]{1,45}?)(?:\s+(?:on|dated|via|at)\b|[.,\s]*$)/;
// 3. "...to VPA name@okhdfc..."
const VPA_RE = /(?:vpa|upi)\s+([a-z0-9.+-]+@[a-z]+)/i;
// 4. "...to Zepto / towards SWIGGY"
const PAYEE_RE =
  /\b(?:to|towards)\s+([A-Za-z0-9][A-Za-z0-9 .&'()_-]{1,40}?)(?:\s+(?:via|using|on|upi|ref|txn|utr|for|from|a\/c|ac\b|successfully|success|done|through)\b|[.,\s]*$)/i;

function parseAmount(haystack: string): number | null {
  const m = haystack.match(AMOUNT_RE);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(value) || value <= 0 || value > 10_000_000) return null;
  return value;
}

function isBadPayee(candidate: string): boolean {
  // Must contain at least one letter — kills timestamps ("03") and pure numbers.
  if (!/[a-zA-Z]/.test(candidate)) return true;
  // Dispute/reference numbers ("to 9215676766") and account words are not payees.
  if (/^\d{4,}$/.test(candidate)) return true;
  if (/\b(a\/c|account|your)\b/i.test(candidate)) return true;
  return candidate.length < 2;
}

function parsePayee(haystack: string): string {
  const semi = haystack.match(SEMI_CREDIT_PAYEE_RE);
  if (semi && !isBadPayee(semi[1].trim())) return semi[1].trim();
  const card = haystack.match(CARD_SPEND_PAYEE_RE);
  if (card && !isBadPayee(card[1].trim())) return card[1].trim();
  const vpa = haystack.match(VPA_RE);
  if (vpa) return vpa[1];
  const to = haystack.match(PAYEE_RE);
  if (to) {
    const cleaned = to[1].trim().replace(/[.,\s]+$/, '');
    if (!isBadPayee(cleaned)) return cleaned;
  }
  return 'UPI Payment';
}

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

export function parseEventToExpense(evt: RawInboxEvent): ParsedExpenseDraft | null {
  const haystack = [evt.title ?? '', evt.text ?? ''].join(' ').replace(/\s+/g, ' ').trim();
  if (!haystack) return null;

  if (IGNORE_RE.test(haystack)) return null;
  const isDebit = DEBIT_RE.test(haystack);
  if (!isDebit) {
    // Incoming money or unrelated — inbox only tracks expenses for now.
    return null;
  }
  // Debit wording must win over incidental "credited" (payee side). An explicit
  // account-credit message without a debit verb is skipped above already.
  if (ACCOUNT_CREDIT_RE.test(haystack) && !/\bdebited?\b/i.test(haystack)) {
    // e.g. "credited with cashback" that also mentions "paid" somewhere incidental
    if (!/\bpaid\b|\bsent\b|\bspent\b|\bpayment\b/i.test(haystack)) return null;
  }

  const amount = parseAmount(haystack);
  if (amount === null) return null;

  const payee = parsePayee(haystack);
  const id = fnv1a(`${evt.packageName}|${Math.round(evt.postTime / 60000)}|${amount}|${payee.toLowerCase()}`);
  return {
    id,
    amount,
    payee,
    source: SOURCE_LABELS[evt.packageName] ?? 'Bank',
    whenMs: evt.postTime,
    rawTitle: evt.title ?? undefined,
    rawText: evt.text ?? undefined,
  };
}

// ----------------------------------------------
// Email body decoding helpers (pure, testable)
// ----------------------------------------------

/** Decode base64url-encoded bytes to a UTF-8 string (Gmail REST format). */
export function base64UrlToUtf8(data: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const str = data.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const bytes: number[] = [];
  let bs = 0;
  let bc = 0;
  for (let idx = 0; idx < str.length; idx++) {
    const c = chars.indexOf(str.charAt(idx));
    if (c === -1) continue;
    bs = bc % 4 ? bs * 64 + c : c;
    if (bc++ % 4) bytes.push(255 & (bs >> ((-2 * bc) & 6)));
  }
  // UTF-8 decode
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b1 = bytes[i];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 < 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if (b1 < 0xf0 && i + 2 < bytes.length) {
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
    } else if (i + 3 < bytes.length) {
      // 4-byte (emoji etc.) -> surrogate pair
      const cp = ((b1 & 0x07) << 18) | ((bytes[++i] & 0x3f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f);
      out += String.fromCharCode(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
    }
  }
  return out;
}

/** Crude HTML to text: keeps line structure, strips tags, unescapes common entities. */
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&#8381;|&#x20b9;/gi, '₹')
    .replace(/[ \t]+/g, ' ')
    .trim();
}
