/**
 * Where the Add button goes: the space the person last added an expense to, and
 * the category they last used in each space. Kept per account in SecureStore
 * (`add.prefs.v1.<account>`), removed with the account's other device data
 * (accountDataPurge.ts). Ids only: no amounts, titles or names.
 */
import type { SessionStorage } from './secureSessionStorage';

export type AddPrefs = { spaceId: string | null; categories: Record<string, string> };

export const EMPTY_ADD_PREFS: AddPrefs = { spaceId: null, categories: {} };
export const addPrefsKey = (accountId: string) => `add.prefs.v1.${accountId}`;
/** Spaces whose last category is remembered; the oldest drops off first. */
const MAX_SPACES = 20;

export function parseAddPrefs(raw: string | null | undefined): AddPrefs {
  if (!raw) return EMPTY_ADD_PREFS;
  try {
    const value = JSON.parse(raw) as Partial<AddPrefs>;
    const categories: Record<string, string> = {};
    if (value.categories && typeof value.categories === 'object') {
      for (const [space, category] of Object.entries(value.categories)) {
        if (typeof category === 'string' && category) categories[space] = category;
      }
    }
    return { spaceId: typeof value.spaceId === 'string' && value.spaceId ? value.spaceId : null, categories };
  } catch {
    return EMPTY_ADD_PREFS;
  }
}

/** After a saved expense: this space and category come first next time. */
export function rememberExpense(prefs: AddPrefs, spaceId: string, categoryId: string): AddPrefs {
  const { [spaceId]: _previous, ...others } = prefs.categories;
  const kept = Object.entries(others).slice(-(MAX_SPACES - 1));
  return { spaceId, categories: { ...Object.fromEntries(kept), [spaceId]: categoryId } };
}

/**
 * The space the Add button opens straight into, or null to ask. Only spaces the
 * person can still add to count: an archived or left space is never reopened.
 */
export function addSpaceFor(prefs: AddPrefs, eligible: readonly { id: string }[]): string | null {
  if (eligible.length === 1) return eligible[0].id;
  return prefs.spaceId && eligible.some((space) => space.id === prefs.spaceId) ? prefs.spaceId : null;
}

/** The category a new expense starts on: the last one used in this space, if it still exists. */
export function startingCategory(prefs: AddPrefs, spaceId: string, categories: readonly { id: string }[]): string | undefined {
  const last = prefs.categories[spaceId];
  return last && categories.some((category) => category.id === last) ? last : undefined;
}

export function createAddPreferences(storage: Pick<SessionStorage, 'getItem' | 'setItem'>, accountId: string) {
  let current: AddPrefs = EMPTY_ADD_PREFS;
  let loaded: Promise<AddPrefs> | null = null;
  return {
    /** The last read value; EMPTY until load() resolves. */
    get: () => current,
    load(): Promise<AddPrefs> {
      loaded ??= storage.getItem(addPrefsKey(accountId))
        .then((raw) => (current = parseAddPrefs(raw)))
        .catch(() => current);
      return loaded;
    },
    async remember(spaceId: string, categoryId: string): Promise<void> {
      current = rememberExpense(current, spaceId, categoryId);
      try {
        await storage.setItem(addPrefsKey(accountId), JSON.stringify(current));
      } catch {
        // a preference: the next Add asks for the space instead
      }
    },
  };
}
