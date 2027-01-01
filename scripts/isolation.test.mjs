// Session lifecycle and account isolation (issue #8), end to end in Node:
// the real auth service and supabase-js (against the scripted GoTrue), the real
// Expense Inbox service, the native inbox stub (per-account queues, capture owner)
// and the widget lockdown, wired exactly like the app wires them (src/services/auth.ts):
//   - bindAccount: InboxService.setActiveUser(account id or null);
//   - onSessionConfirmed: InboxService.renewCaptureLease(account id);
//   - onSessionEnded: widget purge + blank.
// All accounts, notifications and tokens are synthetic.
//
// Run: npm run test:isolation
import { test, describe, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { secureStore, secureFaults, resetSecureStore } from './test-support/stubs/secureStore.mjs';
import { store as asyncStore, faults as asyncFaults } from './test-support/stubs/asyncStorage.mjs';
import { native } from './test-support/stubs/expenseInbox.mjs';
import { widgetUpdates } from './test-support/stubs/androidWidget.mjs';
import { makeGoTrue as makeGoTrueRaw } from './test-support/fakeGoTrue.mjs';
import * as CredentialStub from './test-support/stubs/googleCredential.mjs';
const { credential: google } = CredentialStub;

// Everything printed during this file (supabase-js logs refresh errors itself) is
// captured and checked: no code or token issued by any fake server may appear.
const gotrues = [];
const makeGoTrue = () => { const g = makeGoTrueRaw(); gotrues.push(g); return g; };
const printed = [];
const savedConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
for (const m of Object.keys(savedConsole)) console[m] = (...a) => printed.push(a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}\n${x.stack}` : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '));
after(() => {
  Object.assign(console, savedConsole);
  const all = printed.join('\n');
  for (const g of gotrues) for (const secret of g.issued) assert.ok(!all.includes(secret), 'a code or token was logged');
  assert.ok(printed.length > 0, 'the capture saw supabase-js output');
});

const { createChunkedSecureStorage, createSecureStoreBackend, secureSessionStorage, AUTH_STORAGE_KEY, MAX_CHUNKS } = await import('../src/services/secureSessionStorage.ts');
const { safeProcessLock } = await import('../src/services/authLock.ts');
const { createAuthService } = await import('../src/services/auth.ts');
const { createGoogleAuth } = await import('../src/services/googleAuth.ts');
const { InboxService, __resetInboxForTests } = await import('../src/services/inbox.ts');
const { foregroundAction, VALIDATE_EVERY_MS } = await import('../src/hooks/authLifecycle.ts');
const widget = await import('../src/widgets/GroupBalanceWidget.tsx');
const { WidgetPausedLayout } = await import('../src/widgets/widgetLayouts.tsx');

const GPAY = 'com.google.android.apps.nbu.paisa.user';
let n = 0;
const pay = (amount, payee) => ({ key: `${GPAY}|${++n}`, packageName: GPAY, title: 'Payment', text: `You paid ₹${amount} to ${payee}`, postTime: 1_780_000_000_000 + n * 1000 });
const inboxKey = (u) => `expense.inbox.v3.${u}`;
const inboxOf = (u) => JSON.parse(asyncStore.get(inboxKey(u)) ?? '{"items":[]}').items;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 3000) => { for (const end = Date.now() + ms; !cond() && Date.now() < end;) await sleep(10); };

/** One app process: client, service with the app's hooks, and the navigator's inbox binding. */
let seq = 0;
const apps = [];
function bootApp(gotrue, { sessionTimeoutMs = 300 } = {}) {
  const id = ++seq;
  let dead = false;
  const client = createClient('http://gotrue.test', 'anon-test-key', {
    auth: {
      storage: secureSessionStorage, storageKey: AUTH_STORAGE_KEY, persistSession: true,
      autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce',
      lock: (name, timeout, fn) => safeProcessLock(`${name}#${id}`, timeout, fn),
    },
    global: { fetch: (input, init) => (dead ? new Promise(() => {}) : gotrue.fetch(input, init)) },
  });
  const order = [];
  const service = createAuthService(client, {
    google: createGoogleAuth(CredentialStub, { webClientId: gotrue.googleClientId }),
    storage: secureSessionStorage,
    storageKey: AUTH_STORAGE_KEY,
    sessionTimeoutMs,
    bindAccount: async (u) => {
      const bound = await InboxService.setActiveUser(u);
      order.push(u ? `bound:${u}` : `unbound:owner=${native.owner}`);
      return bound;
    },
    onSessionConfirmed: (u) => InboxService.renewCaptureLease(u),
    onSessionEnded: [
      async (u) => { order.push(`ended:${u}`); },
      () => widget.purgeWidgetCache().then(widget.triggerGroupBalanceWidgetUpdate),
    ],
  });
  service.subscribe((s) => {
    order.push(s.status === 'signedIn' ? `state:in:${s.email}` : `state:out:${s.reason}`);
  });
  const app = {
    client, service, order,
    start: () => service.start(),
    async settle() {},
    kill() { dead = true; service.stop(); },
  };
  apps.push(app);
  return app;
}

