import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { createPushDevice } from '../src/services/pushDevice.ts';
import { createPushDelivery } from '../src/services/pushDelivery.ts';
import { createPushIntent, pushSpaceId } from '../src/navigation/pushIntent.ts';

const alex = 'alex';
const blair = 'blair';
const tokenA = 'ExpoPushToken[synthetic-a]';
const tokenB = 'ExpoPushToken[synthetic-b]';
const space = '10000000-0000-4000-8000-000000000001';
const otherSpace = '10000000-0000-4000-8000-000000000002';
const entity = '20000000-0000-4000-8000-000000000001';
const deferred = () => { let resolve; return { promise: new Promise((r) => { resolve = r; }), resolve }; };

function deviceFixture() {
  const calls = [];
  const stored = new Map();
  const env = { who: alex, epoch: 1, session: null, rpc: async () => ({ error: null }) };
  const storage = {
    async getItem(key) { return stored.get(key) ?? null; },
    async setItem(key, value) { stored.set(key, value); },
    async removeItem(key) { stored.delete(key); },
  };
  const client = {
    auth: { async getSession() { return env.session ?? { data: { session: { user: { id: env.who }, access_token: `jwt-${env.who}` } }, error: null }; } },
    rpc(method, args) { return query(method, args); },
    from(table) { return query(table, {}); },
  };

  function query(method, args) {
    const filters = {};
    let authorization;
    let signal;
    return {
      delete() { return this; },
      eq(column, value) { filters[column] = value; return this; },
      setHeader(_, value) { authorization = value; return this; },
      abortSignal(value) { signal = value; return this; },
      then(resolve, reject) {
        calls.push({ method, args, authorization, filters });
        return Promise.resolve().then(() => env.rpc(method, signal)).then(resolve, reject);
      },
    };
  }

  const device = createPushDevice(client, storage, (accountId) => accountId === env.who ? env.epoch : null);
  return { calls, stored, env, device };
}

test('registration coalesces duplicates and rotates only the current device token', async () => {
  const { calls, stored, device } = deviceFixture();
  const one = device.register(alex, tokenA, 'android');
  assert.equal(one, device.register(alex, tokenA, 'android'));
  assert.equal(await one, true);
  assert.equal(await device.register(alex, tokenA, 'android'), true);
  assert.equal(calls.length, 1);
  assert.equal(stored.get('push.device.v1.alex'), tokenA);
  assert.equal(await device.register(alex, tokenB, 'android'), true);
  assert.deepEqual(calls, [
    { method: 'register_push_token', args: { p_token: tokenA, p_platform: 'android' }, authorization: 'Bearer jwt-alex', filters: {} },
    { method: 'push_tokens', args: {}, authorization: 'Bearer jwt-alex', filters: { user_id: alex, token: tokenA } },
    { method: 'register_push_token', args: { p_token: tokenB, p_platform: 'android' }, authorization: 'Bearer jwt-alex', filters: {} },
  ]);
});

test('a stale session result cannot register its device token under either account', async () => {
  const { calls, env, device } = deviceFixture();
  const waiting = deferred();
  const started = deferred();
  env.session = { then(resolve) { started.resolve(); return waiting.promise.then(resolve); } };
  const first = device.register(alex, tokenA, 'android');
  await started.promise;
  env.who = blair;
  env.epoch++;
  waiting.resolve({ data: { session: { user: { id: alex }, access_token: 'jwt-alex' } }, error: null });
  assert.equal(await first, false);
  assert.deepEqual(calls, []);
  env.session = null;
  assert.equal(await device.register(blair, tokenA, 'android'), true);
  assert.equal(calls[0].authorization, 'Bearer jwt-blair');
});

test('uncertain registration is persisted for bounded cleanup and takeover', async () => {
  const { calls, env, stored, device } = deviceFixture();
  env.rpc = async () => ({ error: { code: 'network' } });
  assert.equal(await device.register(alex, tokenA, 'android'), false);
  assert.equal(stored.get('push.device.v1.alex'), tokenA);
  env.who = null;
  env.epoch++;
  const abort = new AbortController();
  env.rpc = async () => { abort.abort(); return new Promise(() => {}); };
  await device.cleanup(alex, 'jwt-alex', abort.signal);
  assert.equal(stored.get('push.device.v1.alex'), tokenA);
  assert.deepEqual(calls[1].filters, { user_id: alex, token: tokenA });

  env.rpc = async () => ({ error: null });
  env.who = blair;
  env.epoch++;
  assert.equal(await device.register(blair, tokenA, 'android'), true);
  assert.equal(calls.at(-1).authorization, 'Bearer jwt-blair');
  await device.cleanup(alex, 'jwt-alex', new AbortController().signal);
  assert.equal(stored.has('push.device.v1.alex'), false);
  assert.equal(stored.get('push.device.v1.blair'), tokenA);
});

