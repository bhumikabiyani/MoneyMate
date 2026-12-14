// Regression tests for the data layer (src/services/legacyDb.ts + dataLayerCore.ts).
// Runs fully offline against an in-memory fake of the Supabase client that
// enforces PostgREST's silent 1000-row response cap.
//
// Run: npm run test:data
//  (= node --import ./scripts/test-support/register.mjs --test scripts/dataLayer.test.mjs)
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fake, supabase as fakeClient } from './test-support/fakeSupabase.mjs';

const core = await import('../src/services/dataLayerCore.ts');
const { DBService } = await import('../src/services/legacyDb.ts');
const { fetchAllRows, chunkArray, mapWithConcurrency, computeGroupBalances, PAGE_SIZE } = core;

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/** Deterministic PRNG so failures are reproducible. */
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n, w = 6) => String(n).padStart(w, '0');
const user = (id, name = id) => ({ id, device_id: `dev_${id}`, name, avatar: '🙂', created_at: '2026-01-01T00:00:00.000Z' });

/** Silences console.error for the duration of fn and returns how often it was called. */
async function withSilencedErrors(fn) {
  const original = console.error;
  let count = 0;
  console.error = () => { count++; };
  try {
    const result = await fn();
    return { result, count };
  } finally {
    console.error = original;
  }
}

