import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createReadDatabase } from '../src/services/db.ts';
import { createScreenReads } from '../src/services/screenData.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';
import { LatestLoadController } from '../src/utils/latestLoad.ts';
import { ALL_TIME, insightsRanges, monthRange } from '../src/services/dateRanges.ts';
import { emptyHistoryFilters } from '../src/services/spaceCalculations.ts';
import { fake, supabase } from './test-support/fakeSupabase.mjs';

const alice = 'alice';
const bob = 'bob';
const former = 'former';
const personal = 'personal';
const shared = 'shared';
const other = 'other';
const now = new Date(2027, 0, 14);
const range = monthRange(2027, 0);
const previous = monthRange(2026, 11);
const date = range.start.toISOString();
const makeSpace = (id, type) => ({ id, name: id, type, kind: null, archived_at: null, is_archived: false });
const membership = (space_id, user_id, role, status = 'active') => ({ space_id, user_id, role, status });
const expense = (id, space_id, amount, paid_by, when = date) =>
  ({ id, space_id, amount, paid_by, date: when, title: 'January market', category_id: 'food', notes: null });
const split = (expense_id, space_id, user_id, amount_owed) => ({ expense_id, space_id, user_id, amount_owed });
const reads = createScreenReads(createReadDatabase(supabase, (id) => fake.readGeneration(id)));

beforeEach(() => {
  fake.reset({
    spaces: [makeSpace(personal, 'personal'), makeSpace(shared, 'shared'), makeSpace(other, 'personal')],
    space_members: [
      membership(personal, alice, 'owner'), membership(shared, alice, 'owner'),
      membership(shared, bob, 'member'), membership(shared, former, 'member', 'left'),
      membership(other, bob, 'owner'),
    ],
    profiles: [alice, bob, former, 'outsider'].map((id) => ({
      id, display_name: id, avatar: null, deleted_at: id === former ? date : null, unshared_field: 'private fixture field',
    })),
    expenses: [expense('self', personal, 0.1, alice), expense('shared-item', shared, 0.4, bob), expense('hidden', other, 120, bob)],
    expense_splits: [
      split('self', personal, alice, 0.1), split('shared-item', shared, alice, 0.2),
      split('shared-item', shared, bob, 0.1), split('shared-item', shared, former, 0.1), split('hidden', other, bob, 120),
    ],
    settlements: [],
    categories: [
      { id: 'food', name: 'Food', icon: '', space_id: null },
      { id: 'shared-custom', name: 'Shared category', icon: '', space_id: shared },
      { id: 'hidden-custom', name: 'Private category', icon: '', space_id: other },
    ],
    savings: [
      { id: 'mine', user_id: alice, amount_saved: 0.11, title: 'Private saving', note: null, category_id: 'food', date },
      { id: 'bobs-saving', user_id: bob, amount_saved: 900, title: 'Other saving', note: null, category_id: 'food', date },
    ],
    budgets: [
      { id: 'my-budget', user_id: alice, monthly_limit: 10, category_id: 'food' },
      { id: 'their-budget', user_id: bob, monthly_limit: 99, category_id: 'food' },
    ],
  });
  fake.signInAs(alice);
});

test('workspace lists only active spaces and authorized profile projections, without reading ledgers', async () => {
  const view = await reads.workspace(alice);
  assert.deepEqual(view.spaces.map((row) => row.id), [personal, shared]);
  assert.deepEqual(view.profiles.map((row) => row.id), [alice, bob, former]);
  assert.ok(view.profiles.every((row) => !('unshared_field' in row)));
  assert.deepEqual(view.categories.map((row) => row.id), ['food', 'shared-custom']);
  assert.equal(fake.callsTo('expenses').length, 0);
  assert.ok(fake.calls.every((call) => call.account === alice && call.op === 'select'));
  await assert.rejects(reads.workspace(bob), SpaceAccessError);
  const count = fake.calls.length;
  await assert.rejects(reads.details(alice, other), SpaceAccessError);
  assert.ok(fake.calls.slice(count).every((call) => call.table === 'space_members'), 'no ledger read on refused access');
});