/** Google sign-in: the user picks `email` in the account picker. */
async function signIn(gotrue, app, email) {
  google.next.push({ mint: (hashedNonce) => gotrue.googleToken({ sub: `g-${email}`, email, nonce: hashedNonce }) });
  const res = await app.service.signInWithGoogle();
  assert.equal(res.ok, true, `sign in ${email}: ${JSON.stringify(res)}`);
  await app.settle();
  return res.value.userId;
}

beforeEach(() => {
  resetSecureStore();
  asyncStore.clear();
  asyncFaults.failSetItem = null;
  asyncFaults.delayGetMs = 0;
  native.reset();
  google.reset();
  __resetInboxForTests();
  widgetUpdates.length = 0;
});
afterEach(() => {
  while (apps.length) apps.pop().kill();
});

// ==================================================================
describe('Expense Inbox isolation across accounts', () => {
  test('A captures and sees her payments; after sign-out nothing is captured; B never sees A\'s; A gets hers back', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    assert.equal(native.owner, null, 'no capture before anyone signs in');
    native.queue = [pay(1, 'BEFORE SIGN-IN')]; // dropped
    const a = await signIn(g, app, 'alice@example.test');
    assert.equal(native.owner, a);
    native.queue = [pay(120, 'ALICE CAFE'), pay(80, 'ALICE BOOKS')];
    assert.equal(await InboxService.syncNow(), 2);
    native.queue = [...native.queue, pay(55, 'ALICE PENDING')]; // captured, not yet synced

    await app.service.signOut();
    assert.equal(native.owner, null, 'capture stopped by sign-out');
    native.queue = [pay(9, 'WHILE SIGNED OUT')]; // dropped
    const b = await signIn(g, app, 'bob@example.test');
    assert.equal(native.owner, b);
    assert.equal(await InboxService.syncNow(), 0, 'nothing from A, nothing from the signed-out window');
    assert.deepEqual(await InboxService.getPending(), []);
    native.queue = [pay(300, 'BOB RENT')];
    assert.equal(await InboxService.syncNow(), 1);
    assert.deepEqual((await InboxService.getPending()).map((i) => i.payee), ['BOB RENT']);

    await app.service.signOut();
    await signIn(g, app, 'alice@example.test');
    assert.equal(await InboxService.syncNow(), 1, "A's pending capture is still hers");
    const payees = (await InboxService.getPending()).map((i) => i.payee).sort();
    assert.deepEqual(payees, ['ALICE BOOKS', 'ALICE CAFE', 'ALICE PENDING']);
    assert.ok(!JSON.stringify(inboxOf(a)).includes('BOB'), "no B data in A's store");
    assert.ok(!JSON.stringify(inboxOf(b)).includes('ALICE'), "no A data in B's store");
  });

  test('logout cleanup (inbox unbound, capture stopped) finishes before anyone hears about the next state', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    const a = await signIn(g, app, 'alice@example.test');
    app.order.length = 0;
    await app.service.signOut();
    const b = await signIn(g, app, 'bob@example.test');
    assert.deepEqual(app.order, ['unbound:owner=null', `ended:${a}`, 'state:out:signedOut', `bound:${b}`, 'state:in:bob@example.test']);
  });

  test('capture stops the moment sign-out begins, before the (slow) server revocation', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.logoutDelayMs = 200;
    const signingOut = app.service.signOut();
    await sleep(20);
    assert.equal(native.owner, null, 'capture already stopped while the revocation is in flight');
    native.queue = [pay(66, 'DURING LOGOUT')]; // dropped
    assert.equal(native.pendingOf(a), 0);
    assert.equal(app.service.getState().status, 'signedIn', 'state not yet published');
    await signingOut;
    assert.equal(native.owner, null);
  });

  test('nothing can re-enable capture during a sign-out (session events, stale reads, re-binding)', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    g.logoutDelayMs = 150;
    const signingOut = app.service.signOut();
    await sleep(10);
    await app.service.getSession();     // a foreground restore racing the sign-out
    await app.service.validateSession(); // a periodic validation racing it
    assert.equal(native.owner, null);
    await signingOut;
    assert.equal(native.owner, null);
    assert.equal(app.service.getState().status, 'signedOut');
  });

  test('an interrupted sign-out (app killed mid-revocation) is finished on the next start', async () => {
    const g = makeGoTrue();
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    g.logoutHang = true;
    void first.service.signOut();
    await sleep(30);
    assert.equal(native.owner, null, 'capture stopped before the hang');
    first.kill(); // process death: session still in SecureStore, marker set
    __resetInboxForTests();
    assert.ok(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), 'session was not yet wiped');
    g.logoutHang = false;
    const app = bootApp(g);
    assert.deepEqual(await app.start(), { status: 'signedOut', reason: 'signedOut' }, 'not restored');
    assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
    assert.equal(await secureSessionStorage.getItem(`${AUTH_STORAGE_KEY}-signout-pending`), null, 'marker cleared');
    assert.equal(native.owner, null);
    native.queue = [pay(3, 'AFTER RESTART')];
    assert.equal(native.pendingOf(a), 0);
    assert.equal((await bootApp(g).start()).status, 'signedOut');
  });

  test('failed native clear removes the session and keeps cleanup pending across restart', async () => {
    const g = makeGoTrue();
    const first = bootApp(g);
    await first.start();
    const user = await signIn(g, first, 'alice@example.test');
    native.unsupported = true;
    const failed = { ok: false, error: 'captureCleanupPending' };
    assert.deepEqual(await first.service.signOut(), failed);
    assert.deepEqual(first.service.getState(), { status: 'signedOut', reason: 'captureCleanupPending' });
    assert.equal(native.owner, user, 'native did not acknowledge that the grant was cleared');
    assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
    assert.equal(await secureSessionStorage.getItem(`${AUTH_STORAGE_KEY}-signout-pending`), '1');
    assert.deepEqual(await first.service.signInWithGoogle(), failed, 'cannot switch while cleanup is pending');
    first.kill();
    __resetInboxForTests();
    native.unsupported = false;
    const app = bootApp(g);
    assert.deepEqual(await app.start(), { status: 'signedOut', reason: 'signedOut' });
    assert.equal(native.owner, null);
    assert.equal(await secureSessionStorage.getItem(`${AUTH_STORAGE_KEY}-signout-pending`), null);
    assert.notEqual(await signIn(g, app, 'bob@example.test'), user);
  });

  test('an inbox sync running for A when A signs out writes nothing and acknowledges nothing', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    const a = await signIn(g, app, 'alice@example.test');
    native.queue = [pay(42, 'ALICE LATE')];
    native.beginDelayMs = 30;
    const running = InboxService.syncNow();
    await sleep(5);
    await app.service.signOut();
    const b = await signIn(g, app, 'bob@example.test');
    assert.equal(await running, 0);
    native.beginDelayMs = 0;
    assert.equal(inboxOf(a).length, 0);
    assert.equal(inboxOf(b).length, 0);
    assert.equal(native.pendingOf(a), 1, "kept in A's native queue");
    assert.equal(await InboxService.syncNow(), 0);
  });

  test('cold start with a restored session keeps capturing for that account without a gap', async () => {
    const g = makeGoTrue();
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    first.kill();
    __resetInboxForTests(); // new JS process; the native owner is persisted
    assert.equal(native.owner, a);
    native.queue = [pay(10, 'DURING RESTORE')]; // listener runs before JS restores the session
    const app = bootApp(g);
    assert.equal((await app.start()).status, 'signedIn');
    assert.equal(native.owner, a);
    assert.equal(await InboxService.syncNow(), 1);
  });

  test('cold start where the session expired: capture is stopped as soon as the app knows', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    first.kill();
    g.revokeAll('alice@example.test');
    __resetInboxForTests();
    const app = bootApp(g);
    assert.deepEqual(await app.start(), { status: 'signedOut', reason: 'expired' });
    assert.equal(native.owner, null);
    native.queue = [pay(5, 'AFTER EXPIRY')];
    assert.equal(native.pendingOf(a), 0, 'nothing more captured for A');
  });

  test('restoring: the inbox binding is left alone (no premature unbinding, no capture gap)', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10; // the stored session will need a refresh at the next start
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    first.kill();
    __resetInboxForTests(); // new process; native owner persisted
    const calls = native.calls.setOwner;
    g.accessTtl = 3600;
    g.refreshDelayMs = 200;
    const app = bootApp(g, { sessionTimeoutMs: 1000 });
    const starting = app.start(); // still 'loading' while the refresh runs
    await sleep(50);
    assert.equal(app.service.getState().status, 'loading');
    assert.equal(native.calls.setOwner, calls, 'no unbinding while restoring');
    assert.equal(native.owner, a);
    native.queue = [pay(4, 'DURING RESTORE')];
    assert.equal(native.pendingOf(a), 1, 'captured for the restoring account');
    assert.equal((await starting).status, 'signedIn');
    assert.equal(native.owner, a);
  });

  test('pre-account (quarantined) data is never read, moved or shown', async () => {
    const legacyV1 = JSON.stringify([{ id: 'L1', amount: 1, payee: 'OLD', source: 'GPay', whenMs: 1, status: 'pending' }]);
    asyncStore.set('expense.inbox.v1', legacyV1);
    asyncStore.set('expense.inbox.v2.k3j4h5g6f7d8', JSON.stringify({ items: [{ id: 'L2', amount: 2, payee: 'OLD2', source: 'GPay', whenMs: 1, status: 'pending' }], seen: [] }));
    native.legacyQueue = [pay(7, 'PRE-ACCOUNT NATIVE')];
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    await InboxService.syncNow();
    assert.deepEqual(await InboxService.getPending(), []);
    assert.equal(asyncStore.get('expense.inbox.v1'), legacyV1);
    assert.ok(asyncStore.has('expense.inbox.v2.k3j4h5g6f7d8'));
    assert.equal(native.legacyQueue.length, 1);
    await assert.rejects(InboxService.importLegacyInbox(), /confirmation/);
  });
});

