/**
 * Faster expense entry: the amount keypad's editing rules, the quick amount
 * chips, and a category suggested from the title. Pure, so the form stays thin.
 */

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back';

/** Whole rupees allowed, matching financialInputs (below ₹10,000,000,000). */
const MAX_WHOLE_DIGITS = 10;

/**
 * The amount after one key: digits with at most one decimal point and two
 * decimals, no leading zeros, and never more whole digits than the form accepts.
 * A key that would make it invalid is ignored.
 */
export function pressKey(value: string, key: KeypadKey): string {
  if (key === 'back') return value.slice(0, -1);
  const [whole, decimals] = value.split('.');
  if (key === '.') {
    if (value.includes('.')) return value;
    return value === '' ? '0.' : `${value}.`;
  }
  if (decimals !== undefined) return decimals.length >= 2 ? value : value + key;
  if (whole === '0') return key;
  if (whole.length >= MAX_WHOLE_DIGITS) return value;
  return value + key;
}

/** "1200.00" → "1200", "12.50" → "12.5": how a chip's amount is typed into the field. */
export function amountText(amount: number): string {
  return (Math.round(amount * 100) / 100).toString();
}

const STANDARD = [100, 200, 500, 1000];

/**
 * The chips above the keypad: up to two of the most recent distinct amounts
 * (newest first, from what's already listed in the space), then the standard
 * ones not already shown. Five at most.
 */
export function quickAmounts(recentNewestFirst: readonly number[], max = 5, standard: readonly number[] = STANDARD): { amount: number; recent: boolean }[] {
  const chips: { amount: number; recent: boolean }[] = [];
  const seen = new Set<number>();
  for (const amount of recentNewestFirst) {
    const paise = Math.round(amount * 100);
    if (paise <= 0 || seen.has(paise)) continue;
    seen.add(paise);
    chips.push({ amount: paise / 100, recent: true });
    if (chips.length === 2) break;
  }
  for (const amount of standard) {
    if (chips.length >= max) break;
    if (!seen.has(amount * 100)) chips.push({ amount, recent: false });
  }
  return chips;
}

/** Words that point to a built-in category. Checked against whole words of the title. */
const KEYWORDS: [categoryId: string, words: RegExp][] = [
  ['online_grocery', /\b(blinkit|zepto|instamart|bigbasket|bb ?now|jiomart|dunzo)\b/],
  ['offline_grocery', /\b(dmart|d-mart|grocer(y|ies)|kirana|vegetables?|veggies|fruits?|milk|reliance fresh|more supermarket)\b/],
  ['food', /\b(swiggy|zomato|lunch|dinner|breakfast|brunch|restaurant|pizza|burger|biryani|cafe|coffee|chai|tea|snacks?|dominos|kfc|mcdonalds|starbucks|food)\b/],
  ['travel', /\b(uber|ola|rapido|cab|taxi|auto|metro|bus|train|irctc|flight|airport|petrol|diesel|fuel|toll|parking|travel|trip)\b/],
  ['shopping', /\b(amazon|flipkart|myntra|ajio|nykaa|meesho|clothes|shoes|shopping|mall)\b/],
  ['bills', /\b(electricity|wifi|wi-fi|internet|broadband|recharge|mobile bill|phone bill|gas bill|water bill|bill|dth|postpaid)\b/],
  ['entertainment', /\b(netflix|prime video|hotstar|spotify|youtube premium|movies?|cinema|pvr|inox|concert|bookmyshow|games?)\b/],
  ['health', /\b(pharmacy|medicines?|medical|doctor|hospital|clinic|chemist|apollo|1mg|pharmeasy|gym|dentist|lab test)\b/],
  ['home', /\b(rent|maid|cook|cleaning|furniture|repair|plumber|electrician|maintenance|society)\b/],
];

const normalise = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

export type Suggestion = { categoryId: string; reason: 'history' | 'keyword' };

/**
 * A category for the title typed so far: first a past expense in this space with
 * the same title, or one starting with it (three letters or more); then a known
 * word. Only categories offered in the form count.
 */
export function suggestCategory(title: string, pastNewestFirst: readonly { title: string; category_id: string }[],
  available: readonly { id: string }[]): Suggestion | null {
  const typed = normalise(title);
  if (typed.length < 3) return null;
  const offered = new Set(available.map(({ id }) => id));
  const past = pastNewestFirst.filter((row) => offered.has(row.category_id));
  const exact = past.find((row) => normalise(row.title) === typed);
  const prefix = exact ?? past.find((row) => normalise(row.title).startsWith(typed));
  if (prefix) return { categoryId: prefix.category_id, reason: 'history' };
  const keyword = KEYWORDS.find(([id, words]) => offered.has(id) && words.test(typed));
  return keyword ? { categoryId: keyword[0], reason: 'keyword' } : null;
}

/**
 * An amount as typed, with Indian digit grouping on the whole part (2428.25 →
 * 2,428.25; 100000 → 1,00,000) for display. Done on the digits as text, so no
 * length or precision is lost. Anything that isn't plain digits (with an
 * optional decimal part) is shown exactly as typed.
 */
export function groupDigits(value: string): string {
  const match = /^(\d+)(\.\d*)?$/.exec(value);
  if (!match) return value;
  const [, whole, decimals = ''] = match;
  if (whole.length <= 3) return value;
  const head = whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',');
  return `${head},${whole.slice(-3)}${decimals}`;
}

/** What a grouped amount field holds: the same text without the grouping commas. */
export const ungroupDigits = (text: string) => text.replace(/,/g, '');