test('dashboard and budgets use exact own splits and private amounts', async () => {
  const dashboard = await reads.dashboard(alice, now.getFullYear(), now.getMonth());
  assert.equal(dashboard.spend, 0.3);
  assert.equal(dashboard.saved, 0.11);
  assert.equal(dashboard.owe, 0.2);
  assert.equal(dashboard.balances.get(shared), -0.2);
  assert.ok(fake.callsTo('expenses').filter((call) => !call.filters.some((item) => item.col === 'date'))
    .every((call) => call.filters.some((item) => item.col === 'space_id' && item.val.length === 1 && item.val[0] === shared)));
  fake.calls.length = 0;
  const { budgets, spend } = await reads.budgets(alice, 2027, 0);
  assert.deepEqual(budgets.map((row) => row.id), ['my-budget']);
  assert.equal(spend.get('food'), 0.3);
  assert.equal(fake.callsTo('settlements').length, 0);
  assert.ok(fake.callsTo('expense_splits').every((call) => call.filters.some((filter) => filter.col === 'user_id' && filter.val === alice)));
  assert.ok(fake.maxInFlight <= 4);
});

test('space details only loads the selected ledger and includes former balances', async () => {
  const details = await reads.details(alice, shared);
  assert.equal(details.space.id, shared);
  assert.equal(details.balances.find((row) => row.user_id === former)?.name, 'Deleted user');
  assert.equal(details.balances.find((row) => row.user_id === former)?.net_balance, -0.1);
  assert.deepEqual(details.history.rows.map((item) => item.row.id), ['shared-item']);
  for (const table of ['expenses', 'expense_splits', 'settlements']) {
    assert.ok(fake.callsTo(table).every((call) => call.filters.some((f) => f.col === 'space_id' && f.val.length === 1 && f.val[0] === shared)));
  }
});

test('analytics uses half-open calendar windows and excludes other members’ splits', async () => {
  const next = new Date(range.end.getTime() + 1).toISOString();
  fake.tables.expenses.push(expense('last', shared, 0.05, alice, range.end.toISOString()),
    expense('boundary', shared, 300, alice, next), expense('previous', shared, 0.07, alice, previous.end.toISOString()));
  fake.tables.expense_splits.push(split('last', shared, alice, 0.05), split('boundary', shared, alice, 300), split('previous', shared, alice, 0.07));
  const result = await reads.analytics(alice, shared, range, previous, () => 'blue');
  assert.equal(result.totalSpend, 0.25);
  assert.equal(result.prevMonthSpend, 0.07);
  assert.equal(fake.callsTo('expenses').length, 2);
  assert.ok(fake.callsTo('expenses').every((call) => call.filters.some((filter) => filter.op === 'lt')));
  assert.equal(fake.callsTo('settlements').length, 0);
});

test('all time counts your share of every expense in the one space, past or dated ahead, with one read', async () => {
  const old = new Date(2024, 4, 9, 12).toISOString();
  fake.tables.expenses.push(expense('old', shared, 50, bob, old), expense('ahead', shared, 7, alice, new Date(2027, 5, 1).toISOString()),
    expense('not-mine', shared, 90, bob, new Date(2023, 0, 1).toISOString()), expense('old-personal', personal, 400, alice, old));
  fake.tables.expense_splits.push(split('old', shared, alice, 25), split('ahead', shared, alice, 7), split('not-mine', shared, bob, 90),
    split('old-personal', personal, alice, 400));
  const result = await reads.analytics(alice, shared, ALL_TIME, null, () => 'blue');
  assert.equal(result.totalSpend, 32.2);
  assert.deepEqual(result.chartData.map(({ id, amount }) => [id, amount]), [['food', 32.2]]);
  assert.equal(result.firstSpend.toISOString(), old, 'an expense you have no share in does not count as the start');
  assert.deepEqual([result.prevMonthSpend, result.daily, result.prevDaily], [0, [], []]);
  assert.equal(fake.callsTo('expenses').length, 1);
});

