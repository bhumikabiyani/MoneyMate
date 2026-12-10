// Regression tests for screen-level logic (Step 2: screen performance).
// - Each new screen pipeline (src/services/screenData.ts) is run against the same
//   in-memory database as a line-by-line transcription of the screen code it
//   replaces, and the results must match exactly.
// - Load coordination (stale responses, de-duplication, failures, rapid navigation).
// - Membership gate and deep-link routing rules.
//
// Run: npm run test:screens
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fake } from './test-support/fakeSupabase.mjs';

const { DBService } = await import('../src/services/db.ts');
const screenData = await import('../src/services/screenData.ts');
const calc = await import('../src/services/screenCalculations.ts');
const { LatestLoadController, RequestGate, deriveLoadView, describeLoadError, dataForPrefix } = await import('../src/utils/latestLoad.ts');
const { parseDeepLink, groupIdFromNotification, PendingNavigation, APP_SCHEME, appLink } = await import('../src/navigation/deepLinks.ts');
const { CATEGORY_COLORS, getCategoryColor, legacyAnalytics, legacyBudgets, legacyHistory, legacyApplyFilters, legacyCsv } = await import('./test-support/legacyScreens.mjs');

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pad = (n, w = 5) => String(n).padStart(w, '0');
const user = (id, name = id) => ({ id, device_id: `dev_${id}`, name, avatar: '🙂', created_at: '' });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const tick = () => new Promise((r) => setImmediate(r));
async function silenced(fn) {
  const orig = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = orig; }
}

const TODAY = new Date(2026, 5, 15, 12, 0, 0); // 15 Jun 2026, local time

/**
 * A realistic multi-member dataset for user 'me': personal groups (incl. one only
 * personal by name), shared groups with 2-4 members (couple, roommates, family),
 * an archived group, a group 'me' is not in, custom and unknown categories,
 * expenses spread over four months, uneven splits and shared expenses with no
 * split for 'me'.
 */
