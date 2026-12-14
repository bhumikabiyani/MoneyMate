import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWidgetAccess, createWidgetController } from '../src/services/widgetAccess.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';
import { createPushIntent } from '../src/navigation/pushIntent.ts';

const alex = 'account-a';
const blair = 'account-b';
const shared = { id: '10000000-0000-4000-8000-000000000001', name: 'Synthetic space', type: 'shared', is_archived: false };
const expected = { space: shared, balance: 5 };
const deferred = () => { let resolve; return { promise: new Promise((r) => { resolve = r; }), resolve }; };

function setup(timeout) {
  const gate = createWidgetAccess();
  const store = new Map();
  const state = { account: alex, authorized: true,
    async read() {
      if (!state.authorized) throw new SpaceAccessError('Membership changed.');
      return expected;
    },
  };
  const widget = createWidgetController(gate, {
    async getItem(key) { return store.get(key) ?? null; },
    async setItem(key, value) { store.set(key, value); },
    async removeItem(key) { store.delete(key); },
  }, async () => state.account, async () => state.authorized ? [shared] : [], (_, id) => {
    if (id !== shared.id) throw new SpaceAccessError('Membership changed.');
    return state.read();
  }, timeout);
  return { gate, store, state, widget };
}

test('only an authorized space can be selected and persisted without balances or names', async () => {
  const { gate, store, widget } = setup();
  gate.bind(alex);
  assert.deepEqual(await widget.choices(), { accountId: alex, spaces: [shared] });
  assert.equal(await widget.select(1, blair, shared.id), null);
  assert.equal(await widget.select(1, alex, 'bad-space'), null);
  assert.deepEqual(await widget.select(1, alex, shared.id), expected);
  assert.deepEqual([...store.values()].map(JSON.parse), [{ accountId: alex, spaceId: shared.id }]);
  assert.deepEqual(await widget.read(1), expected);
});

test('cold widget resume revalidates the session and scope, and a known revocation drops the selection', async () => {
  const { gate, store, state, widget } = setup();
  assert.equal(gate.snapshot().accountId, undefined);
  await widget.select(1, alex, shared.id);
  assert.deepEqual(await widget.read(1), expected);
  state.authorized = false;
  assert.equal(await widget.read(1), null);
  assert.equal(store.size, 0);
});

test('an account switch and sign-out publish neutral updates and invalidate in-flight balances', async () => {
  const { gate, state, widget } = setup();
  gate.bind(alex);
  await widget.select(1, alex, shared.id);
  const arrived = deferred(), resume = deferred();
  state.read = () => { arrived.resolve(); return resume.promise; };
  const events = [];
  gate.subscribe((mode) => events.push(mode));
  const reading = widget.read(1);
  await arrived.promise;
  gate.bind(null);
  assert.equal(await widget.read(1), null);
  state.account = blair;
  gate.bind(blair);
  assert.equal(await widget.read(1), null);
  resume.resolve(expected);
  assert.equal(await reading, null);
  assert.deepEqual(events, ['neutral', 'neutral']);
});

test('offline and timed-out widget reads stay neutral and cannot write a late selection', async () => {
  const { gate, store, state, widget } = setup(15);
  gate.bind(alex);
  await widget.select(4, alex, shared.id);
  state.read = async () => { throw new Error('Offline'); };
  assert.equal(await widget.read(4), null);
  assert.equal(store.size, 1, 'offline retains only the account and space for the next verification');
  const delayed = deferred();
  state.read = () => delayed.promise;
  assert.equal(await widget.select(5, alex, shared.id), null);
  delayed.resolve(expected);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!store.has('widget.space.v2.5'));
});

test('widget shortcuts require current space access and generic savings only routes after account restore', async () => {
  let auth = { status: 'loading' };
  const intent = createPushIntent(() => auth);
  intent.receiveShortcut(`moneymateapp://add-expense?space=${shared.id}`);
  auth = { status: 'signedIn', accountId: alex, epoch: 1 };
  intent.syncAuth();
  const add = intent.snapshot();
  assert.equal(add.shortcut, 'add-expense');
  assert.equal(add.spaceId, shared.id);
  assert.equal(await intent.authorize(add, async () => false), false);
  intent.receiveShortcut('moneymateapp://saved');
  assert.equal(intent.snapshot().shortcut, 'saved');
  assert.equal(await intent.authorize(intent.snapshot(), async () => assert.fail('unexpected space lookup')), true);
  auth = { status: 'signedIn', accountId: blair, epoch: 2 };
  intent.syncAuth();
  assert.equal(intent.snapshot(), null);
});

test('an authorization result received after a widget timeout cannot erase a new selection', async () => {
  const { gate, state, store, widget } = setup(15);
  gate.bind(alex);
  await widget.select(6, alex, shared.id);
  const delayed = deferred();
  state.read = async () => {
    await delayed.promise;
    throw new SpaceAccessError('Old membership check');
  };
  assert.equal(await widget.read(6), null);
  state.read = async () => expected;
  assert.deepEqual(await widget.select(6, alex, shared.id), expected);
  delayed.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.size, 1);
  assert.deepEqual(await widget.read(6), expected);
});