// ==================================================================
describe('Google account switching', () => {
  test('sign-out clears the Google choice before B can sign in; B never inherits A\'s capture', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    const a = await signIn(g, app, 'alice@example.test');
    assert.equal(google.signedIn, true);
    await app.service.signOut();
    assert.equal(google.signedIn, false, 'account picker will be shown');
    assert.equal(native.owner, null);
    const b = await signIn(g, app, 'bob@example.test');
    assert.notEqual(a, b);
    assert.equal(native.owner, b);
    assert.ok(native.capturing, 'B confirmed: capture authorised for B only');
  });

  test('an interrupted sign-out finished on the next launch also clears the Google choice', async () => {
    const g = makeGoTrue();
    const first = bootApp(g);
    await first.start();
    await signIn(g, first, 'alice@example.test');
    g.logoutHang = true;
    void first.service.signOut();
    await sleep(30);
    first.kill();
    google.signedIn = true; // e.g. the process died before the Google sign-out ran
    __resetInboxForTests();
    g.logoutHang = false;
    const app = bootApp(g);
    assert.equal((await app.start()).status, 'signedOut');
    assert.equal(google.signedIn, false);
  });
});

// ==================================================================
describe('capture lease across the auth lifecycle', () => {
  test('an unexpired cached session keeps its deadline until the server confirms it', async () => {
    const g = makeGoTrue();
    g.accessTtl = 3600;
    const first = bootApp(g);
    await first.start();
    const user = await signIn(g, first, 'alice@example.test');
    const previous = native.leaseUntil;
    const renewals = native.calls.renew;
    first.kill();
    __resetInboxForTests();
    g.offline = true;
    const app = bootApp(g);
    assert.equal((await app.start()).userId, user);
    await app.service.validateSession();
    assert.equal(native.calls.renew, renewals);
    assert.equal(native.leaseUntil, previous);
    g.offline = false;
    assert.equal((await app.service.validateSession()).userId, user);
    assert.equal(native.calls.renew, renewals + 1, 'server confirmation can renew capture');
  });

  test('sign-in authorises capture; an offline restore does not extend the lease; it runs out', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    assert.ok(native.capturing, 'confirmed session: capturing');
    const leaseAfterSignIn = native.leaseUntil;
    first.kill();
    __resetInboxForTests();
    g.offline = true;
    const offline = bootApp(g);
    assert.equal((await offline.start()).offline, true);
    assert.equal(native.leaseUntil, leaseAfterSignIn, 'offline restore did not renew the lease');
    native.leaseUntil = Date.now() - 1; // a week without a confirmed session
    native.queue = [pay(2, 'AFTER LEASE')];
    assert.equal(native.pendingOf(a), 0, 'capture stopped on its own');
  });

  test('a token refresh renews the lease (throttled hourly)', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    native.leaseUntil = Date.now() + 1000; // nearly expired
    __resetInboxForTests();
    await InboxService.setActiveUser(app.service.getState().userId); // same process state as before
    await app.client.auth.refreshSession();
    await sleep(20);
    assert.ok(native.leaseUntil > Date.now() + 6 * 24 * 60 * 60 * 1000, 'renewed for about a week');
  });
});