function buildTables(seed = 1, { expensesPerGroup = 25 } = {}) {
  const rnd = mulberry32(seed);
  const users = ['me', 'partner', 'flatmate', 'parent', 'stranger'].map((id) => user(id, id[0].toUpperCase() + id.slice(1)));
  const groups = [], group_members = [], expenses = [], expense_splits = [], settlements = [], savings = [];
  let gm = 0, ei = 0;
  const addGroup = (id, name, memberIds, extra = {}) => {
    groups.push({ id, name, created_by: memberIds[0], created_at: '', is_archived: false, archived_at: null, ...extra });
    for (const uid of memberIds) group_members.push({ id: `gm_${pad(gm++)}`, group_id: id, user_id: uid, joined_at: '' });
  };
  addGroup('g_personal', 'Personal - June 2026', ['me']);
  addGroup('g_trip', 'Personal trip', ['me', 'partner']); // "personal" by name, two members
  addGroup('g_couple', 'Home', ['me', 'partner']);
  addGroup('g_flat', 'Flat 4B', ['me', 'flatmate', 'partner']);
  addGroup('g_family', 'Family', ['me', 'partner', 'parent', 'flatmate']);
  addGroup('g_old', 'Old flat', ['me', 'flatmate'], { is_archived: true, archived_at: '2026-01-01T00:00:00.000Z' });
  addGroup('g_foreign', 'Not mine', ['stranger', 'partner']);

  const cats = ['food', 'shopping', 'bills', 'travel', 'custom_pets_x1', 'custom_gym_x2', 'mystery_unknown'];
  for (const grp of groups) {
    const members = group_members.filter((m) => m.group_id === grp.id).map((m) => m.user_id);
    for (let i = 0; i < expensesPerGroup; i++) {
      const monthOffset = Math.floor(rnd() * 4); // this, last, 2 and 3 months ago
      const d = new Date(TODAY.getFullYear(), TODAY.getMonth() - monthOffset, 1 + Math.floor(rnd() * 27), Math.floor(rnd() * 24), Math.floor(rnd() * 60), ei % 60);
      d.setMilliseconds(ei % 1000);
      const amount = Math.round((1 + rnd() * 2500) * 100) / 100;
      const id = `e_${pad(ei++)}`;
      expenses.push({ id, group_id: grp.id, title: `Item ${i} ${rnd() < 0.2 ? 'pizza' : 'misc'}`, amount, paid_by: members[Math.floor(rnd() * members.length)], category_id: cats[Math.floor(rnd() * cats.length)], date: d.toISOString(), notes: rnd() < 0.3 ? `note "${i}" Pizza night` : undefined, created_at: '' });
      const participants = members.filter((uid) => uid !== 'me' || rnd() > 0.15); // sometimes 'me' is not in the split
      const weights = participants.map((_, k) => k + 1 + Math.floor(rnd() * 3));
      const wsum = weights.reduce((a, b) => a + b, 0);
      [...participants].reverse().forEach((uid) => {
        const k = participants.indexOf(uid);
        expense_splits.push({ id: `sp_${id}_${k}`, expense_id: id, user_id: uid, amount_owed: Math.round((amount * weights[k] / wsum) * 100) / 100, is_paid: false });
      });
    }
    if (members.length > 1) {
      for (let k = 0; k < 3; k++) {
        settlements.push({ id: `st_${grp.id}_${k}`, group_id: grp.id, paid_by: members[1], paid_to: members[0], amount: Math.round(rnd() * 500 * 100) / 100, date: new Date(TODAY.getFullYear(), TODAY.getMonth() - k, 3 + k).toISOString() });
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    savings.push({ id: `sv_${pad(i)}`, user_id: i % 4 === 3 ? 'stranger' : 'me', title: `Skipped "${i}"`, amount_saved: 50 + i, category: i % 2 ? 'shopping' : 'custom_pets_x1', date: new Date(TODAY.getFullYear(), TODAY.getMonth() - (i % 3), 2 + i).toISOString(), note: i % 2 ? 'nice' : undefined });
  }
  const categories = [
    { id: 'custom_pets_x1', name: 'Pets', icon: '🐶' },
    { id: 'custom_gym_x2', name: 'Gym, "Fitness"', icon: '🏋️' },
  ];
  const budgets = [
    { id: 'b1', user_id: 'me', category: 'food', monthly_limit: 3000 },
    { id: 'b2', user_id: 'me', category: 'custom_pets_x1', monthly_limit: 1000 },
    { id: 'b3', user_id: 'stranger', category: 'food', monthly_limit: 5 },
  ];
  return { users, groups, group_members, expenses, expense_splits, settlements, savings, categories, budgets };
}

const CSV_FMT = new Intl.DateTimeFormat('en-IN');

// ==================================================================
// 1. Financial equivalence with the previous screen code
// ==================================================================
describe('Analytics: identical results to the previous screen code', () => {
  beforeEach(() => DBService.invalidateCategoriesCache());

  const filters = [
    { filterType: 'this_month', selectedGroupId: 'all' },
    { filterType: 'last_month', selectedGroupId: 'all' },
    { filterType: 'this_month', selectedGroupId: 'g_flat' },
    { filterType: 'last_month', selectedGroupId: 'g_personal' },
    { filterType: 'this_month', selectedGroupId: 'g_trip' },
    { filterType: 'custom', selectedGroupId: 'all', customStart: new Date(2026, 2, 10), customEnd: new Date(2026, 4, 20) },
    { filterType: 'custom', selectedGroupId: 'g_family', customStart: new Date(2026, 5, 1), customEnd: new Date(2026, 5, 1) },
    { filterType: 'custom', selectedGroupId: 'all', customStart: new Date(2026, 5, 20), customEnd: new Date(2026, 5, 1) }, // inverted
    { filterType: 'this_month', selectedGroupId: 'g_foreign' }, // not the user's group -> nothing
    { filterType: 'this_month', selectedGroupId: 'g_old' }, // archived group
  ];

  for (const seed of [1, 2, 3, 4, 5]) {
    for (const f of filters) {
      test(`seed ${seed}: ${f.filterType} / ${f.selectedGroupId}`, async () => {
        fake.reset(buildTables(seed));
        const params = { userId: 'me', customStart: new Date(2026, 5, 1), customEnd: new Date(2026, 5, 30), ...f, today: TODAY };
        const expected = await legacyAnalytics(params);
        DBService.invalidateCategoriesCache();
        const got = await screenData.fetchAnalyticsData({ ...params, colorFor: getCategoryColor });
        assert.deepStrictEqual(got.summary, expected.summary);
        assert.deepStrictEqual(got.groups.map((g) => g.id), expected.groups.map((g) => g.id));
      });
    }
  }

  test('custom-category colours follow first appearance, as before', async () => {
    fake.reset(buildTables(9));
    const params = { userId: 'me', filterType: 'custom', selectedGroupId: 'all', customStart: new Date(2026, 2, 1), customEnd: new Date(2026, 5, 30), today: TODAY };
    const got = await screenData.fetchAnalyticsData({ ...params, colorFor: getCategoryColor });
    const custom = got.summary.chartData.filter((c) => !CATEGORY_COLORS[c.id]);
    assert.ok(custom.length >= 2, 'dataset exercises custom categories');
    const legacy = await legacyAnalytics(params);
    assert.deepEqual(custom.map((c) => c.color), legacy.summary.chartData.filter((c) => !CATEGORY_COLORS[c.id]).map((c) => c.color));
  });

  test('fetches only the selected and comparison periods, and splits only for shared groups', async () => {
    fake.reset(buildTables(1));
    await screenData.fetchAnalyticsData({ userId: 'me', filterType: 'this_month', selectedGroupId: 'all', customStart: TODAY, customEnd: TODAY, today: TODAY, colorFor: getCategoryColor });
    const expenseCalls = fake.callsTo('expenses');
    assert.equal(expenseCalls.length, 2, 'one bounded query per period');
    for (const c of expenseCalls) {
      assert.ok(c.filters.some((f) => f.op === 'gte' && f.col === 'date'));
      assert.ok(c.filters.some((f) => f.op === 'lte' && f.col === 'date'));
    }
    const personalIds = new Set(fake.tables.expenses.filter((e) => ['g_personal', 'g_trip'].includes(e.group_id)).map((e) => e.id));
    for (const c of fake.callsTo('expense_splits')) {
      assert.ok(c.filters[0].val.every((id) => !personalIds.has(id)), 'no split lookups for personal groups');
    }
  });

  test('a failed query rejects (never an empty "no spending" result)', async () => {
    for (const table of ['group_members', 'groups', 'expenses', 'expense_splits']) {
      fake.reset(buildTables(1));
      fake.failWhen((c) => c.table === table && c.op === 'select');
      await assert.rejects(
        screenData.fetchAnalyticsData({ userId: 'me', filterType: 'this_month', selectedGroupId: 'all', customStart: TODAY, customEnd: TODAY, today: TODAY, colorFor: getCategoryColor }),
        { message: /injected failure/ },
        table
      );
    }
  });
});

describe('Budgets: identical results to the previous screen code', () => {
  beforeEach(() => DBService.invalidateCategoriesCache());

  for (const seed of [1, 2, 3, 4, 5, 6]) {
    test(`seed ${seed}: per-category month spend`, async () => {
      fake.reset(buildTables(seed));
      const expected = await legacyBudgets('me', TODAY);
      DBService.invalidateCategoriesCache();
      const got = await screenData.fetchBudgetsData('me', TODAY);
      assert.deepStrictEqual(got.categorySpend, expected.categorySpend);
      assert.deepStrictEqual(got.budgets, expected.budgets);
      assert.ok(!got.budgets.some((b) => b.user_id !== 'me'));
    });
  }

  test('month boundaries: first and last millisecond are included, neighbours excluded', async () => {
    const t = buildTables(1, { expensesPerGroup: 0 });
    const mk = (id, date) => ({ id, group_id: 'g_personal', title: 'x', amount: 1, paid_by: 'me', category_id: 'food', date: date.toISOString(), created_at: '' });
    t.expenses = [
      mk('in_first', new Date(2026, 5, 1, 0, 0, 0, 0)),
      mk('in_last', new Date(2026, 5, 30, 23, 59, 59, 999)),
      mk('out_before', new Date(2026, 4, 31, 23, 59, 59, 999)),
      mk('out_after', new Date(2026, 6, 1, 0, 0, 0, 0)),
    ];
    fake.reset(t);
    const got = await screenData.fetchBudgetsData('me', TODAY);
    assert.deepEqual(got.categorySpend, { food: 2 });
    assert.deepEqual(got.categorySpend, (await legacyBudgets('me', TODAY)).categorySpend);
  });

  test('one month-bounded expense query instead of one per group', async () => {
    fake.reset(buildTables(1));
    await screenData.fetchBudgetsData('me', TODAY);
    assert.equal(fake.callsTo('expenses').length, 1);
  });

  test('failures reject instead of showing ₹0 spent', async () => {
    for (const table of ['budgets', 'group_members', 'expenses', 'expense_splits']) {
      fake.reset(buildTables(1));
      fake.failWhen((c) => c.table === table && c.op === 'select');
      await assert.rejects(screenData.fetchBudgetsData('me', TODAY), { message: /injected failure/ }, table);
    }
  });
});

describe('History: identical list, filters and CSV', () => {
  beforeEach(() => DBService.invalidateCategoriesCache());

  for (const seed of [1, 2, 3]) {
    test(`seed ${seed}: same expenses (order), settlements (order), savings, members`, async () => {
      fake.reset(buildTables(seed));
      const expected = await legacyHistory('me');
      DBService.invalidateCategoriesCache();
      const got = await screenData.fetchHistoryData('me');
      assert.deepStrictEqual(got.expenses.map((e) => e.id), expected.expenses.map((e) => e.id));
      assert.deepStrictEqual(got.settlements.map((s) => s.id), expected.settlements.map((s) => s.id));
      assert.deepStrictEqual(got.savings, expected.savings);
      assert.deepStrictEqual(got.groups, expected.groups);
      assert.deepStrictEqual(got.members.map((m) => m.id).sort(), expected.members.map((m) => m.id).sort());
      assert.ok(!got.expenses.some((e) => e.group_id === 'g_foreign'));

      // CSV byte-for-byte
      const csv = calc.buildHistoryCsv({ ...got, formatDate: (d) => CSV_FMT.format(d) });
      assert.equal(csv, legacyCsv(expected));
    });
  }

  test('filters match the previous applyFilters on many combinations', async () => {
    fake.reset(buildTables(4));
    const { expenses } = await screenData.fetchHistoryData('me');
    const queries = ['', '   ', 'pizza', 'PIZZA', 'pizza ', ' night', 'item 1', 'zzz'];
    const groupIds = ['all', 'g_flat', 'g_personal', 'nope'];
    const catIds = ['all', 'food', 'custom_pets_x1'];
    const payers = ['all', 'me', 'partner'];
    const ranges = [['', ''], ['100', ''], ['', '500'], ['100', '500'], ['abc', ''], [' ', ' ']];
    let checked = 0;
    for (const searchQuery of queries) for (const selectedGroupId of groupIds) for (const selectedCategoryId of catIds) for (const selectedPayerId of payers) for (const [minAmount, maxAmount] of ranges) {
      const legacy = legacyApplyFilters(expenses, { searchQuery, selectedGroupId, selectedCategoryId, selectedPayerId, minAmount, maxAmount });
      const next = calc.filterHistoryExpenses(expenses, { searchQuery, groupId: selectedGroupId, categoryId: selectedCategoryId, payerId: selectedPayerId, minAmount, maxAmount });
      assert.deepStrictEqual(next.map((e) => e.id), legacy.map((e) => e.id));
      checked++;
    }
    assert.equal(checked, 8 * 4 * 3 * 3 * 6);
  });

  test('a constant number of requests regardless of group count', async () => {
    fake.reset(buildTables(1));
    await screenData.fetchHistoryData('me');
    const newCalls = fake.calls.length;
    fake.calls = [];
    DBService.invalidateCategoriesCache();
    await legacyHistory('me');
    assert.ok(newCalls < fake.calls.length, `${newCalls} < ${fake.calls.length}`);
    assert.ok(newCalls <= 8, `history uses ${newCalls} requests`);
  });

  test('failures reject (no "No transactions found" on error)', async () => {
    for (const table of ['group_members', 'groups', 'savings', 'expenses', 'settlements']) {
      fake.reset(buildTables(1));
      fake.failWhen((c) => c.table === table && c.op === 'select');
      await assert.rejects(screenData.fetchHistoryData('me'), { message: /injected failure/ }, table);
    }
  });

  test('empty user: everything empty, not an error', async () => {
    fake.reset({ users: [user('me')] });
    const got = await screenData.fetchHistoryData('me');
    assert.deepEqual([got.expenses, got.settlements, got.savings, got.groups, got.members], [[], [], [], [], []]);
  });
});

describe('screenCalculations helpers', () => {
  const groups = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  test('orderByGroupSequence keeps group order, in-group order, drops unknown groups and duplicates', () => {
    const rows = [{ id: 1, group_id: 'b' }, { id: 2, group_id: 'a' }, { id: 3, group_id: 'x' }, { id: 4, group_id: 'b' }, { id: 5, group_id: 'a' }];
    assert.deepEqual(calc.orderByGroupSequence(rows, groups).map((r) => r.id), [2, 5, 1, 4]);
    assert.deepEqual(calc.orderByGroupSequence(rows, [...groups, groups[0]]).map((r) => r.id), [2, 5, 1, 4]);
    assert.deepEqual(calc.orderByGroupSequence([], groups), []);
  });
  test('mergeById keeps first occurrence', () => {
    assert.deepEqual(calc.mergeById([{ id: 'x', v: 1 }], [{ id: 'x', v: 2 }, { id: 'y', v: 3 }]), [{ id: 'x', v: 1 }, { id: 'y', v: 3 }]);
  });
  test('monthRange covers the whole local month, inclusive', () => {
    const r = calc.monthRange(2026, 1); // Feb 2026
    assert.equal(r.start.getTime(), new Date(2026, 1, 1).getTime());
    assert.equal(r.end.getTime(), new Date(2026, 2, 1).getTime() - 1);
    const dec = calc.monthRange(2026, 11);
    assert.equal(dec.end.getTime(), new Date(2027, 0, 1).getTime() - 1);
  });
  test('analytics ranges for January roll back into the previous year', () => {
    const { range, prevRange } = calc.getAnalyticsRanges('last_month', new Date(), new Date(), new Date(2026, 0, 10));
    assert.equal(range.start.getTime(), new Date(2025, 11, 1).getTime());
    assert.equal(prevRange.start.getTime(), new Date(2025, 10, 1).getTime());
  });
  test('sumSavingsForMonth', () => {
    const s = [{ amount_saved: 10, date: new Date(2026, 5, 1).toISOString() }, { amount_saved: 5, date: new Date(2026, 4, 30).toISOString() }, { amount_saved: '2.5', date: new Date(2026, 5, 30).toISOString() }];
    assert.equal(calc.sumSavingsForMonth(s, TODAY), 12.5);
    assert.equal(calc.sumSavingsForMonth([], TODAY), 0);
  });
});

// ==================================================================
// 2. Load coordination
// ==================================================================
describe('LatestLoadController', () => {
  const make = () => {
    const states = [];
    const c = new LatestLoadController((s) => states.push(s));
    return { c, states, view: (key) => deriveLoadView(c.getState(), key) };
  };

  test('first load: loading -> content', async () => {
    const { c, view } = make();
    const d = deferred();
    const p = c.run('k', () => d.promise);
    assert.equal(view('k').kind, 'loading');
    d.resolve({ v: 1 });
    await p;
    assert.deepEqual(view('k'), { kind: 'content', data: { v: 1 }, staleError: null });
  });

  test('a stale slow response never overwrites a newer one (rapid filter changes)', async () => {
    const { c, view } = make();
    const slow = deferred(), fast = deferred();
    const p1 = c.run('filter:A', () => slow.promise);
    const p2 = c.run('filter:B', () => fast.promise);
    fast.resolve('B');
    await p2;
    slow.resolve('A');
    await p1;
    assert.equal(c.getState().data, 'B');
    assert.equal(c.getState().dataKey, 'filter:B');
    assert.equal(view('filter:A').kind, 'loading', 'A has no data of its own');
  });

  test('rapid navigation across 20 keys: only the last one is applied, and pending clears', async () => {
    const { c } = make();
    const ds = Array.from({ length: 20 }, deferred);
    const ps = ds.map((d, i) => c.run(`k${i}`, () => d.promise));
    // resolve in reverse order
    for (let i = ds.length - 1; i >= 0; i--) ds[i].resolve(i);
    await Promise.all(ps);
    assert.equal(c.getState().data, 19);
    assert.equal(c.getState().pending, false);
  });

  test('same key while in flight is de-duplicated (one fetch)', async () => {
    const { c } = make();
    let calls = 0;
    const d = deferred();
    const fetcher = () => { calls++; return d.promise; };
    const p1 = c.run('k', fetcher);
    const p2 = c.run('k', fetcher);
    const p3 = c.run('k', fetcher);
    d.resolve('x');
    await Promise.all([p1, p2, p3]);
    assert.equal(calls, 1);
  });

  test('force starts a fresh request after a mutation and supersedes the older one', async () => {
    const { c } = make();
    const before = deferred(), after = deferred();
    const p1 = c.run('k', () => before.promise);
    const p2 = c.run('k', () => after.promise, { force: true });
    after.resolve('fresh');
    await p2;
    before.resolve('old');
    await p1;
    assert.equal(c.getState().data, 'fresh');
  });

  test('failed refresh keeps the last good data and flags it as stale', async () => {
    const { c, view } = make();
    await c.run('k', async () => ({ total: 100 }));
    await c.run('k', async () => { throw new Error('network down'); }, { force: true });
    const v = view('k');
    assert.equal(v.kind, 'content');
    assert.deepEqual(v.data, { total: 100 });
    assert.match(v.staleError.message, /network down/);
    // next success clears the error
    await c.run('k', async () => ({ total: 120 }), { force: true });
    assert.deepEqual(view('k'), { kind: 'content', data: { total: 120 }, staleError: null });
  });

  test('failed first load is an error view, never empty content', async () => {
    const { c, view } = make();
    await c.run('k', async () => { throw { message: 'boom' }; });
    assert.equal(view('k').kind, 'error');
    // retrying shows the spinner, not the error
    const d = deferred();
    const p = c.run('k', () => d.promise, { force: true });
    assert.equal(view('k').kind, 'loading');
    d.resolve('ok');
    await p;
    assert.equal(view('k').kind, 'content');
  });

  test("another key's data is never shown for this key (e.g. other user/filter)", async () => {
    const { c, view } = make();
    await c.run('dashboard:userA', async () => 'A-data');
    assert.equal(view('dashboard:userB').kind, 'loading');
    await c.run('dashboard:userB', async () => { throw new Error('x'); });
    assert.equal(view('dashboard:userB').kind, 'error');
  });

  test('refreshing flag is set only for pull-to-refresh and cleared after', async () => {
    const { c } = make();
    const d = deferred();
    const p = c.run('k', () => d.promise, { refreshing: true });
    assert.equal(c.getState().refreshing, true);
    d.resolve(1);
    await p;
    assert.equal(c.getState().refreshing, false);
    const d2 = deferred();
    const p2 = c.run('k', () => d2.promise);
    assert.equal(c.getState().refreshing, false, 'focus refresh is silent');
    d2.resolve(2);
    await p2;
  });

  test('routine refresh does not drop back to the full-screen spinner', async () => {
    const { c, view } = make();
    await c.run('k', async () => 'v1');
    const d = deferred();
    const p = c.run('k', () => d.promise, { force: true });
    assert.equal(view('k').kind, 'content', 'old figures stay visible while refreshing');
    d.resolve('v2');
    await p;
    assert.equal(view('k').data, 'v2');
  });

  test('dispose (unmount) stops all updates; activate re-enables them', async () => {
    const { c, states } = make();
    const d = deferred();
    const p = c.run('k', () => d.promise);
    const n = states.length;
    c.dispose();
    d.resolve('late');
    await p;
    assert.equal(states.length, n, 'no update after unmount');
    c.activate();
    await c.run('k', async () => 'again');
    assert.equal(c.getState().data, 'again');
  });

  test('run never rejects', async () => {
    const { c } = make();
    await assert.doesNotReject(c.run('k', () => Promise.reject(new Error('x'))));
  });
});

describe('RequestGate and helpers', () => {
  test('only the latest ticket is current; invalidate expires all', () => {
    const g = new RequestGate();
    const a = g.begin('x');
    const b = g.begin('x');
    assert.equal(g.isCurrent(a), false);
    assert.equal(g.isCurrent(b), true);
    g.invalidate();
    assert.equal(g.isCurrent(b), false);
  });

  test('describeLoadError never leaks raw messages', () => {
    assert.match(describeLoadError(new Error('TypeError: Network request failed')), /internet/);
    assert.match(describeLoadError({ message: 'relation "x" does not exist' }), /Something went wrong/);
    assert.match(describeLoadError(undefined), /Something went wrong/);
  });
});

// ==================================================================
// 3. Group screen: membership gate
// ==================================================================
describe('loadGroupScreenData membership gate', () => {
  beforeEach(() => {
    fake.reset(buildTables(1));
    DBService.invalidateCategoriesCache();
  });

  test('member of an existing group: granted with balances', async () => {
    const res = await screenData.loadGroupScreenData('g_flat', 'me');
    assert.equal(res.status, 'granted');
    assert.equal(res.group.id, 'g_flat');
    assert.equal(res.members.length, 3);
    assert.deepStrictEqual({ balances: res.balances, debts: res.debts }, await DBService.calculateBalances('g_flat'));
  });

  test("non-member (e.g. a forged deep link): unavailable, and none of the group's data is read", async () => {
    const res = await screenData.loadGroupScreenData('g_foreign', 'me');
    assert.equal(res.status, 'unavailable');
    assert.equal(fake.callsTo('groups').length, 0);
    assert.equal(fake.callsTo('expenses').length, 0);
    assert.equal(fake.callsTo('settlements').length, 0);
    assert.equal(fake.callsTo('expense_splits').length, 0);
    const memberCalls = fake.callsTo('group_members');
    assert.equal(memberCalls.length, 1, 'only the membership check');
    assert.deepEqual(memberCalls[0].columns, 'id');
  });

  test('missing group id: unavailable (same state as no access)', async () => {
    assert.equal((await screenData.loadGroupScreenData('does_not_exist', 'me')).status, 'unavailable');
  });

  test('membership row for a deleted group: unavailable', async () => {
    fake.tables.groups = fake.tables.groups.filter((g) => g.id !== 'g_flat');
    assert.equal((await screenData.loadGroupScreenData('g_flat', 'me')).status, 'unavailable');
  });

  test('no signed-in user or empty id: unavailable without any query', async () => {
    assert.equal((await screenData.loadGroupScreenData('g_flat', undefined)).status, 'unavailable');
    assert.equal((await screenData.loadGroupScreenData('', 'me')).status, 'unavailable');
    assert.equal(fake.calls.length, 0);
  });

  test('query failures reject (shown as a retryable error, not as "unavailable" or an empty group)', async () => {
    for (const table of ['group_members', 'groups', 'expenses', 'settlements', 'expense_splits']) {
      fake.reset(buildTables(1));
      fake.failWhen((c) => c.table === table && c.op === 'select');
      await silenced(() =>
        assert.rejects(screenData.loadGroupScreenData('g_flat', 'me'), { message: /injected failure/ }, table)
      );
    }
  });

  test('resolveGroupParamAction: modal/prefill only after access is confirmed on an active group', () => {
    const r = screenData.resolveGroupParamAction;
    assert.equal(r('checking', null), 'wait');
    assert.equal(r('error', null), 'wait', 'a retry may still grant access');
    assert.equal(r('unavailable', null), 'discard');
    assert.equal(r('granted', null), 'wait');
    assert.equal(r('granted', { is_archived: false }), 'apply');
    assert.equal(r('granted', { is_archived: true }), 'discard', 'archived groups are read-only');
  });
});

// ==================================================================
// 4. Navigation
// ==================================================================
describe('deep links and notification payloads', () => {
  test('parseDeepLink keeps the existing routes on the app scheme', () => {
    assert.equal(APP_SCHEME, 'moneymateapp');
    assert.deepEqual(parseDeepLink('moneymateapp://add-expense'), { type: 'add-expense' });
    assert.deepEqual(parseDeepLink('moneymateapp://add-expense?x=1'), { type: 'add-expense' });
    assert.deepEqual(parseDeepLink('moneymateapp://saved'), { type: 'saved' });
    assert.deepEqual(parseDeepLink('moneymateapp://group/abc123'), { type: 'group', groupId: 'abc123' });
    assert.deepEqual(parseDeepLink('moneymateapp://group/abc123?from=widget'), { type: 'group', groupId: 'abc123' });
    assert.deepEqual(parseDeepLink('moneymateapp:///group/abc123'), { type: 'group', groupId: 'abc123' });
    assert.deepEqual(parseDeepLink(appLink('group/g1')), { type: 'group', groupId: 'g1' }, 'widget links round-trip');
  });

  test("the scheme registered in app.json is the one the code uses, and differs from the private app's", async () => {
    const fs = await import('node:fs');
    const appJson = JSON.parse(fs.readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
    assert.equal(appJson.expo.scheme, APP_SCHEME);
    assert.notEqual(APP_SCHEME, 'moneymate');
  });

  test('parseDeepLink ignores unknown, malformed and other-scheme links', () => {
    for (const url of [null, undefined, '', 'moneymateapp://', 'moneymateapp://group/', 'moneymateapp://unknown', 'moneymate://group/abc123', 'moneymate://add-expense', 'https://example.com', 'exp+moneymate://group/x', 42]) {
      assert.equal(parseDeepLink(url), null, String(url));
    }
  });

  test('groupIdFromNotification accepts only a non-empty string id', () => {
    assert.equal(groupIdFromNotification({ groupId: 'g1' }), 'g1');
    for (const data of [null, undefined, {}, { groupId: '' }, { groupId: '  ' }, { groupId: 5 }, { groupId: ['g1'] }, 'g1']) {
      assert.equal(groupIdFromNotification(data), null, JSON.stringify(data));
    }
  });
});

// ==================================================================
// 5. Identity isolation (Step 2 finalisation)
// ==================================================================
describe('identity and context isolation', () => {
  test('PendingNavigation runs a queued action only for the user it was queued for', () => {
    const q = new PendingNavigation();
    const ran = [];
    q.request('userA', () => ran.push('A-group'), false);
    assert.equal(q.flush('userB'), false, 'different user: dropped');
    assert.deepEqual(ran, []);
    assert.equal(q.hasPending, false, 'and not kept for later');
    q.request('userA', () => ran.push('A-group'), false);
    assert.equal(q.flush(undefined), false, 'signed out: dropped');
    q.request('userA', () => ran.push('A-1'), false);
    q.request('userA', () => ran.push('A-2'), false); // newer request replaces older
    assert.equal(q.flush('userA'), true);
    assert.deepEqual(ran, ['A-2']);
    q.request('userA', () => ran.push('A-3'), false);
    q.clear(); // sign-out / user switch cleanup
    assert.equal(q.flush('userA'), false);
    q.request('userA', () => ran.push('now'), true); // ready: runs immediately, nothing queued
    assert.deepEqual(ran, ['A-2', 'now']);
    assert.equal(q.hasPending, false);
  });

  test('dataForPrefix never returns another user\'s data (and delimited prefixes do not collide)', async () => {
    const c = new LatestLoadController(() => {});
    await c.run('analytics:u1:this_month:2026-5:all', async () => ({ groups: ['u1-group'] }));
    assert.deepEqual(dataForPrefix(c.getState(), 'analytics:u1:'), { groups: ['u1-group'] });
    assert.equal(dataForPrefix(c.getState(), 'analytics:u2:'), null);
    assert.equal(dataForPrefix(c.getState(), 'analytics:u10:'), null);
    await c.run('savings:u1:', async () => 's1');
    assert.equal(dataForPrefix(c.getState(), 'savings:u10:'), null, "'savings:u1:' is not a prefix of 'savings:u10:'");
    assert.equal(dataForPrefix(c.getState(), 'savings:u1:'), 's1');
  });

  test('switching user, group or filter never shows the previous context\'s figures', async () => {
    const c = new LatestLoadController(() => {});
    for (const [from, to] of [
      ['dashboard:u1', 'dashboard:u2'],
      ['history:u1', 'history:u2'],
      ['analytics:u1:this_month:2026-5:all', 'analytics:u1:last_month:2026-5:all'],
      ['analytics:u1:this_month:2026-5:all', 'analytics:u1:this_month:2026-5:g2'],
      ['budgets:u1:2026-5', 'budgets:u1:2026-6'],
    ]) {
      await c.run(from, async () => `data for ${from}`);
      const slow = deferred();
      const p = c.run(to, () => slow.promise);
      assert.equal(deriveLoadView(c.getState(), to).kind, 'loading', `${to} must not reuse ${from}`);
      slow.reject(new Error('offline'));
      await p;
      assert.equal(deriveLoadView(c.getState(), to).kind, 'error', `${to} failed: error, not ${from}'s data`);
    }
  });

  test('a failed membership check fails closed: load rejects, nothing is granted or opened', async () => {
    fake.reset(buildTables(1));
    DBService.invalidateCategoriesCache();
    fake.failWhen((c) => c.table === 'group_members' && c.columns === 'id');
    await assert.rejects(screenData.loadGroupScreenData('g_flat', 'me'), { message: /injected failure/ });
    assert.equal(fake.callsTo('groups').length, 0, 'group not read');
    assert.equal(fake.callsTo('expenses').length, 0, 'expenses not read');
    // The screen maps a rejected load to access 'error', for which deep-link params stay parked
    assert.equal(screenData.resolveGroupParamAction('error', null), 'wait');
  });
});
