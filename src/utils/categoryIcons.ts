/** Icons offered for a new category, and the word each one is suggested for. */
const suggestions: [icon: string, words: RegExp][] = [
  ['🧹', /clean|maid|laundry|wash/], ['⛽', /fuel|petrol|diesel|gas/], ['🍱', /lunch|office food|tiffin|dinner|meal/],
  ['☕', /coffee|tea|chai|cafe|snack/], ['🐾', /pet|dog|cat\b|vet/], ['🎓', /school|college|course|fee|tuition|stud/],
  ['🏋️', /gym|fitness|sport|yoga/], ['🎁', /gift|birthday|present/], ['💊', /medic|doctor|pharma|health/],
  ['🚕', /cab|taxi|auto|uber|ola|metro|bus|commute/], ['🔧', /repair|fix|mainten|service/], ['📱', /phone|mobile|recharge|internet|wifi/],
  ['👶', /baby|kid|child/], ['💇', /hair|salon|beauty|spa/], ['🧾', /tax|rent|bill|emi|insur/],
];
export const DEFAULT_CATEGORY_ICON = '🏷️';
export const categoryIcons = [DEFAULT_CATEGORY_ICON, ...suggestions.map(([icon]) => icon)];

export function suggestCategoryIcon(name: string): string {
  const text = name.toLowerCase();
  return suggestions.find(([, words]) => words.test(text))?.[0] ?? DEFAULT_CATEGORY_ICON;
}

// One emoji, as an emoji keyboard types it: a pictographic character with an
// optional skin tone or emoji style mark, joined sequences (👨‍👩‍👧, 🏳️‍🌈), flags,
// keycaps (1️⃣) and tag flags (🏴󠁧󠁢󠁳󠁣󠁴󠁿). Written with code-point ranges rather than
// \p{…} classes so it behaves the same in Hermes as in Node.
// Flag letters (1F1E6–1F1FF) and skin tones (1F3FB–1F3FF) only count inside a flag or after an emoji.
const pictograph = '[\\u{1F000}-\\u{1F1E5}\\u{1F200}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}\\u{2600}-\\u{27BF}\\u{2B00}-\\u{2BFF}\\u{2300}-\\u{23FF}\\u{2190}-\\u{21FF}' +
  '\\u{25A0}-\\u{25FF}\\u{2900}-\\u{297F}\\u{3030}\\u{303D}\\u{3297}\\u{3299}\\u{00A9}\\u{00AE}\\u{203C}\\u{2049}\\u{2122}\\u{2139}\\u{24C2}]';
const element = `${pictograph}(?:\\u{FE0F}|[\\u{1F3FB}-\\u{1F3FF}])*`;
const singleEmoji = new RegExp(
  `^(?:[#*0-9]\\u{FE0F}?\\u{20E3}|[\\u{1F1E6}-\\u{1F1FF}]{2}|${element}(?:\\u{200D}${element})*[\\u{E0020}-\\u{E007F}]*)$`, 'u');

/** The database keeps icons of 1 to 16 characters. */
const MAX_ICON_CHARACTERS = 16;

/**
 * The icon for a category from text the person typed or pasted: exactly one
 * emoji (surrounding spaces ignored), or null for anything else.
 */
export function customCategoryIcon(text: string): string | null {
  const value = text.trim();
  if (!value || [...value].length > MAX_ICON_CHARACTERS) return null;
  return singleEmoji.test(value) ? value : null;
}