// ==================================================================
describe('session lifecycle', () => {
  test('cold start restores the session (no network needed for a valid token)', async () => {
    const g = makeGoTrue();
    const first = bootApp(g);
    await first.start();
    await signIn(g, first, 'alice@example.test');
    first.kill();
    g.offline = true;
    const app = bootApp(g);
    const s = await app.start();
    assert.equal(s.status, 'signedIn');
    assert.equal(s.offline, false);
  });

  test('expired access token is refreshed (rotated) at start', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = bootApp(g);
    await first.start();
    await signIn(g, first, 'alice@example.test');
    first.kill();
    g.accessTtl = 3600;
    const app = bootApp(g);
    assert.equal((await app.start()).offline, false);
    assert.ok(g.calls.includes('POST /token?grant_type=refresh_token'));
  });

  test('a stale session read cannot sign the user back in after sign-out', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    first.kill();
    g.accessTtl = 3600;
    g.refreshDelayMs = 150; // the refresh is slow
    const app = bootApp(g, { sessionTimeoutMs: 1000 });
    const restoring = app.service.getSession(); // started before the sign-out
    await sleep(20);
    await app.service.signOut();
    await restoring;
    await sleep(200);
    assert.deepEqual(app.service.getState(), { status: 'signedOut', reason: 'signedOut' });
    assert.equal(native.owner, null);
    assert.deepEqual([...secureStore.keys()].filter((k) => k.startsWith(`${AUTH_STORAGE_KEY}.m`)), [], 'no session resurrected in storage');
    assert.ok(a);
  });

  test('concurrent sign-outs run once (one revocation, hooks once)', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    app.order.length = 0;
    const results = await Promise.all([app.service.signOut(), app.service.signOut(), app.service.signOut()]);
    assert.ok(results.every((r) => r.ok));
    assert.equal(g.calls.filter((c) => c.startsWith('POST /logout')).length, 1);
    assert.equal(app.order.filter((o) => o.startsWith('ended:')).length, 1);
    assert.equal(app.order.filter((o) => o.startsWith('unbound')).length, 1);
  });

  test('refresh racing a sign-out: the user ends signed out with nothing stored', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    g.refreshDelayMs = 100;
    const refreshing = app.client.auth.refreshSession().catch(() => undefined);
    await sleep(10);
    await app.service.signOut();
    await refreshing;
    await sleep(150);
    assert.equal(app.service.getState().status, 'signedOut');
    assert.deepEqual(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
    const again = bootApp(g);
    assert.equal((await again.start()).status, 'signedOut');
  });

  test('switching accounts while a refresh is in flight never shows A\'s identity under B', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    g.refreshDelayMs = 80;
    const refreshing = app.client.auth.refreshSession().catch(() => undefined);
    await app.service.signOut();
    g.refreshDelayMs = 0;
    const b = await signIn(g, app, 'bob@example.test');
    await refreshing;
    await sleep(120);
    assert.deepEqual(app.service.getState(), { status: 'signedIn', userId: b, email: 'bob@example.test', offline: false });
    assert.equal(native.owner, b);
  });

  test('temporary network failure keeps the session (offline), and it recovers', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = bootApp(g);
    await first.start();
    const a = await signIn(g, first, 'alice@example.test');
    first.kill();
    g.offline = true;
    const app = bootApp(g);
    const s = await app.start();
    assert.deepEqual(s, { status: 'signedIn', userId: a, email: 'alice@example.test', offline: true });
    assert.equal(native.owner, a, 'capture continues for the offline account');
    app.kill();
    g.offline = false;
    g.accessTtl = 3600;
    assert.equal((await bootApp(g).start()).offline, false);
  });

  test('revoked on the server while running: detected on validation, cleaned up, capture stopped', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    g.revokeAll('alice@example.test');
    assert.deepEqual(await app.service.validateSession(), { status: 'signedOut', reason: 'revoked' });
    await app.settle();
    assert.equal(native.owner, null);
    assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
  });

  test('foreground policy: restore an offline session, validate periodically, nothing when signed out', () => {
    const t = 10_000_000;
    const online = { status: 'signedIn', userId: 'u', email: null, offline: false };
    assert.equal(foregroundAction({ ...online, offline: true }, t, t), 'restore');
    assert.equal(foregroundAction(online, t, t + 1000), null);
    assert.equal(foregroundAction(online, t, t + VALIDATE_EVERY_MS + 1), 'validate');
    assert.equal(foregroundAction({ status: 'signedOut', reason: 'none' }, 0, t), null);
    assert.equal(foregroundAction({ status: 'loading' }, 0, t), null);
  });
});