test('ambiguous notification responses retry once with the same server entity and coalesce concurrent calls', async () => {
  const held = deferred();
  const calls = [];
  const client = { functions: { async invoke(name, args) {
    calls.push([name, args]);
    if (calls.length === 1) { await held.promise; return { error: new FunctionsFetchError() }; }
    return { error: null, data: { sent: 0, already_notified: true } };
  } } };
  const notify = createPushDelivery(client);
  const event = { spaceId: space, entityId: entity, authorization: 'Bearer checked', accountId: alex,
    event: 'expense_created', isCurrent: () => true };
  const first = notify(event);
  assert.equal(first, notify(event));
  held.resolve();
  await first;
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0][1].body, { space_id: space, entity_id: entity, event: 'expense_created' });
});

test('privacy denials and a change of session end notification retries', async () => {
  let current = true;
  let calls = 0;
  let error = new FunctionsHttpError(new Response(null, { status: 403 }));
  const notify = createPushDelivery({ functions: { async invoke() {
    calls++;
    if (calls === 2) current = false;
    return { error };
  } } });
  const event = { spaceId: space, entityId: entity, authorization: 'Bearer checked', accountId: alex,
    event: 'settlement_created', isCurrent: () => current };
  await notify(event);
  assert.equal(calls, 1);
  error = new FunctionsFetchError();
  await notify(event);
  assert.equal(calls, 2);
});

test('cold-start, foreground and background responses stay within the restored session', async () => {
  let auth = { status: 'loading' };
  const intent = createPushIntent(() => auth);
  intent.receive('cold', { spaceId: space });
  assert.equal(intent.snapshot(), null);
  auth = { status: 'signedIn', accountId: alex, epoch: 1 };
  intent.syncAuth();
  const cold = intent.snapshot();
  assert.equal(cold.accountId, alex);
  assert.equal(await intent.authorize(cold, async (accountId, spaceId) => accountId === alex && spaceId === space), true);
  intent.dismiss(cold);
  intent.receive('cold', { spaceId: space });
  assert.equal(intent.snapshot(), null);

  intent.receive('foreground', { spaceId: space });
  const waiting = deferred();
  const stale = intent.authorize(intent.snapshot(), () => waiting.promise);
  intent.receive('background', { spaceId: otherSpace });
  waiting.resolve(true);
  assert.equal(await stale, false);
  const background = intent.snapshot();
  assert.equal(background.spaceId, otherSpace);

  auth = { status: 'signedOut' };
  intent.syncAuth();
  intent.receive('signed-out-tap', { spaceId: otherSpace });
  auth = { status: 'signedIn', accountId: blair, epoch: 2 };
  intent.syncAuth();
  assert.equal(intent.snapshot(), null);
  assert.equal(await intent.authorize(background, async () => true), false);
});

test('malformed targets, revoked memberships and a same-account re-sign-in cannot navigate', async () => {
  let auth = { status: 'signedIn', accountId: alex, epoch: 1 };
  const intent = createPushIntent(() => auth);
  assert.equal(pushSpaceId({ url: 'moneymateapp://invite/fake' }), null);
  assert.equal(pushSpaceId({ spaceId: space, amount: 100 }), null);
  assert.equal(pushSpaceId({ spaceId: 'no-space' }), null);
  intent.receive('tap', { spaceId: space });
  const target = intent.snapshot();
  assert.equal(await intent.authorize(target, async () => { throw new Error('Membership revoked'); }), false);
  const waiting = deferred();
  const stale = intent.authorize(target, () => waiting.promise);
  auth = { ...auth, epoch: 2 };
  intent.syncAuth();
  waiting.resolve(true);
  assert.equal(await stale, false);
  assert.equal(intent.snapshot(), null);
});

test('a cold-start tap survives transient authorization failures and opens the space (#46)', async () => {
  let auth = { status: 'loading' };
  const intent = createPushIntent(() => auth);
  intent.receive('cold-start', { spaceId: space });
  auth = { status: 'signedIn', accountId: alex, epoch: 1 };
  intent.syncAuth();
  const target = intent.snapshot();
  class Denied extends Error {}
  const waits = [];
  const retry = { retryable: (error) => !(error instanceof Denied), wait: async (ms) => { waits.push(ms); } };

  // The session is still refreshing and the network isn't up: two failures, then access.
  let calls = 0;
  const flaky = async (accountId, spaceId) => {
    calls++;
    if (calls < 3) throw new Error('Failed to fetch');
    return accountId === alex && spaceId === space;
  };
  assert.equal(await intent.authorize(target, flaky, retry), true);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1000, 2000]);

  // A definite denial is never retried.
  waits.length = 0;
  let denials = 0;
  assert.equal(await intent.authorize(target, async () => { denials++; throw new Denied('no access'); }, retry), false);
  assert.equal(denials, 1);
  assert.deepEqual(waits, []);

  // Retries stop once they are used up.
  let failures = 0;
  assert.equal(await intent.authorize(target, async () => { failures++; throw new Error('offline'); }, retry), false);
  assert.equal(failures, 5);

  // A newer tap while waiting ends the old attempt.
  const pause = deferred();
  const stale = intent.authorize(target, async () => { throw new Error('offline'); }, { ...retry, wait: () => pause.promise });
  intent.receive('newer', { spaceId: otherSpace });
  pause.resolve();
  assert.equal(await stale, false);
  assert.equal(intent.snapshot().spaceId, otherSpace);
});

