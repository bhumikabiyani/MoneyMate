import type { RawInboxEvent } from 'expense-inbox';

/**
 * Pure notification-text -> expense parser.
 * Kept free of any react-native imports so it can be unit-tested with plain Node:
 *   node scripts/inboxParse.test.mjs
 */

export type InboxStatus = 'pending' | 'adding' | 'added' | 'ignored';

export type InboxItem = {
  id: string;
  amount: number;
  payee: string;
  source: string; // friendly app name, e.g. "GPay"
  /** Android package that posted the notification (missing on items from older versions). */
  sourceKey?: string;
  whenMs: number;
  /** Shown to the user while pending; dropped once the item is added or ignored. */
  rawTitle?: string;
  rawText?: string;
  status: InboxStatus;
  /** Set while an expense is being created from this item ('adding'). */
  claimedAt?: number;
  /** Reference to a confirmed submission. Its financial payload lives in SecureStore. */
  submission?: { requestId: string; spaceId: string };
  /** Kept through a definitive rejection so a corrected payment still uses the same UUID. */
  expenseRequestId?: string;
  /** Other source packages already matched to this payment (cross-source de-dupe). */
  twinSources?: string[];
};

export type ParsedExpenseDraft = Omit<InboxItem, 'status' | 'claimedAt' | 'submission' | 'expenseRequestId' | 'twinSources'>;

/** Parsing looks at no more than this much text (must match the native capture policy). */
export const MAX_HAYSTACK_LEN = 2000;
/** Raw text kept locally for the "Original notification" view of a pending item. */
export const MAX_RAW_TEXT_LEN = 500;
export const MAX_RAW_TITLE_LEN = 120;

const clip = (value: string | null | undefined, max: number): string | undefined => {
  if (value == null) return undefined;
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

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
  // Items imported by the removed Gmail API sync may still be in a user's queue
  'gmail': 'Gmail',
};

// ----------------------------------------------
// Classification
// ----------------------------------------------
// Non-transactional outcomes — drop immediately.
const IGNORE_RE = /\b(failed|declined|reversed|reversal|cancelled|unsuccessful)\b/i;
// One-time passwords. A bank OTP often names the purchase it authorises
// ("OTP for purchase of INR 4,000 at AMAZON is 482913"), but nothing has been spent yet.
const OTP_WORD_RE = /\b(?:otp|one[- ]time (?:password|passcode)|verification code)\b/i;
// "OTP is 482913", "OTP: 482913", "use OTP 482913", "482913 is your OTP"
const OTP_CODE_RE =
  /\b(?:otp|one[- ]time (?:password|passcode)|verification code)\s*(?:is|:|-)?\s*\d{4,8}\b|\b\d{4,8}\s+is\s+(?:your|the)\s+(?:otp|one[- ]time (?:password|passcode)|verification code)\b/i;
const OTP_SENT_RE = /\b(?:otp|password|passcode|code)\s+(?:has\s+been\s+|is\s+|was\s+)?sent\b/gi;
// Wording that says money has already left the account. A real debit alert that ends
// with "Never share your OTP" still has one of these, an OTP request does not.
const COMPLETED_DEBIT_RE = /\b(?:debited|paid|spent|sent|transferred|withdrawn|charged)\b|\b(?:was|has been|been) used for\b/i;
// Money OUT of your account. If this matches, you spent money — even if the text
// also says the *payee* was "credited" (ICICI style), so debit is checked first.
// "was/has been used for" covers card phrasing (HSBC): "card xx1234 was used for INR 500 at MERCHANT".
const DEBIT_RE = /\b(debited?|paid|payment|spent|sent|purchase|transferred|withdrawn|charged)\b|\b(?:was|has been|been) used for\b/i;
// Money INTO your account (checked only when no debit verb is present).
const ACCOUNT_CREDIT_RE =
  /a\/?c\s*[x*]*\d*\s+(?:is\s+)?credited|credited\s+(?:to|in(?:to)?|with)\s+(?:your\s+|rs|₹|inr)/i;

const AMOUNT_RE = /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
// An amount that is a balance, limit or due rather than the payment itself:
// "Avl Bal: INR 803.00", "Available limit: INR 74686.58", "Amount due: INR 25313.42".
const BALANCE_BEFORE_RE =
  /\b(?:bal|balance|limit|due|outstanding)\b(?:\s+(?:as\s+)?on\s+[\w/:-]+)?(?:\s*(?:[:=.-]|is|of|now))*\s*$/i;
// "INR 803.00 is your available balance"
const BALANCE_AFTER_RE = /^\s*(?:is\s+)?(?:the\s+|your\s+)?(?:avl|avbl|available|avail|total|closing|current)\.?\s+(?:bal|balance|limit)\b/i;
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
  // The payment amount is the first one that isn't a balance, limit or due. Messages
  // put the balance before or after the debit, so the first amount isn't always it.
  let previousEnd = 0;
  for (const m of haystack.matchAll(AMOUNT_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const before = haystack.slice(Math.max(previousEnd, start - 40), start);
    const after = haystack.slice(end, end + 40);
    previousEnd = end;
    if (BALANCE_BEFORE_RE.test(before) || BALANCE_AFTER_RE.test(after)) continue;
    const value = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0 || value > 10_000_000) return null;
    return value;
  }
  return null;
}

/** An OTP or verification-code message, even one that mentions a purchase. */
function isOtpMessage(haystack: string): boolean {
  if (!OTP_WORD_RE.test(haystack)) return false;
  if (OTP_CODE_RE.test(haystack)) return true;
  // "OTP sent for your purchase" is about the code, not money that was sent.
  const withoutCodeSent = haystack.replace(OTP_SENT_RE, ' ');
  return !COMPLETED_DEBIT_RE.test(withoutCodeSent);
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
  const raw = [evt.title ?? '', evt.text ?? ''].join(' ').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  // Cap so multi-KB email footers/disclaimers can't slow the regexes or cause false matches
  const haystack = raw.length > MAX_HAYSTACK_LEN ? raw.slice(0, MAX_HAYSTACK_LEN) : raw;

  if (IGNORE_RE.test(haystack)) return null;
  if (isOtpMessage(haystack)) return null;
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
  // Identity of this one notification posting: the same event delivered twice
  // (e.g. re-sent after the app was killed mid-sync) gets the same id, while two
  // separate identical payments (different notification key or post time) don't.
  // (v1 ids bucketed by minute and merged identical payments made in one minute.)
  const id = fnv1a(`v2|${evt.packageName}|${evt.key ?? ''}|${evt.postTime}|${amount}|${payee.toLowerCase()}`);
  return {
    id,
    amount,
    payee,
    source: SOURCE_LABELS[evt.packageName] ?? 'Bank',
    sourceKey: evt.packageName,
    whenMs: evt.postTime,
    rawTitle: clip(evt.title, MAX_RAW_TITLE_LEN),
    rawText: clip(evt.text, MAX_RAW_TEXT_LEN),
  };
}
