// Request counts for Home and the access check, and the rules for sharing reads:
// only identical reads still in flight are shared, never finished results, never
// across sign-ins, and the check after a read always sends its own request.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { createReadDatabase } from '../src/services/db.ts';
import { createScreenReads } from '../src/services/screenData.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';
import { fake, supabase } from './test-support/fakeSupabase.mjs';

const space = (id, type) => ({ id, name: id, type, kind: null, archived_at: null, is_archived: false });
const member = (space_id, user_id, role) => ({ space_id, user_id, role, status: 'active' });
const counts = () => {
  const by = { total: fake.calls.length };
  for (const call of fake.calls) by[call.table] = (by[call.table] ?? 0) + 1;
  return by;
};
const activeChecks = () => fake.callsTo('space_members').filter((call) => call.filters.some((f) => f.col === 'user_id')).length;
let reads;

beforeEach(() => {
  fake.reset({
    spaces: [space('p', 'personal'), space('s1', 'shared'), space('s2', 'shared')],
    space_members: [member('p', 'a', 'owner'), member('s1', 'a', 'owner'), member('s1', 'b', 'member'),
      member('s2', 'a', 'member'), member('s2', 'b', 'owner')],
    profiles: ['a', 'b'].map((id) => ({ id, display_name: id, avatar: null, deleted_at: null })),
    categories: [{ id: 'food', name: 'Food', icon: '', space_id: null }],
  });
  fake.signInAs('a');
  fake.latencyMs = 10;
  reads = createScreenReads(createReadDatabase(supabase, (id) => fake.readGeneration(id)));
});

describe('request counts', () => {
  test('Home: workspace, dashboard and budgets together send 16 requests (23 before sharing)', async () => {
    await Promise.all([reads.workspace('a'), reads.dashboard('a', 2027, 0), reads.budgets('a', 2027, 0)]);
    assert.deepEqual(counts(), { total: 16, space_members: 6, spaces: 1, expenses: 2, budgets: 1, categories: 2,
      savings: 1, expense_splits: 1, settlements: 1, profiles: 1 });
    // One shared check before the reads, one of its own after each.
    assert.equal(activeChecks(), 4);
  });

  test('returning to the app with two balance widgets sends 31 requests (43 before)', async () => {
    await Promise.all([reads.workspace('a'), reads.dashboard('a', 2027, 0), reads.budgets('a', 2027, 0),
      reads.spaceAccess('a'), reads.widgetSpaces('a'), reads.widgetBalance('a', 's1'), reads.widgetBalance('a', 's2')]);
    assert.equal(counts().total, 31);
  });

  test('the access check every 20 s sends 2 requests (3 before)', async () => {
    assert.deepEqual(await reads.spaceAccess('a'), [{ id: 'p', is_archived: false }, { id: 's1', is_archived: false }, { id: 's2', is_archived: false }]);
    assert.deepEqual(counts(), { total: 2, space_members: 1, spaces: 1 });
    assert.equal(await reads.canOpenSpace('a', 's1'), true);
    assert.equal(counts().total, 4);
  });
});

describe('sharing rules', () => {
  test('reads that already finished are never reused: a refresh reads again', async () => {
    await reads.workspace('a');
    const first = counts().total;
    await reads.workspace('a');
    assert.equal(counts().total, first * 2);
  });

  test('each caller gets its own list', async () => {
    const [one, two] = await Promise.all([reads.workspace('a'), reads.workspace('a')]);
    assert.deepEqual(one, two);
    assert.notEqual(one.memberships, two.memberships);
    one.memberships.length = 0;
    assert.ok(two.memberships.length > 0);
  });

  test('a removal during a read is caught by its own check, even while other reads are running', async () => {
    // Slow down the data read so the membership changes before the read publishes.
    fake.delayAfter = (call) => (call.table === 'categories' ? 40 : 0);
    const reading = reads.workspace('a');
    const probe = reads.spaceAccess('a');
    await new Promise((resolve) => setTimeout(resolve, 25));
    fake.tables.space_members = fake.tables.space_members.filter((row) => !(row.space_id === 's1' && row.user_id === 'a'));
    await assert.rejects(reading, SpaceAccessError);
    await probe;
  });

  test('a removal between the access check and the spaces read is still reported', async () => {
    fake.delayAfter = (call) => (call.table === 'space_members' ? 30 : 0);
    const probe = reads.spaceAccess('a');
    await new Promise((resolve) => setTimeout(resolve, 15));
    fake.tables.space_members = fake.tables.space_members.filter((row) => !(row.space_id === 's1' && row.user_id === 'a'));
    // The spaces read runs under the new access, so the lists no longer match.
    const realSpaces = fake.tables.spaces;
    fake.tables.spaces = realSpaces.filter((row) => row.id !== 's1');
    await assert.rejects(probe, SpaceAccessError);
  });

  test('reads from different sign-ins are never shared', async () => {
    fake.latencyMs = 30;
    const before = reads.workspace('a');
    await new Promise((resolve) => setTimeout(resolve, 10)); // its first check is now in flight
    assert.equal(activeChecks(), 1);
    fake.signInAs('a'); // a new session: new token and read generation
    const after = reads.workspace('a');
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(activeChecks(), 2, 'the new session sends its own check');
    await assert.rejects(before, SpaceAccessError);
    await after;
  });

  test('a failed read is not reused by the next attempt', async () => {
    let fail = true;
    fake.failWhen((call) => fail && call.table === 'categories');
    await assert.rejects(reads.workspace('a'));
    fail = false;
    const snapshot = await reads.workspace('a');
    assert.equal(snapshot.categories.length, 1);
  });
});