test('moving on while a tap is still being checked drops it, but not once it is opening (#48 review)', async () => {
  const auth = { status: 'signedIn', accountId: alex, epoch: 1 };
  const intent = createPushIntent(() => auth);
  const retry = { retryable: () => true, wait: () => pause.promise };
  let pause = deferred();

  // Offline at first: the check is waiting to retry when the person opens another tab.
  intent.receive('slow', { spaceId: space });
  const slow = intent.snapshot();
  const checking = intent.authorize(slow, async () => { throw new Error('offline'); }, retry);
  await Promise.resolve();
  intent.userNavigated();
  assert.equal(intent.snapshot(), null);
  pause.resolve();
  assert.equal(await checking, false, 'a late answer never opens the space');

  // Once authorized, the app opens the space itself; that navigation keeps the tap.
  intent.receive('fast', { spaceId: space });
  const fast = intent.snapshot();
  assert.equal(await intent.authorize(fast, async () => true, retry), true);
  intent.userNavigated();
  assert.equal(intent.snapshot(), fast);
  assert.equal(intent.isCurrent(fast), true);
});

test('a failed replacement cannot leave a removed token cached as registered', async () => {
  const { calls, env, device } = deviceFixture();
  assert.equal(await device.register(alex, tokenA, 'android'), true);
  env.rpc = async (method) => ({ error: method === 'register_push_token' ? { code: 'network' } : null });
  assert.equal(await device.register(alex, tokenB, 'android'), false);
  env.rpc = async () => ({ error: null });
  assert.equal(await device.register(alex, tokenA, 'android'), true);
  assert.deepEqual(calls.filter(({ method }) => method === 'register_push_token').map(({ args }) => args.p_token),
    [tokenA, tokenB, tokenA]);
});

// ------------------------------------------------------------------ details in notifications
const { createPushDetails } = await import('../src/services/pushDetails.ts');
const { createPushDetailsController } = await import('../src/screens/pushDetailsController.ts');

function detailsClient({ session = 'alex', profile = { id: 'alex', push_details: true }, error = null } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getSession: async () => ({ data: { session: { access_token: `${session}-jwt`, user: { id: session } } }, error: null }) },
    rpc: (name, args) => ({ setHeader: async (_, value) => { calls.push([name, args, value]); return { data: profile, error }; } }),
  };
}

test('the details choice is read and saved under the checked account only', async () => {
  const client = detailsClient();
  const details = createPushDetails(client);
  assert.equal(await details.load('alex'), true);
  await details.save('alex', false);
  assert.deepEqual(client.calls, [
    ['get_my_profile', undefined, 'Bearer alex-jwt'], ['set_push_details', { p_enabled: false }, 'Bearer alex-jwt']]);
  const switched = detailsClient({ session: 'blair' });
  await assert.rejects(createPushDetails(switched).save('alex', false));
  assert.deepEqual(switched.calls, [], 'nothing is sent for another account');
  assert.equal(await createPushDetails(detailsClient({ profile: { id: 'alex' } })).load('alex'), null, 'older server: no choice to show');
  await assert.rejects(createPushDetails(detailsClient({ error: { code: 'x' } })).save('alex', true));
});

test('the details switch changes at once, ignores taps while saving and goes back when saving fails', async () => {
  const seen = [];
  let finish;
  const controller = createPushDetailsController({
    load: async () => true, save: () => new Promise((resolve, reject) => { finish = { resolve, reject }; }), onChange: (s) => seen.push(s),
  });
  await controller.toggle();
  assert.deepEqual(seen, [], 'nothing to switch before it has loaded');
  await controller.load();
  const saving = controller.toggle();
  assert.deepEqual(controller.state, { enabled: false, saving: true, error: null });
  await controller.toggle();
  assert.equal(controller.state.enabled, false);
  finish.resolve();
  await saving;
  assert.deepEqual(controller.state, { enabled: false, saving: false, error: null });
  const failing = controller.toggle();
  finish.reject(new Error('Offline'));
  await failing;
  assert.deepEqual(controller.state, { enabled: false, saving: false, error: 'save' });
});

test('a failed load of the details choice can be tried again', async () => {
  let fail = true;
  const controller = createPushDetailsController({
    load: async () => { if (fail) throw new Error('Offline'); return false; }, save: async () => {}, onChange() {},
  });
  await controller.load();
  assert.deepEqual(controller.state, { enabled: undefined, saving: false, error: 'load' });
  fail = false;
  await controller.load();
  assert.deepEqual(controller.state, { enabled: false, saving: false, error: null });
});