const approxEqual = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} !== ${b}`);

// ------------------------------------------------------------------
// Legacy reference implementations (transcribed from main before this change)
// ------------------------------------------------------------------

/** The original DBService.calculateBalances arithmetic, verbatim apart from inputs. */
function legacyComputeBalances(members, expenses, settlements, splits) {
  const netBalances = {};
  members.forEach((m) => { netBalances[m.id] = 0; });
  expenses.forEach((expense) => {
    if (netBalances[expense.paid_by] !== undefined) netBalances[expense.paid_by] += Number(expense.amount);
    const expenseSplits = splits.filter((s) => s.expense_id === expense.id);
    expenseSplits.forEach((split) => {
      if (netBalances[split.user_id] !== undefined) netBalances[split.user_id] -= Number(split.amount_owed);
    });
  });
  settlements.forEach((s) => {
    if (netBalances[s.paid_by] !== undefined) netBalances[s.paid_by] += Number(s.amount);
    if (netBalances[s.paid_to] !== undefined) netBalances[s.paid_to] -= Number(s.amount);
  });
  const balances = members.map((m) => ({
    user_id: m.id, name: m.name, avatar: m.avatar,
    net_balance: Number((netBalances[m.id] || 0).toFixed(2)),
  }));
  const creditors = balances.filter((b) => b.net_balance > 0.01).map((b) => ({ ...b })).sort((a, b) => b.net_balance - a.net_balance);
  const debtors = balances.filter((b) => b.net_balance < -0.01).map((b) => ({ ...b, abs_balance: Math.abs(b.net_balance) })).sort((a, b) => b.abs_balance - a.abs_balance);
  const debts = [];
  let cIdx = 0, dIdx = 0;
  while (cIdx < creditors.length && dIdx < debtors.length) {
    const creditor = creditors[cIdx], debtor = debtors[dIdx];
    const settleAmount = Math.min(creditor.net_balance, debtor.abs_balance);
    debts.push({ from: debtor.user_id, from_name: debtor.name, to: creditor.user_id, to_name: creditor.name, amount: Number(settleAmount.toFixed(2)) });
    creditor.net_balance -= settleAmount;
    debtor.abs_balance -= settleAmount;
    if (creditor.net_balance < 0.01) cIdx++;
    if (debtor.abs_balance < 0.01) dIdx++;
  }
  return { balances, debts };
}

/**
 * The original DashboardScreen.loadDashboardData figures, computed straight from
 * the in-memory tables (no truncation), as an independent oracle.
 */
function legacyDashboard(tables, userId, now = new Date()) {
  const myGroupIds = new Set(tables.group_members.filter((m) => m.user_id === userId).map((m) => m.group_id));
  const groups = tables.groups.filter((g) => myGroupIds.has(g.id));
  const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const cm = now.getMonth(), cy = now.getFullYear();
  const inMonth = (iso) => { const d = new Date(iso); return d.getMonth() === cm && d.getFullYear() === cy; };

  const groupBalances = {};
  let totalSpend = 0, totalOwed = 0, totalOwe = 0;
  for (const group of groups) {
    const members = tables.group_members.filter((m) => m.group_id === group.id)
      .map((m) => tables.users.find((u) => u.id === m.user_id)).filter(Boolean);
    const expenses = tables.expenses.filter((e) => e.group_id === group.id).sort(byDateDesc);
    const settlements = tables.settlements.filter((s) => s.group_id === group.id).sort(byDateDesc);
    const expIds = new Set(expenses.map((e) => e.id));
    const splits = tables.expense_splits.filter((s) => expIds.has(s.expense_id));
    const { balances, debts } = legacyComputeBalances(members, expenses, settlements, splits);
    const myBal = balances.find((b) => b.user_id === userId);
    let owed = 0, owe = 0;
    debts.forEach((d) => { if (d.to === userId) owed += d.amount; if (d.from === userId) owe += d.amount; });
    groupBalances[group.id] = { owed, owe, net: myBal ? myBal.net_balance : 0 };
    totalOwed += owed; totalOwe += owe;
    const thisMonth = expenses.filter((e) => inMonth(e.date));
    if (group.name.toLowerCase().includes('personal')) {
      thisMonth.forEach((e) => { totalSpend += Number(e.amount); });
    } else {
      thisMonth.forEach((e) => {
        const mySplit = splits.find((s) => s.expense_id === e.id && s.user_id === userId);
        if (mySplit) totalSpend += Number(mySplit.amount_owed);
      });
    }
  }
  let totalSaved = 0;
  tables.savings.filter((s) => s.user_id === userId).forEach((s) => { if (inMonth(s.date)) totalSaved += Number(s.amount_saved); });
  return { groupIds: groups.map((g) => g.id), groupBalances, totalMonthSpend: totalSpend, netOwed: totalOwed, netOwe: totalOwe, totalSavedMonth: totalSaved };
}

// ------------------------------------------------------------------
// Dataset builders
// ------------------------------------------------------------------

function seedLargeGroup(groupId, count, { sameDate = false } = {}) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: `exp_${groupId}_${pad(i)}`,
      group_id: groupId,
      title: `Expense ${i}`,
      amount: 10 + (i % 7),
      paid_by: i % 2 ? 'u_a' : 'u_b',
      category_id: 'food',
      date: sameDate ? '2026-05-01T10:00:00.000Z' : new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(),
      created_at: '2026-01-01T00:00:00.000Z',
    });
  }
  // Shuffle insertion order so ordering must come from the query, not the table
  const rnd = mulberry32(7);
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

/** Random multi-member group data with uneven splits, non-member noise and settlements. */
function randomGroupData(seed, { members = 4, expenses = 60, settlements = 8 } = {}) {
  const rnd = mulberry32(seed);
  const mems = Array.from({ length: members }, (_, i) => user(`m${seed}_${i}`, `Member ${i}`));
  const outsider = user(`outsider_${seed}`);
  const exps = [], splits = [], sets = [];
  for (let i = 0; i < expenses; i++) {
    const payer = rnd() < 0.05 ? outsider : mems[Math.floor(rnd() * members)];
    const amount = Math.round((1 + rnd() * 5000) * 100) / 100;
    const id = `e${seed}_${pad(i)}`;
    exps.push({ id, group_id: 'g', title: 't', amount, paid_by: payer.id, category_id: 'food', date: new Date(Date.UTC(2026, 0, 1) + i * 3600000).toISOString(), created_at: '' });
    const participants = mems.filter(() => rnd() < 0.7);
    if (participants.length === 0) participants.push(mems[0]);
    const share = Math.floor((amount / participants.length) * 100) / 100;
    participants.forEach((p, k) => {
      const owed = k === 0 ? Math.round((amount - share * (participants.length - 1)) * 100) / 100 : share;
      splits.push({ id: `s${seed}_${pad(i)}_${k}`, expense_id: id, user_id: p.id, amount_owed: owed, is_paid: false });
    });
    if (rnd() < 0.05) splits.push({ id: `s${seed}_${pad(i)}_x`, expense_id: id, user_id: outsider.id, amount_owed: 1, is_paid: false });
  }
  for (let i = 0; i < settlements; i++) {
    const from = mems[Math.floor(rnd() * members)];
    const to = mems[Math.floor(rnd() * members)];
    sets.push({ id: `t${seed}_${i}`, group_id: 'g', paid_by: from.id, paid_to: to.id, amount: Math.round(rnd() * 2000 * 100) / 100, date: new Date(Date.UTC(2026, 2, 1) + i * 1000).toISOString() });
  }
  return { members: mems, expenses: exps, splits, settlements: sets };
}

// ==================================================================
// 1. Pagination
// ==================================================================
describe('fetchAllRows pagination', () => {
  beforeEach(() => fake.reset());

  test('returns all 2,500 rows across 3 pages with deterministic, non-overlapping ranges', async () => {
    fake.reset({ expenses: seedLargeGroup('g1', 2500) });
    const rows = await fetchAllRows(() =>
      DBServiceQuery('expenses').eq('group_id', 'g1').order('date', { ascending: false }).order('id', { ascending: true })
    );
    assert.equal(rows.length, 2500);
    assert.equal(new Set(rows.map((r) => r.id)).size, 2500);
    assert.deepEqual(fake.calls.map((c) => c.range), [[0, 999], [1000, 1999], [2000, 2999]]);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].date >= rows[i].date, 'sorted newest first');
  });

  test('the fake really truncates an unpaged query at 1,000 rows (the bug being fixed)', async () => {
    fake.reset({ expenses: seedLargeGroup('g1', 2500) });
    const { data } = await DBServiceQuery('expenses').eq('group_id', 'g1');
    assert.equal(data.length, 1000);
  });

  test('exactly PAGE_SIZE rows: one full page then one empty page', async () => {
    fake.reset({ expenses: seedLargeGroup('g1', PAGE_SIZE) });
    const rows = await fetchAllRows(() => DBServiceQuery('expenses').order('id', { ascending: true }));
    assert.equal(rows.length, PAGE_SIZE);
    assert.equal(fake.calls.length, 2);
  });

  test('empty result: single request, empty array', async () => {
    const rows = await fetchAllRows(() => DBServiceQuery('expenses').order('id', { ascending: true }));
    assert.deepEqual(rows, []);
    assert.equal(fake.calls.length, 1);
  });

  test('ties on the sort key are broken by id, so pages never overlap or skip', async () => {
    fake.reset({ expenses: seedLargeGroup('g1', 2100, { sameDate: true }) });
    const rows = await DBService.getGroupExpenses('g1');
    assert.equal(rows.length, 2100);
    const ids = rows.map((r) => r.id);
    assert.deepEqual(ids, [...ids].sort(), 'same-date rows ordered by id ascending');
  });

  test('a failure on a later page throws and returns no partial data', async () => {
    fake.reset({ expenses: seedLargeGroup('g1', 2500) });
    fake.failWhen((c) => c.range && c.range[0] === 1000);
    await assert.rejects(
      fetchAllRows(() => DBServiceQuery('expenses').order('id', { ascending: true })),
      { message: /injected failure/ }
    );
  });

  test('a row shifting across a page boundary is not returned twice', async () => {
    let call = 0;
    const pages = [
      [{ id: 'a' }, { id: 'b' }],
      [{ id: 'b' }, { id: 'c' }], // 'b' shifted because a row was inserted before it
      [{ id: 'd' }],
    ];
    const rows = await fetchAllRows(() => ({ range: async () => ({ data: pages[call++], error: null }) }), 2);
    assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'c', 'd']);
  });

  test('every paged DBService query has a deterministic order ending in a unique id', async () => {
    fake.reset({
      users: [user('u_a'), user('u_b')],
      groups: [{ id: 'g1', name: 'Trip', created_by: 'u_a', created_at: '', is_archived: false }],
      group_members: [{ id: 'gm1', group_id: 'g1', user_id: 'u_a' }, { id: 'gm2', group_id: 'g1', user_id: 'u_b' }],
      expenses: seedLargeGroup('g1', 5),
    });
    await DBService.getGroupTransactionsAndBalances('g1');
    await DBService.getExpensesByGroupIds(['g1']);
    await DBService.getSettlementsByGroupIds(['g1']);
    await DBService.getMembersByGroupIds(['g1']);
    await DBService.getSavings('u_a');
    const paged = fake.calls.filter((c) => c.range);
    assert.ok(paged.length >= 8);
    for (const c of paged) {
      const last = c.orders[c.orders.length - 1];
      assert.ok(last && last.col === 'id', `${c.table} query must end its ORDER BY with id`);
    }
  });
});

// Shorthand to build a raw query on the fake client (same object db.ts uses)
function DBServiceQuery(table) {
  return fakeClient.from(table).select('*');
}

// ==================================================================
// 2. Chunking
// ==================================================================
describe('chunking', () => {
  test('chunkArray boundaries', () => {
    assert.deepEqual(chunkArray([], 100), []);
    for (const [n, expected] of [[1, [1]], [99, [99]], [100, [100]], [101, [100, 1]], [250, [100, 100, 50]]]) {
      const items = Array.from({ length: n }, (_, i) => i);
      const chunks = chunkArray(items, 100);
      assert.deepEqual(chunks.map((c) => c.length), expected, `n=${n}`);
      assert.deepEqual(chunks.flat(), items);
    }
    assert.throws(() => chunkArray([1], 0));
  });

  test('mapWithConcurrency keeps order and respects the limit', async () => {
    let active = 0, peak = 0;
    const out = await mapWithConcurrency([5, 1, 4, 2, 3, 0], 2, async (x) => {
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, x));
      active--;
      return x * 10;
    });
    assert.deepEqual(out, [50, 10, 40, 20, 30, 0]);
    assert.ok(peak <= 2);
    assert.deepEqual(await mapWithConcurrency([], 4, async (x) => x), []);
  });

  test('mapWithConcurrency rejects on failure', async () => {
    await assert.rejects(mapWithConcurrency([1, 2, 3], 2, async (x) => { if (x === 2) throw new Error('boom'); return x; }), /boom/);
  });
});

describe('getExpenseSplits chunked queries', () => {
  beforeEach(() => fake.reset());

  function seedSplits(expenseCount, perExpense) {
    const splits = [];
    for (let e = 0; e < expenseCount; e++) {
      for (let k = 0; k < perExpense; k++) {
        splits.push({ id: `sp_${pad(e)}_${pad(k, 3)}`, expense_id: `e_${pad(e)}`, user_id: `u${k}`, amount_owed: 1, is_paid: false });
      }
    }
    return splits;
  }

  for (const n of [0, 1, 99, 100, 101, 250]) {
    test(`${n} expense ids -> ${Math.ceil(n / 100)} chunk request(s), none over 100 ids`, async () => {
      fake.reset({ expense_splits: seedSplits(n, 2) });
      const ids = Array.from({ length: n }, (_, i) => `e_${pad(i)}`);
      const splits = await DBService.getExpenseSplits(ids);
      assert.equal(splits.length, n * 2);
      const calls = fake.callsTo('expense_splits');
      assert.equal(calls.length, Math.ceil(n / 100));
      for (const c of calls) assert.ok(c.filters[0].val.length <= 100);
    });
  }

  test('a chunk holding more than 1,000 split rows is paged (100 expenses x 12 splits)', async () => {
    fake.reset({ expense_splits: seedSplits(100, 12) });
    const ids = Array.from({ length: 100 }, (_, i) => `e_${pad(i)}`);
    const splits = await DBService.getExpenseSplits(ids);
    assert.equal(splits.length, 1200);
    assert.equal(fake.callsTo('expense_splits').length, 2);
  });

  test('duplicate expense ids are queried once', async () => {
    fake.reset({ expense_splits: seedSplits(3, 1) });
    const splits = await DBService.getExpenseSplits(['e_000000', 'e_000000', 'e_000001']);
    assert.equal(splits.length, 2);
  });

  test('failure of any chunk returns [] (existing contract), never a partial list', async () => {
    fake.reset({ expense_splits: seedSplits(250, 1) });
    fake.failWhen((c) => c.table === 'expense_splits' && c.filters[0].val.includes('e_000150'));
    const ids = Array.from({ length: 250 }, (_, i) => `e_${pad(i)}`);
    const { result, count } = await withSilencedErrors(() => DBService.getExpenseSplits(ids));
    assert.deepEqual(result, []);
    assert.equal(count, 1);
  });
});

// ==================================================================
// 3. Balance engine
// ==================================================================
describe('computeGroupBalances', () => {
  test('hand-checked 4-member scenario with uneven splits and settlements', () => {
    const members = [user('a', 'A'), user('b', 'B'), user('c', 'C'), user('d', 'D')];
    const expenses = [
      { id: 'e1', paid_by: 'a', amount: 1200 }, // split equally a,b,c,d (300 each)
      { id: 'e2', paid_by: 'b', amount: 90 },   // split b 30, c 60
      { id: 'e3', paid_by: 'c', amount: '100.50' }, // numeric strings, as Postgres NUMERIC may arrive
    ];
    const splits = [
      { expense_id: 'e1', user_id: 'a', amount_owed: 300 },
      { expense_id: 'e1', user_id: 'b', amount_owed: 300 },
      { expense_id: 'e1', user_id: 'c', amount_owed: 300 },
      { expense_id: 'e1', user_id: 'd', amount_owed: 300 },
      { expense_id: 'e2', user_id: 'b', amount_owed: 30 },
      { expense_id: 'e2', user_id: 'c', amount_owed: 60 },
      { expense_id: 'e3', user_id: 'd', amount_owed: '100.50' },
    ];
    const settlements = [{ paid_by: 'd', paid_to: 'a', amount: 200 }];

    const { balances, debts } = computeGroupBalances(members, expenses, settlements, splits);
    // a: +1200 -300 -200(received settlement) = 700
    // b: +90 -300 -30 = -240
    // c: +100.5 -300 -60 = -259.5
    // d: -300 -100.5 +200 = -200.5
    assert.deepEqual(balances.map((b) => [b.user_id, b.net_balance]), [['a', 700], ['b', -240], ['c', -259.5], ['d', -200.5]]);
    assert.deepEqual(debts.map((d) => [d.from, d.to, d.amount]), [['c', 'a', 259.5], ['b', 'a', 240], ['d', 'a', 200.5]]);
    const sum = balances.reduce((s, b) => s + b.net_balance, 0);
    approxEqual(sum, 0, 'balances sum to zero');
  });

  test('chains of creditors/debtors are simplified', () => {
    const members = [user('a'), user('b'), user('c')];
    const expenses = [{ id: 'e1', paid_by: 'a', amount: 90 }, { id: 'e2', paid_by: 'b', amount: 30 }];
    const splits = [
      { expense_id: 'e1', user_id: 'a', amount_owed: 30 }, { expense_id: 'e1', user_id: 'b', amount_owed: 30 }, { expense_id: 'e1', user_id: 'c', amount_owed: 30 },
      { expense_id: 'e2', user_id: 'a', amount_owed: 10 }, { expense_id: 'e2', user_id: 'b', amount_owed: 10 }, { expense_id: 'e2', user_id: 'c', amount_owed: 10 },
    ];
    const { debts } = computeGroupBalances(members, expenses, [], splits);
    assert.deepEqual(debts.map((d) => [d.from, d.to, d.amount]), [['c', 'a', 40], ['b', 'a', 10]]);
  });

  test('a balance of exactly 0.01 is not a creditor (threshold is strictly > 0.01)', () => {
    const members = [user('a'), user('b'), user('c')];
    const expenses = [{ id: 'e1', paid_by: 'a', amount: 0.01 }, { id: 'e2', paid_by: 'c', amount: 0.99 }];
    const splits = [{ expense_id: 'e1', user_id: 'b', amount_owed: 0.01 }, { expense_id: 'e2', user_id: 'b', amount_owed: 0.99 }];
    const { balances, debts } = computeGroupBalances(members, expenses, [], splits);
    assert.deepEqual(balances.map((b) => b.net_balance), [0.01, -1, 0.99]);
    assert.deepEqual(debts.map((d) => [d.from, d.to, d.amount]), [['b', 'c', 0.99]], 'no 0.01 debt to a');
    assert.deepStrictEqual(debts, legacyComputeBalances(members, expenses, [], splits).debts);
  });

  test('users outside the member list are ignored (as before)', () => {
    const members = [user('a'), user('b')];
    const expenses = [{ id: 'e1', paid_by: 'ghost', amount: 100 }];
    const splits = [{ expense_id: 'e1', user_id: 'a', amount_owed: 50 }, { expense_id: 'e1', user_id: 'ghost', amount_owed: 50 }];
    const settlements = [{ paid_by: 'ghost', paid_to: 'b', amount: 5 }];
    const { balances } = computeGroupBalances(members, expenses, settlements, splits);
    assert.deepEqual(balances.map((b) => b.net_balance), [-50, -5]);
  });

  test('splits for expenses not in the list are ignored', () => {
    const { balances } = computeGroupBalances([user('a')], [], [], [{ expense_id: 'other', user_id: 'a', amount_owed: 10 }]);
    assert.equal(balances[0].net_balance, 0);
  });

  test('empty datasets', () => {
    assert.deepEqual(computeGroupBalances([], [], [], []), { balances: [], debts: [] });
    const { balances, debts } = computeGroupBalances([user('a'), user('b')], [], [], []);
    assert.deepEqual(balances.map((b) => b.net_balance), [0, 0]);
    assert.deepEqual(debts, []);
  });

  test('identical to the legacy implementation on 200 random datasets', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const d = randomGroupData(seed, { members: 2 + (seed % 6), expenses: 5 + (seed % 80), settlements: seed % 10 });
      const next = computeGroupBalances(d.members, d.expenses, d.settlements, d.splits);
      const legacy = legacyComputeBalances(d.members, d.expenses, d.settlements, d.splits);
      assert.deepStrictEqual(next, legacy, `seed ${seed}`);
    }
  });
});

// ==================================================================
// 4. DBService balance + group loaders against the fake
// ==================================================================
function seedSharedGroup({ expenseCount = 30, seed = 42 } = {}) {
  const d = randomGroupData(seed, { members: 4, expenses: expenseCount, settlements: 6 });
  const gid = 'g_shared';
  return {
    gid,
    data: d,
    tables: {
      users: [...d.members, user(`outsider_${seed}`)],
      groups: [{ id: gid, name: 'Flat', created_by: d.members[0].id, created_at: '', is_archived: false }],
      group_members: d.members.map((m, i) => ({ id: `gm_${pad(i)}`, group_id: gid, user_id: m.id, joined_at: '' })),
      expenses: d.expenses.map((e) => ({ ...e, group_id: gid })),
      expense_splits: d.splits,
      settlements: d.settlements.map((s) => ({ ...s, group_id: gid })),
    },
  };
}

describe('calculateBalances / getGroupTransactionsAndBalances', () => {
  beforeEach(() => fake.reset());

  test('calculateBalances matches the legacy result on a small group', async () => {
    const { gid, data, tables } = seedSharedGroup();
    fake.reset(tables);
    const got = await DBService.calculateBalances(gid);
    const expected = legacyComputeBalances(data.members, [...tables.expenses].sort((a, b) => (a.date < b.date ? 1 : -1)), tables.settlements, data.splits);
    assert.deepStrictEqual(got, expected);
  });

  test('calculateBalances is correct past 1,000 expenses (previously truncated)', async () => {
    const { gid, data, tables } = seedSharedGroup({ expenseCount: 1800, seed: 9 });
    fake.reset(tables);
    const got = await DBService.calculateBalances(gid);
    const full = legacyComputeBalances(data.members, [...tables.expenses].sort((a, b) => (a.date < b.date ? 1 : -1)), tables.settlements, data.splits);
    assert.deepStrictEqual(got, full);

    // What the old single-query code would have seen: only the newest 1,000 expenses
    const truncated = [...tables.expenses].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 1000);
    const old = legacyComputeBalances(data.members, truncated, tables.settlements, data.splits);
    assert.notDeepStrictEqual(old.balances, full.balances, 'truncation changes balances, which this fix prevents');
  });

  test('getGroupTransactionsAndBalances: same balances, merged newest-first transactions', async () => {
    const { gid, tables } = seedSharedGroup();
    fake.reset(tables);
    const combined = await DBService.getGroupTransactionsAndBalances(gid);
    const separate = await DBService.calculateBalances(gid);
    assert.deepStrictEqual({ balances: combined.balances, debts: combined.debts }, separate);
    assert.equal(combined.members.length, 4);
    assert.equal(combined.transactions.length, tables.expenses.length + tables.settlements.length);
    for (let i = 1; i < combined.transactions.length; i++) {
      assert.ok(new Date(combined.transactions[i - 1].date) >= new Date(combined.transactions[i].date));
    }
  });

  test('getGroupTransactionsAndBalances only queries the requested group', async () => {
    const { gid, tables } = seedSharedGroup();
    tables.expenses.push({ id: 'foreign', group_id: 'g_other', title: 'x', amount: 999, paid_by: tables.users[0].id, category_id: 'food', date: '2026-06-01T00:00:00.000Z', created_at: '' });
    fake.reset(tables);
    const res = await DBService.getGroupTransactionsAndBalances(gid);
    assert.ok(!res.transactions.some((t) => t.id === 'foreign'));
    for (const c of fake.calls.filter((c) => c.table !== 'expense_splits')) {
      assert.deepEqual(c.filters.map((f) => [f.op, f.col, f.val]), [['eq', 'group_id', gid]]);
    }
  });

  test('getGroupTransactionsAndBalances throws on a failed query instead of showing wrong balances', async () => {
    const { gid, tables } = seedSharedGroup();
    fake.reset(tables);
    fake.failWhen((c) => c.table === 'expense_splits');
    await assert.rejects(DBService.getGroupTransactionsAndBalances(gid), { message: /injected failure/ });
  });

  for (const table of ['group_members', 'expenses', 'settlements', 'expense_splits']) {
    test(`calculateBalances throws when ${table} fails (never a partial/zero balance)`, async () => {
      const { gid, tables } = seedSharedGroup();
      fake.reset(tables);
      fake.failWhen((c) => c.table === table);
      await assert.rejects(DBService.calculateBalances(gid), { message: /injected failure/ });
    });
  }

  test('empty group', async () => {
    fake.reset({ groups: [{ id: 'g0', name: 'Empty', created_by: 'x', created_at: '', is_archived: false }] });
    assert.deepEqual(await DBService.calculateBalances('g0'), { balances: [], debts: [] });
    assert.deepEqual(await DBService.getGroupTransactionsAndBalances('g0'), { members: [], transactions: [], balances: [], debts: [] });
    assert.equal(fake.callsTo('expense_splits').length, 0, 'no split query without expenses');
  });
});

describe('getGroupById / isGroupMember', () => {
  beforeEach(() => fake.reset({
    groups: [{ id: 'g1', name: 'Trip', created_by: 'a', created_at: '', is_archived: null }],
    group_members: [{ id: 'gm1', group_id: 'g1', user_id: 'a' }],
  }));

  test('getGroupById returns the normalised group or null', async () => {
    const g = await DBService.getGroupById('g1');
    assert.equal(g.id, 'g1');
    assert.equal(g.is_archived, false);
    assert.equal(await DBService.getGroupById('missing'), null);
  });

  test('getGroupById throws on error (so "missing" and "failed" are distinguishable)', async () => {
    fake.failWhen((c) => c.table === 'groups');
    await assert.rejects(DBService.getGroupById('g1'), { message: /injected failure/ });
  });

  test('isGroupMember: member, non-member, other group, empty ids', async () => {
    assert.equal(await DBService.isGroupMember('g1', 'a'), true);
    assert.equal(await DBService.isGroupMember('g1', 'b'), false);
    assert.equal(await DBService.isGroupMember('g2', 'a'), false);
    assert.equal(await DBService.isGroupMember('', 'a'), false);
    assert.equal(await DBService.isGroupMember('g1', ''), false);
  });

  test('isGroupMember throws on error (callers load nothing: fail closed)', async () => {
    fake.failWhen((c) => c.table === 'group_members');
    await assert.rejects(DBService.isGroupMember('g1', 'a'), { message: /injected failure/ });
  });
});

// ==================================================================
// 5. Multi-group batch loaders: scoping and failures
// ==================================================================
describe('multi-group batch loaders', () => {
  const tables = () => ({
    users: [user('a'), user('b'), user('c'), user('x')],
    groups: ['g1', 'g2', 'g3'].map((id) => ({ id, name: id, created_by: 'a', created_at: '', is_archived: false })),
    group_members: [
      { id: 'gm1', group_id: 'g1', user_id: 'a' }, { id: 'gm2', group_id: 'g1', user_id: 'b' },
      { id: 'gm3', group_id: 'g2', user_id: 'a' }, { id: 'gm4', group_id: 'g2', user_id: 'c' },
      { id: 'gm5', group_id: 'g3', user_id: 'x' }, // a is NOT in g3
    ],
    expenses: [
      { id: 'e1', group_id: 'g1', amount: 10, paid_by: 'a', date: '2026-03-01T00:00:00.000Z' },
      { id: 'e2', group_id: 'g1', amount: 20, paid_by: 'b', date: '2026-03-15T00:00:00.000Z' },
      { id: 'e3', group_id: 'g2', amount: 30, paid_by: 'c', date: '2026-03-31T23:59:59.000Z' },
      { id: 'e4', group_id: 'g2', amount: 40, paid_by: 'a', date: '2026-04-01T00:00:00.000Z' },
      { id: 'e5', group_id: 'g3', amount: 50, paid_by: 'x', date: '2026-03-10T00:00:00.000Z' },
    ],
    settlements: [
      { id: 's1', group_id: 'g1', paid_by: 'b', paid_to: 'a', amount: 5, date: '2026-03-02T00:00:00.000Z' },
      { id: 's2', group_id: 'g3', paid_by: 'x', paid_to: 'x', amount: 5, date: '2026-03-02T00:00:00.000Z' },
    ],
  });
  beforeEach(() => fake.reset(tables()));

  test('getExpensesByGroupIds returns only the requested groups, newest first', async () => {
    const rows = await DBService.getExpensesByGroupIds(['g1', 'g2']);
    assert.deepEqual(rows.map((r) => r.id), ['e4', 'e3', 'e2', 'e1']);
    assert.ok(!rows.some((r) => r.group_id === 'g3'));
  });

  test('getExpensesByGroupIds date bounds are inclusive', async () => {
    const rows = await DBService.getExpensesByGroupIds(['g1', 'g2'], {
      startIso: '2026-03-15T00:00:00.000Z',
      endIso: '2026-03-31T23:59:59.000Z',
    });
    assert.deepEqual(rows.map((r) => r.id), ['e3', 'e2']);
    const onlyStart = await DBService.getExpensesByGroupIds(['g2'], { startIso: '2026-04-01T00:00:00.000Z' });
    assert.deepEqual(onlyStart.map((r) => r.id), ['e4']);
  });

  test('getSettlementsByGroupIds is scoped to the requested groups', async () => {
    const rows = await DBService.getSettlementsByGroupIds(['g1', 'g2']);
    assert.deepEqual(rows.map((r) => r.id), ['s1']);
  });

  test('getMembersByGroupIds returns the distinct union for the requested groups only', async () => {
    const rows = await DBService.getMembersByGroupIds(['g1', 'g2', 'g1']);
    assert.deepEqual(rows.map((u) => u.id).sort(), ['a', 'b', 'c']);
  });

  test('empty id lists make no request', async () => {
    assert.deepEqual(await DBService.getExpensesByGroupIds([]), []);
    assert.deepEqual(await DBService.getSettlementsByGroupIds([]), []);
    assert.deepEqual(await DBService.getMembersByGroupIds([]), []);
    assert.equal(fake.calls.length, 0);
  });

  test('query failures throw (an empty list would read as "no spend")', async () => {
    fake.failWhen(() => true);
    await assert.rejects(DBService.getExpensesByGroupIds(['g1']), { message: /injected failure/ });
    await assert.rejects(DBService.getSettlementsByGroupIds(['g1']), { message: /injected failure/ });
    await assert.rejects(DBService.getMembersByGroupIds(['g1']), { message: /injected failure/ });
  });

  test('every loader query filters on exactly the ids it was given', async () => {
    await DBService.getExpensesByGroupIds(['g1']);
    await DBService.getSettlementsByGroupIds(['g1']);
    await DBService.getMembersByGroupIds(['g1']);
    for (const c of fake.calls) {
      const groupFilter = c.filters.find((f) => f.col === 'group_id');
      assert.deepEqual(groupFilter.val, ['g1']);
    }
  });
});

// ==================================================================
// 6. Dashboard
// ==================================================================
function monthName(d) {
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** Multi-group dataset for user 'me', dated relative to the real current month. */
function dashboardTables(groupCount = 5, seed = 3) {
  const rnd = mulberry32(seed);
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const users = [user('me', 'Me'), user('p1'), user('p2'), user('p3'), user('stranger')];
  const groups = [], group_members = [], expenses = [], expense_splits = [], settlements = [];
  let gm = 0, ei = 0;

  const addGroup = (id, name, memberIds, extra = {}) => {
    groups.push({ id, name, created_by: memberIds[0], created_at: '', is_archived: false, archived_at: null, ...extra });
    for (const uid of memberIds) group_members.push({ id: `gm_${pad(gm++)}`, group_id: id, user_id: uid, joined_at: '' });
  };

  addGroup('g_personal_now', `Personal - ${monthName(now)}`, ['me']);
  for (let g = 0; g < groupCount; g++) addGroup(`g_shared_${g}`, `Shared ${g}`, ['me', 'p1', 'p2', 'p3'].slice(0, 2 + (g % 3)));
  addGroup('g_foreign', 'Strangers only', ['stranger', 'p1']); // 'me' is not a member

  for (const grp of groups) {
    const members = group_members.filter((x) => x.group_id === grp.id).map((x) => x.user_id);
    const n = 10 + Math.floor(rnd() * 20);
    for (let i = 0; i < n; i++) {
      const thisMonth = rnd() < 0.6;
      const date = thisMonth
        ? new Date(y, m, 1 + Math.floor(rnd() * 25), 12, 0, ei % 60)
        : new Date(y, m - 1, 1 + Math.floor(rnd() * 25), 12, 0, ei % 60);
      date.setMilliseconds(ei % 1000); // unique timestamps
      const amount = Math.round((5 + rnd() * 900) * 100) / 100;
      const id = `e_${pad(ei++)}`;
      expenses.push({ id, group_id: grp.id, title: 't', amount, paid_by: members[Math.floor(rnd() * members.length)], category_id: 'food', date: date.toISOString(), created_at: '' });
      // Uneven weighted shares (1, 2, 3, ...) so each member's split differs
      const weights = members.map((_, k) => k + 1);
      const totalW = weights.reduce((a, b) => a + b, 0);
      // Pushed in reverse member order so "my" split is never simply the first row
      [...members].reverse().forEach((uid) => { const k = members.indexOf(uid); expense_splits.push({ id: `sp_${id}_${k}`, expense_id: id, user_id: uid, amount_owed: Math.round((amount * weights[k] / totalW) * 100) / 100, is_paid: false }); });
    }
    if (members.length > 1) {
      settlements.push({ id: `st_${grp.id}`, group_id: grp.id, paid_by: members[1], paid_to: members[0], amount: 12.34, date: new Date(y, m, 2).toISOString() });
    }
  }

  const savings = [
    { id: 'sv1', user_id: 'me', title: 'skip', amount_saved: 100, category: 'food', date: new Date(y, m, 3).toISOString() },
    { id: 'sv2', user_id: 'me', title: 'skip', amount_saved: 50.5, category: 'food', date: new Date(y, m, 4).toISOString() },
    { id: 'sv3', user_id: 'me', title: 'old', amount_saved: 999, category: 'food', date: new Date(y, m - 1, 4).toISOString() },
    { id: 'sv4', user_id: 'stranger', title: 'x', amount_saved: 777, category: 'food', date: new Date(y, m, 4).toISOString() },
  ];

  return { users, groups, group_members, expenses, expense_splits, settlements, savings };
}

function assertDashboardMatchesLegacy(got, legacy) {
  assert.deepEqual(got.groups.map((g) => g.id), legacy.groupIds);
  assert.deepEqual(Object.keys(got.groupBalances).sort(), Object.keys(legacy.groupBalances).sort());
  for (const gid of Object.keys(legacy.groupBalances)) {
    const a = got.groupBalances[gid], b = legacy.groupBalances[gid];
    assert.equal(a.net, b.net, `${gid} net`);
    approxEqual(a.owed, b.owed, `${gid} owed`);
    approxEqual(a.owe, b.owe, `${gid} owe`);
  }
  approxEqual(got.totalMonthSpend, legacy.totalMonthSpend, 'totalMonthSpend');
  approxEqual(got.netOwed, legacy.netOwed, 'netOwed');
  approxEqual(got.netOwe, legacy.netOwe, 'netOwe');
  approxEqual(got.totalSavedMonth, legacy.totalSavedMonth, 'totalSavedMonth');
}

describe('buildDashboardSummary (pure)', () => {
  test('rows belonging to groups outside the list are ignored even if passed in', () => {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), 5).toISOString();
    const summary = core.buildDashboardSummary({
      userId: 'me',
      groups: [{ id: 'g1', name: 'Shared', created_by: 'me', created_at: '' }],
      memberRows: [
        { group_id: 'g1', users: user('me') }, { group_id: 'g1', users: user('p') },
        { group_id: 'g2', users: user('me') }, { group_id: 'g2', users: user('q') },
        { group_id: 'g1', users: null },
      ],
      expenses: [
        { id: 'e1', group_id: 'g1', amount: 100, paid_by: 'p', date: d },
        { id: 'e2', group_id: 'g2', amount: 999, paid_by: 'q', date: d },
      ],
      settlements: [{ id: 's2', group_id: 'g2', paid_by: 'me', paid_to: 'q', amount: 50, date: d }],
      splits: [
        { expense_id: 'e1', user_id: 'p', amount_owed: 40 },
        { expense_id: 'e1', user_id: 'me', amount_owed: 60 },
        { expense_id: 'e2', user_id: 'me', amount_owed: 999 },
        { expense_id: 'unknown', user_id: 'me', amount_owed: 1 },
      ],
      savings: [],
      now,
    });
    assert.deepEqual(Object.keys(summary.groupBalances), ['g1']);
    assert.deepEqual(summary.groupBalances.g1, { owed: 0, owe: 60, net: -60 });
    assert.equal(summary.totalMonthSpend, 60, 'my split only, foreign expense excluded');
    assert.equal(summary.netOwe, 60);
  });

  test('personal groups count the full amount; shared groups only my split; other months ignored', () => {
    const now = new Date(2026, 5, 15);
    const thisMonth = new Date(2026, 5, 2).toISOString();
    const lastMonth = new Date(2026, 4, 28).toISOString();
    const summary = core.buildDashboardSummary({
      userId: 'me',
      groups: [
        { id: 'p', name: 'Personal - June 2026', created_by: 'me', created_at: '' },
        { id: 's', name: 'Flat', created_by: 'me', created_at: '' },
      ],
      memberRows: [{ group_id: 'p', users: user('me') }, { group_id: 's', users: user('me') }, { group_id: 's', users: user('o') }],
      expenses: [
        { id: 'p1', group_id: 'p', amount: 250, paid_by: 'me', date: thisMonth },
        { id: 'p2', group_id: 'p', amount: 1000, paid_by: 'me', date: lastMonth },
        { id: 's1', group_id: 's', amount: 300, paid_by: 'o', date: thisMonth },
        { id: 's2', group_id: 's', amount: 80, paid_by: 'me', date: thisMonth }, // no split for me
      ],
      settlements: [],
      splits: [
        { expense_id: 's1', user_id: 'o', amount_owed: 200 },
        { expense_id: 's1', user_id: 'me', amount_owed: 100 },
        { expense_id: 's2', user_id: 'o', amount_owed: 80 },
      ],
      savings: [
        { id: 'v1', user_id: 'me', amount_saved: 30, date: thisMonth },
        { id: 'v2', user_id: 'me', amount_saved: 70, date: lastMonth },
      ],
      now,
    });
    assert.equal(summary.totalMonthSpend, 350); // 250 personal + 100 my split
    assert.equal(summary.totalSavedMonth, 30);
    // shared: me +80 -100 = -20 -> I owe o 20
    assert.deepEqual(summary.groupBalances.s, { owed: 0, owe: 20, net: -20 });
  });
});

describe('getDashboardData', () => {
  beforeEach(() => fake.reset());

  test('figures match the legacy per-group dashboard loop', async () => {
    fake.reset(dashboardTables(5));
    const got = await DBService.getDashboardData('me');
    assertDashboardMatchesLegacy(got, legacyDashboard(fake.tables, 'me'));
    approxEqual(got.totalSavedMonth, 150.5, 'only my savings from this month');
  });

  test('matches legacy on 25 random datasets', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      fake.reset(dashboardTables(1 + (seed % 7), seed));
      const got = await DBService.getDashboardData('me');
      assertDashboardMatchesLegacy(got, legacyDashboard(fake.tables, 'me'));
    }
  });

  test('never reads or counts groups the user is not a member of', async () => {
    fake.reset(dashboardTables(3));
    const got = await DBService.getDashboardData('me');
    assert.ok(!got.groups.some((g) => g.id === 'g_foreign'));
    assert.ok(!('g_foreign' in got.groupBalances));
    const myGroupIds = got.groups.map((g) => g.id).sort();
    for (const c of fake.calls.filter((c) => ['expenses', 'settlements'].includes(c.table) || (c.table === 'group_members' && c.columns.includes('users(*)')))) {
      const f = c.filters.find((x) => x.col === 'group_id');
      assert.deepEqual([...f.val].sort(), myGroupIds, `${c.table} scoped to my groups`);
    }
    for (const c of fake.callsTo('expense_splits')) {
      const ids = c.filters[0].val;
      assert.ok(ids.every((id) => fake.tables.expenses.find((e) => e.id === id).group_id !== 'g_foreign'));
    }
    for (const c of fake.callsTo('savings')) assert.deepEqual(c.filters, [{ op: 'eq', col: 'user_id', val: 'me' }]);
  });

  test('constant number of round-trips regardless of group count', async () => {
    const counts = [];
    for (const n of [1, 10, 40]) {
      fake.reset(dashboardTables(n));
      await DBService.getDashboardData('me');
      counts.push(fake.calls.length);
    }
    // groups(2) + savings(1) + members/expenses/settlements(3) + splits(ceil(E/100))
    assert.ok(counts.every((c) => c <= 6 + 10), `round-trips: ${counts}`);
  });

  for (const table of ['group_members', 'groups', 'savings', 'expenses', 'settlements', 'expense_splits']) {
    test(`a failed ${table} query throws (never zero/partial totals or "no groups")`, async () => {
      fake.reset(dashboardTables(3));
      fake.failWhen((c) => c.table === table && c.op === 'select');
      const { result } = await withSilencedErrors(() =>
        DBService.getDashboardData('me').then(() => 'resolved', (e) => e)
      );
      assert.notEqual(result, 'resolved');
      assert.match(result.message, /injected failure/);
    });
  }

  test('new user with no groups: creates the monthly personal group and returns zeros', async () => {
    fake.reset({ users: [user('me')] });
    const got = await DBService.getDashboardData('me');
    assert.equal(got.groups.length, 1);
    assert.equal(got.groups[0].name, `Personal - ${monthName(new Date())}`);
    assert.equal(got.groups[0].is_archived, false);
    assert.deepEqual(got.groupBalances[got.groups[0].id], { owed: 0, owe: 0, net: 0 });
    assert.equal(got.totalMonthSpend, 0);
  });

  test('empty userId returns the empty summary without querying', async () => {
    const got = await DBService.getDashboardData('');
    assert.deepEqual(got, { groups: [], groupBalances: {}, totalMonthSpend: 0, netOwed: 0, netOwe: 0, totalSavedMonth: 0 });
    assert.equal(fake.calls.length, 0);
  });
});

// ==================================================================
// 7. Monthly personal group batched archive
// ==================================================================
describe('ensureMonthlyPersonalGroup', () => {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const prev2 = new Date(now.getFullYear(), now.getMonth() - 2, 15);
  const seed = (extraGroups = []) => {
    const groups = [
      { id: 'old1', name: `Personal - ${monthName(prev)}`, created_by: 'me', created_at: '', is_archived: false },
      { id: 'old2', name: `Personal - ${monthName(prev2)}`, created_by: 'me', created_at: '', is_archived: false },
      { id: 'old3', name: `Personal - ${monthName(prev2)}`, created_by: 'me', created_at: '', is_archived: true, archived_at: '2020-01-01T00:00:00.000Z' },
      { id: 'trip', name: 'Personal trip', created_by: 'me', created_at: '', is_archived: false },
      ...extraGroups,
    ];
    fake.reset({
      users: [user('me')],
      groups,
      group_members: groups.map((g, i) => ({ id: `gm${i}`, group_id: g.id, user_id: 'me' })),
    });
  };

  test('archives all stale monthly groups in ONE update and leaves others alone', async () => {
    seed([{ id: 'cur', name: `Personal - ${monthName(now)}`, created_by: 'me', created_at: '', is_archived: false }]);
    const result = await DBService.ensureMonthlyPersonalGroup('me');
    assert.equal(result.id, 'cur');
    const updates = fake.callsTo('groups', 'update');
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0].filters, [{ op: 'in', col: 'id', val: ['old1', 'old2'] }]);
    const byId = Object.fromEntries(fake.tables.groups.map((g) => [g.id, g]));
    assert.equal(byId.old1.is_archived, true);
    assert.equal(byId.old2.is_archived, true);
    assert.equal(byId.old3.archived_at, '2020-01-01T00:00:00.000Z', 'already-archived group untouched');
    assert.equal(byId.trip.is_archived, false, '"Personal trip" is not a monthly group');
    assert.equal(byId.cur.is_archived, false);
  });

  test('no stale groups -> no update request', async () => {
    fake.reset({ users: [user('me')], groups: [{ id: 'cur', name: `Personal - ${monthName(now)}`, created_by: 'me', created_at: '', is_archived: false }], group_members: [{ id: 'gm', group_id: 'cur', user_id: 'me' }] });
    await DBService.ensureMonthlyPersonalGroup('me');
    assert.equal(fake.callsTo('groups', 'update').length, 0);
  });

  test('unarchives the current month group if it was archived', async () => {
    seed([{ id: 'cur', name: `Personal - ${monthName(now)}`, created_by: 'me', created_at: '', is_archived: true }]);
    const result = await DBService.ensureMonthlyPersonalGroup('me');
    assert.equal(result.is_archived, false);
    assert.equal(fake.tables.groups.find((g) => g.id === 'cur').is_archived, false);
  });

  test('preloaded groups are reused (no refetch) and updated in place, incl. a newly created group', async () => {
    seed();
    const preloaded = await DBService.getGroups('me');
    fake.calls = [];
    const created = await DBService.ensureMonthlyPersonalGroup('me', preloaded);
    assert.equal(fake.callsTo('group_members').length, 0, 'groups not refetched');
    assert.equal(created.name, `Personal - ${monthName(now)}`);
    assert.ok(preloaded.some((g) => g.id === created.id));
    assert.equal(preloaded.find((g) => g.id === 'old1').is_archived, true);
  });

  test('a failed groups read never creates a duplicate monthly group', async () => {
    fake.reset({ users: [user('me')], groups: [{ id: 'cur', name: `Personal - ${monthName(now)}`, created_by: 'me', created_at: '', is_archived: false }], group_members: [{ id: 'gm', group_id: 'cur', user_id: 'me' }] });
    fake.failWhen((c) => c.table === 'group_members' && c.op === 'select');
    const { result } = await withSilencedErrors(() => DBService.ensureMonthlyPersonalGroup('me'));
    assert.equal(result, null);
    assert.equal(fake.callsTo('groups', 'insert').length, 0, 'no group created');
    assert.equal(fake.tables.groups.length, 1);
  });

  test('a failed archive leaves memory unchanged and returns null', async () => {
    seed();
    const preloaded = await DBService.getGroups('me');
    fake.failWhen((c) => c.table === 'groups' && c.op === 'update');
    const { result } = await withSilencedErrors(() => DBService.ensureMonthlyPersonalGroup('me', preloaded));
    assert.equal(result, null);
    assert.equal(preloaded.find((g) => g.id === 'old1').is_archived, false);
    assert.equal(fake.tables.groups.find((g) => g.id === 'old1').is_archived, false);
  });
});

// ==================================================================
// 8. Category cache
// ==================================================================
describe('category cache', () => {
  const custom = [{ id: 'custom_pets_abc', name: 'Pets', icon: '🐶' }, { id: 'food', name: 'Food', icon: '🍔' }];
  beforeEach(() => {
    fake.reset({ categories: custom });
    DBService.invalidateCategoriesCache();
  });

  test('returns defaults + custom, de-duplicating defaults', async () => {
    const cats = await DBService.getCategories();
    assert.equal(cats.filter((c) => c.id === 'food').length, 1);
    assert.equal(cats.at(-1).id, 'custom_pets_abc');
    assert.equal(cats.at(-1).is_custom, true);
  });

  test('second call within the TTL is served from cache', async () => {
    await DBService.getCategories();
    await DBService.getCategories();
    assert.equal(fake.callsTo('categories').length, 1);
  });

  test('concurrent callers share one in-flight request', async () => {
    fake.latencyMs = 5;
    const lists = await Promise.all([DBService.getCategories(), DBService.getCategories(), DBService.getCategories()]);
    assert.equal(fake.callsTo('categories').length, 1);
    assert.deepEqual(lists[0], lists[2]);
  });

  test('expires after 60 seconds', async (t) => {
    let clock = 1_000_000;
    t.mock.method(Date, 'now', () => clock);
    await DBService.getCategories();
    clock += 59_000;
    await DBService.getCategories();
    assert.equal(fake.callsTo('categories').length, 1);
    clock += 2_000;
    await DBService.getCategories();
    assert.equal(fake.callsTo('categories').length, 2);
  });

  test('callers get their own copy: mutating it does not corrupt the cache', async () => {
    const a = await DBService.getCategories();
    a.push({ id: 'junk', name: 'Junk', icon: 'x' });
    const b = await DBService.getCategories();
    assert.ok(!b.some((c) => c.id === 'junk'));
  });

  test('failure: falls back to defaults when nothing cached, and failures are not cached', async () => {
    fake.failWhen((c) => c.table === 'categories');
    const { result } = await withSilencedErrors(() => DBService.getCategories());
    assert.ok(result.every((c) => !c.is_custom));
    fake.failures = [];
    const next = await DBService.getCategories();
    assert.ok(next.some((c) => c.id === 'custom_pets_abc'), 'refetched after failure');
  });

  test('failure after TTL: falls back to the last good list (keeps custom categories)', async (t) => {
    let clock = 1_000_000;
    t.mock.method(Date, 'now', () => clock);
    await DBService.getCategories();
    clock += 61_000;
    fake.failWhen((c) => c.table === 'categories');
    const { result } = await withSilencedErrors(() => DBService.getCategories());
    assert.ok(result.some((c) => c.id === 'custom_pets_abc'));
  });

  test('addCustomCategory updates the cache immediately', async () => {
    await DBService.getCategories();
    const created = await DBService.addCustomCategory('Gym', '🏋️');
    const cats = await DBService.getCategories();
    assert.ok(cats.some((c) => c.id === created.id && c.is_custom));
    assert.equal(fake.callsTo('categories').length, 1, 'served from the updated cache');
  });

  test('a fetch that resolves after addCustomCategory cannot overwrite the newer cache', async () => {
    await DBService.getCategories(); // warm cache (fetch #1)
    // The insert reaches the DB 30ms late; the competing select snapshots immediately but returns 60ms late
    fake.delayBefore = (c) => (c.table === 'categories' && c.op === 'insert' ? 30 : 0);
    fake.delayAfter = (c) => (c.table === 'categories' && c.op === 'select' && fake.callsTo('categories').length === 2 ? 60 : 0);

    const adding = DBService.addCustomCategory('Books', '📚');
    await new Promise((r) => setTimeout(r, 5));
    DBService.invalidateCategoriesCache(); // e.g. a pull-to-refresh while the insert is pending
    const stale = DBService.getCategories(); // fetch #2: snapshot without "Books", resolves last

    const created = await adding;
    const staleList = await stale;
    assert.ok(!staleList.some((c) => c.id === created.id), 'precondition: fetch #2 really was stale');

    fake.delayBefore = fake.delayAfter = null;
    const cats = await DBService.getCategories(); // must not be served from the stale list
    assert.ok(cats.some((c) => c.id === created.id), 'new category visible');
  });

  test('addCustomCategory returns the existing category for a duplicate name (case-insensitive)', async () => {
    const existing = await DBService.addCustomCategory('pets', '🐱');
    assert.equal(existing.id, 'custom_pets_abc');
    assert.equal(fake.callsTo('categories', 'insert').length, 0);
  });
});

// ==================================================================
// 9. Read options: legacy fallback vs strict
// ==================================================================
describe('ReadOptions on legacy list getters', () => {
  beforeEach(() => {
    fake.reset({
      users: [user('me')],
      groups: [{ id: 'g1', name: 'G', created_by: 'me', created_at: '', is_archived: false }],
      group_members: [{ id: 'gm1', group_id: 'g1', user_id: 'me' }],
      savings: [{ id: 'v1', user_id: 'me', amount_saved: 1, date: '2026-01-01T00:00:00.000Z' }],
      budgets: [{ id: 'b1', user_id: 'me', category: 'food', monthly_limit: 100 }],
    });
    fake.failWhen(() => true);
  });

  const cases = [
    ['getGroups', () => DBService.getGroups('me'), () => DBService.getGroups('me', { throwOnError: true })],
    ['getGroupMembers', () => DBService.getGroupMembers('g1'), () => DBService.getGroupMembers('g1', { throwOnError: true })],
    ['getGroupExpenses', () => DBService.getGroupExpenses('g1'), () => DBService.getGroupExpenses('g1', { throwOnError: true })],
    ['getGroupSettlements', () => DBService.getGroupSettlements('g1'), () => DBService.getGroupSettlements('g1', { throwOnError: true })],
    ['getExpenseSplits', () => DBService.getExpenseSplits(['e1']), () => DBService.getExpenseSplits(['e1'], { throwOnError: true })],
    ['getSavings', () => DBService.getSavings('me'), () => DBService.getSavings('me', { throwOnError: true })],
    ['getBudgets', () => DBService.getBudgets('me'), () => DBService.getBudgets('me', { throwOnError: true })],
  ];
  for (const [name, legacy, strict] of cases) {
    test(`${name}: default keeps the [] fallback (logged); throwOnError rejects`, async () => {
      const { result, count } = await withSilencedErrors(legacy);
      assert.deepEqual(result, []);
      assert.equal(count, 1);
      await assert.rejects(strict(), { message: /injected failure/ });
    });
  }

  test('getGroups pages memberships past 1,000 and chunks the groups lookup', async () => {
    fake.failures = [];
    const groups = [], members = [];
    for (let i = 0; i < 1100; i++) {
      groups.push({ id: `g${pad(i)}`, name: `G${i}`, created_by: 'me', created_at: '', is_archived: false });
      members.push({ id: `gm${pad(i)}`, group_id: `g${pad(i)}`, user_id: 'me' });
    }
    fake.reset({ users: [user('me')], groups, group_members: members });
    const got = await DBService.getGroups('me');
    assert.equal(got.length, 1100);
    for (const c of fake.callsTo('groups')) assert.ok(c.filters[0].val.length <= 100);
  });
});