test('all time needs one space: across all spaces Insights shows this month', () => {
  const ranges = (filter, scope) => insightsRanges(filter, scope, now, now, now);
  assert.deepEqual(ranges('all_time', shared), { filter: 'all_time', range: ALL_TIME, prevRange: null });
  assert.deepEqual(ranges('all_time', null), { filter: 'this_month', range, prevRange: previous });
  assert.deepEqual(ranges('last_month', shared).range, previous);
});

test('composite split paging keeps distinct members and joins above the row cap', async () => {
  fake.maxRows = 200;
  for (let i = 0; i < 241; i++) {
    const id = `expense-${String(i).padStart(3, '0')}`;
    fake.tables.expenses.push(expense(id, shared, 0.04, bob));
    for (const [userId, amount] of [[alice, 0.01], [bob, 0.02], [former, 0.01]]) {
      fake.tables.expense_splits.push(split(id, shared, userId, amount));
    }
  }
  const details = await reads.details(alice, shared);
  assert.equal(details.balances.find((row) => row.user_id === former)?.net_balance, -2.51);
  assert.ok(fake.callsTo('expense_splits').length > 3);
  assert.ok(fake.callsTo('expense_splits').every((call) => call.orders.map(({ col }) => col).join(',') === 'expense_id,user_id'));
});

test('history merges stable mixed pages by date and ID, applies filters and does not load splits', async () => {
  for (let i = 0; i < 85; i++) {
    const id = `ev-${String(i).padStart(3, '0')}`;
    fake.tables.expenses.push(expense(id, shared, 2, alice));
    fake.tables.settlements.push({ id: `s-${id}`, space_id: shared, paid_by: alice, paid_to: bob, amount: 1, date, note: null });
  }
  const observed = [];
  let cursor = null;
  do {
    const page = await reads.history(alice, shared, emptyHistoryFilters, cursor);
    assert.ok(page.rows.every((item) => item.row.space_id === shared));
    assert.ok(page.rows.length <= 40);
    observed.push(...page.rows.map(({ row }) => row.id));
    cursor = page.next;
  } while (cursor);
  assert.equal(observed.length, 171);
  assert.equal(new Set(observed).size, 171);
  assert.equal(observed[0], 'shared-item');
  assert.equal(observed[1], 'ev-084');
  const filtered = await reads.history(alice, shared, { ...emptyHistoryFilters, search: 'january', min: '2', categoryId: 'food' });
  assert.ok(filtered.rows.length && filtered.rows.every((item) => item.kind === 'expense' && item.row.amount === 2));
  assert.equal(fake.callsTo('expense_splits').length, 0);
  const full = await reads.historyExport(alice, null, emptyHistoryFilters, true);
  assert.deepEqual(full.index.data.savings.map((row) => row.id), ['mine']);
  assert.equal(full.transactions.length, 172);
});

test('a revoked membership invalidates an already-read batch and cannot survive an offline retry', async () => {
  const controller = new LatestLoadController(() => undefined);
  await controller.run(alice, () => reads.details(alice, shared));
  assert.equal(controller.getState().data.space.id, shared);
  fake.delayAfter = ({ table }) => table === 'expenses' ? 25 : 0;
  const pending = reads.details(alice, shared);
  await new Promise((resolve) => setTimeout(resolve, 5));
  fake.tables.space_members.find((row) => row.space_id === shared && row.user_id === alice).status = 'removed';
  await assert.rejects(pending, SpaceAccessError);
  const options = { discardCachedDataOnError: (error) => error instanceof SpaceAccessError };
  await controller.run(alice, () => reads.details(alice, shared), options);
  fake.failWhen(() => true);
  await controller.run(alice, () => reads.details(alice, shared), options);
  assert.equal(controller.getState().data, null);
});

test('an account switch, even back to the original user, invalidates in-flight results', async () => {
  fake.delayAfter = ({ table }) => table === 'expenses' ? 25 : 0;
  const pending = reads.analytics(alice, shared, range, previous, () => 'blue');
  await new Promise((resolve) => setTimeout(resolve, 5));
  fake.signInAs(bob);
  fake.signInAs(alice);
  await assert.rejects(pending, SpaceAccessError);
  assert.ok(fake.calls.every((call) => call.account === alice));
});
