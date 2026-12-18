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
