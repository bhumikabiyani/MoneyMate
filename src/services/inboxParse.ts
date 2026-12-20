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
// "Your card will be charged", "to be paid": money that hasn't moved yet.
const FUTURE_DEBIT_RE =
  /\b(?:will|to|shall|would|may|can)\s+(?:be\s+)?(?:debited|charged|paid|deducted|transferred|sent|spent|withdrawn)\b/gi;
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
// What an amount is, judged by the clause it sits in:
// - a balance or limit ("Avl Bal in A/c XX1234: Rs 803.00", "Available limit: INR 74686.58")
//   is never the payment;
// - a due or outstanding amount ("EMI due of Rs 5000 has been debited") often is, so it is
//   used only when the message has no plain payment amount;
// - anything else is a payment, and the first one wins.
const BALANCE_WORD_RE = /\b(?:bal|balance|limit)\b/gi;
const DUE_WORD_RE = /\b(?:due|dues|outstanding)\b/i;
// "Minimum balance charge", "Penalty for low balance": a charge, not a balance.
const CHARGE_WORD_RE = /\b(?:charges?|fees?|penalty|penal)\b/i;
// Reminders and upcoming debits ("will be debited on 22-12-26 for NETFLIX autopay"):
// nothing has moved yet, unless the message also confirms a debit.
const REMINDER_RE = /\breminder\b|\b(?:is|are|falls?) due\b|\bdue (?:on|by|date)\b/i;
const FUTURE_DEBIT_TEST_RE = new RegExp(FUTURE_DEBIT_RE.source, 'i');
// What confirms a payment in its own sentence, beyond the debit verbs.
const CONFIRMED_RE = /\b(?:successful(?:ly)?|success|completed|approved|done)\b/i;
// "Avl Bal", "Available balance", "Closing bal": always a balance, even "after charges".
const AVAILABLE_BALANCE_RE = /\b(?:avl|avbl|available|avail|closing|current|total)\.?\s+(?:bal|balance|limit)\b/i;
// "INR 803.00 is your available balance"
const BALANCE_AFTER_RE = /^\s*(?:is\s+)?(?:the\s+|your\s+)?(?:avl|avbl|available|avail|total|closing|current)\.?\s+(?:bal|balance|limit)\b/i;
// A sentence ends at ".", ";" or "!" before a space, except after abbreviations ("Avl Bal. Rs 803").
const CLAUSE_END_RE = /[.;!](?=\s)/g;
const ABBREVIATION_RE = /\b(?:bal|avl|avbl|avail|rs|no|ac|a\/c|acct|txn|ref|amt|info)\.$/i;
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

/** Where each sentence of `text` ends (".", ";" or "!" before a space, not after an abbreviation). */
function clauseEnds(text: string): number[] {
  const ends: number[] = [];
  for (const m of text.matchAll(CLAUSE_END_RE)) {
    const end = (m.index ?? 0) + 1;
    if (!ABBREVIATION_RE.test(text.slice(0, end))) ends.push(end);
  }
  return ends;
}

/** The part of `text` after its last sentence end. */
const lastClause = (text: string) => text.slice(clauseEnds(text).at(-1) ?? 0);
/** The part of `text` before its first sentence end. */
const firstClause = (text: string) => text.slice(0, clauseEnds(text)[0] ?? text.length);

type AmountKind = 'payment' | 'due' | 'balance' | 'upcoming';

/** Its sentence says the money has moved: debited, paid, "successful", "approved"... */
function confirmed(sentence: string): boolean {
  const settled = sentence.replace(FUTURE_DEBIT_RE, ' ');
  return COMPLETED_DEBIT_RE.test(settled) || CONFIRMED_RE.test(settled);
}

/** `before` is the amount's sentence up to it, `after` the rest of that sentence. */
function amountKind(before: string, after: string): AmountKind {
  const sentence = before + after;
  // A reminder or upcoming debit ("Rs 499 will be debited on 22-12-26", "total due Rs 5000
  // by 25-12-26") rules out only the amounts in its own sentence, and not when that
  // sentence confirms the payment ("bill due on 20-12-26 was successful").
  if ((FUTURE_DEBIT_TEST_RE.test(sentence) || REMINDER_RE.test(sentence)) && !confirmed(sentence)) return 'upcoming';
  // A balance word, unless a debit verb follows it ("balance ... debited by Rs 54") or
  // the amount is a charge for the balance ("Minimum balance charge of Rs 250"). An
  // available or closing balance stays a balance even "after charges".
  let balanceAt = -1;
  for (const m of before.matchAll(BALANCE_WORD_RE)) balanceAt = m.index ?? -1;
  if (balanceAt >= 0 && !DEBIT_RE.test(before.slice(balanceAt)) &&
      (AVAILABLE_BALANCE_RE.test(before) || !CHARGE_WORD_RE.test(before))) return 'balance';
  if (!DUE_WORD_RE.test(before)) return 'payment';
  // "EMI due of Rs 5000 has been debited": a due amount its own sentence says was paid.
  return confirmed(sentence) ? 'payment' : 'due';
}

function parseAmount(haystack: string): number | null {
  // The first payment amount, else the first due amount. Balances never count: messages
  // put them before or after the debit, so the first amount isn't always the payment.
  let clauseStart = 0;
  let due: number | null = null;
  for (const m of haystack.matchAll(AMOUNT_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const after = BALANCE_AFTER_RE.exec(haystack.slice(end, end + 60));
    const kind = after ? 'balance'
      : amountKind(lastClause(haystack.slice(clauseStart, start)), firstClause(haystack.slice(end)));
    // Wording after an amount that describes it ("is your available balance") isn't
    // part of the next amount's clause.
    clauseStart = end + (after?.[0].length ?? 0);
    if (kind === 'balance' || kind === 'upcoming') continue;
    const value = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0 || value > 10_000_000) return null;
    if (kind === 'payment') return value;
    due ??= value;
  }
  return due;
}

/** An OTP or verification-code message, even one that mentions a purchase. */
function isOtpMessage(haystack: string): boolean {
  if (!OTP_WORD_RE.test(haystack)) return false;
  if (OTP_CODE_RE.test(haystack)) return true;
  // "OTP sent for your purchase" is about the code, not money that was sent.
  // Neither is money that "will be charged" or is "to be paid".
  const settled = haystack.replace(OTP_SENT_RE, ' ').replace(FUTURE_DEBIT_RE, ' ');
  return !COMPLETED_DEBIT_RE.test(settled);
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
