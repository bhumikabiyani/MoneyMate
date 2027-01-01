// The Add button's memory (src/services/addPreferences.ts) and category tints (src/theme/categoryTints.ts).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const {
  EMPTY_ADD_PREFS, addPrefsKey, addSpaceFor, createAddPreferences, parseAddPrefs, rememberExpense, startingCategory,
} = await import('../src/services/addPreferences.ts');
const { allTints, categoryTint, categoryTintName, tintNames } = await import('../src/theme/categoryTints.ts');

const spaces = (...ids) => ids.map((id) => ({ id }));

describe('Add button: which space opens', () => {
  test('the only space opens directly, remembered or not', () => {
    assert.equal(addSpaceFor(EMPTY_ADD_PREFS, spaces('personal')), 'personal');
  });

  test('with several spaces and nothing remembered, ask', () => {
    assert.equal(addSpaceFor(EMPTY_ADD_PREFS, spaces('personal', 'flat')), null);
  });

  test('the last space added to opens directly while it can still be added to', () => {
    const prefs = rememberExpense(EMPTY_ADD_PREFS, 'flat', 'food');
    assert.equal(addSpaceFor(prefs, spaces('personal', 'flat')), 'flat');
  });

  test('an archived, left or revoked space is never reopened: ask instead', () => {
    const prefs = rememberExpense(EMPTY_ADD_PREFS, 'flat', 'food');
    assert.equal(addSpaceFor(prefs, spaces('personal', 'trip')), null);
  });
});

describe('Add expense: starting category', () => {
  const categories = spaces('bills', 'food', 'travel');

  test('starts on the last category used in that space', () => {
    const prefs = rememberExpense(EMPTY_ADD_PREFS, 'flat', 'travel');
    assert.equal(startingCategory(prefs, 'flat', categories), 'travel');
  });

  test('each space keeps its own last category', () => {
    let prefs = rememberExpense(EMPTY_ADD_PREFS, 'flat', 'travel');
    prefs = rememberExpense(prefs, 'personal', 'food');
    assert.equal(startingCategory(prefs, 'flat', categories), 'travel');
    assert.equal(startingCategory(prefs, 'personal', categories), 'food');
    assert.equal(prefs.spaceId, 'personal');
  });

  test('a deleted category falls back to the form default', () => {
    const prefs = rememberExpense(EMPTY_ADD_PREFS, 'flat', 'custom-gone');
    assert.equal(startingCategory(prefs, 'flat', categories), undefined);
    assert.equal(startingCategory(prefs, 'other-space', categories), undefined);
  });

  test('only the 20 most recent spaces are remembered', () => {
    let prefs = EMPTY_ADD_PREFS;
    for (let i = 0; i < 30; i++) prefs = rememberExpense(prefs, `space-${i}`, 'food');
    assert.equal(Object.keys(prefs.categories).length, 20);
    assert.ok(prefs.categories['space-29'] && !prefs.categories['space-0']);
  });
});

describe('Add preferences storage', () => {
  test('unreadable or malformed values read as empty', () => {
    for (const raw of [null, '', 'not json', '[]', '{"spaceId":5,"categories":{"a":3}}']) {
      assert.deepEqual(parseAddPrefs(raw), EMPTY_ADD_PREFS, String(raw));
    }
  });

  test('saved per account under add.prefs.v1.<account>, ids only', async () => {
    const store = new Map();
    const storage = { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => { store.set(k, v); } };
    const a = createAddPreferences(storage, 'acct-a');
    await a.load();
    await a.remember('flat', 'food');
    assert.deepEqual(JSON.parse(store.get(addPrefsKey('acct-a'))), { spaceId: 'flat', categories: { flat: 'food' } });

    const b = createAddPreferences(storage, 'acct-b');
    assert.deepEqual(await b.load(), EMPTY_ADD_PREFS, 'another account sees nothing');
    const again = createAddPreferences(storage, 'acct-a');
    assert.equal((await again.load()).spaceId, 'flat');
  });

  test('a storage failure never throws into the Add flow', async () => {
    const broken = { getItem: async () => { throw new Error('locked'); }, setItem: async () => { throw new Error('locked'); } };
    const prefs = createAddPreferences(broken, 'acct');
    assert.deepEqual(await prefs.load(), EMPTY_ADD_PREFS);
    await prefs.remember('flat', 'food');
    assert.equal(prefs.get().spaceId, 'flat', 'still remembered for this session');
  });
});

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('category tints', () => {
  test('built-in categories have fixed tints', () => {
    assert.equal(categoryTintName('food'), 'orange');
    assert.equal(categoryTintName('online_grocery'), categoryTintName('offline_grocery'));
    assert.equal(categoryTintName('other'), 'neutral');
    assert.equal(categoryTintName(undefined), 'neutral');
  });

  test('a custom category keeps the same coloured tint every time', () => {
    const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    assert.equal(categoryTintName(id), categoryTintName(id));
    assert.notEqual(categoryTintName(id), 'neutral');
    const used = new Set(Array.from({ length: 200 }, (_, i) => categoryTintName(`custom-${i}`)));
    assert.ok(used.size >= 6, 'custom categories spread over the palette');
  });

  test('foreground on tint meets WCAG AA (4.5:1) in both schemes', () => {
    for (const name of tintNames) {
      for (const scheme of ['light', 'dark']) {
        const { bg, fg } = allTints[name][scheme];
        assert.ok(contrast(fg, bg) >= 4.5, `${name} ${scheme}: ${contrast(fg, bg).toFixed(2)}`);
      }
    }
  });

  test('categoryTint follows the scheme', () => {
    assert.notEqual(categoryTint('food', 'light').bg, categoryTint('food', 'dark').bg);
  });
});