// ==================================================================
describe('privacy', () => {
  test('sign-out removes widget selections and blanks placed widgets', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.start();
    await signIn(g, app, 'alice@example.test');
    asyncStore.set('widget_group_9', 'g-1');
    asyncStore.set('widget_user_9', 'someone');
    await app.service.signOut();
    assert.ok(![...asyncStore.keys()].some((k) => k.startsWith('widget_')));
    assert.equal(widgetUpdates.length, 1);
    assert.equal((await widgetUpdates[0].renderWidget({ widgetId: 9 })).light.type, WidgetPausedLayout);
  });

  test('no token or code ever reaches AsyncStorage or the logs across a full two-account flow', async () => {
    const printed = [];
    const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
    for (const m of Object.keys(saved)) console[m] = (...a) => printed.push(a.map(String).join(' '));
    try {
      const g = makeGoTrue();
      const app = bootApp(g);
      await app.start();
      await signIn(g, app, 'alice@example.test');
      native.queue = [pay(1, 'X')];
      await InboxService.syncNow();
      await app.service.signOut();
      await signIn(g, app, 'bob@example.test');
      await app.service.validateSession();
      await app.service.signOut();
      const dump = JSON.stringify([...asyncStore.entries()]) + printed.join('\n');
      for (const secret of g.issued) assert.ok(!dump.includes(secret));
    } finally {
      Object.assign(console, saved);
    }
  });

  test('chunks orphaned by an interrupted wipe are swept on the next start, even if nothing is written again', async () => {
    const backend = createSecureStoreBackend();
    const s = createChunkedSecureStorage(backend);
    await s.setItem('sweep.test', 'x'.repeat(4000));
    // Interrupted wipe: manifest gone, chunks left behind
    secureFaults.failDelete = (k) => k.startsWith('sweep.test.a.') || k.startsWith('sweep.test.b.');
    await s.removeItem('sweep.test');
    secureFaults.failDelete = null;
    assert.ok([...secureStore.keys()].some((k) => k.startsWith('sweep.test.')), 'orphans present');
    const next = createChunkedSecureStorage(backend); // next app process
    assert.equal(await next.getItem('sweep.test'), null);
    assert.deepEqual([...secureStore.keys()].filter((k) => k.startsWith('sweep.test')), []);
    assert.ok(MAX_CHUNKS >= 2);
  });
});
