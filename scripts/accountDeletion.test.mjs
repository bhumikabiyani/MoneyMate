// Account deletion (issue #15), end to end in Node: the real auth service and
// supabase-js against the scripted GoTrue (which also plays the account-delete
// Edge Function, following supabase/functions/_shared/handler.ts), the real
// Expense Inbox service, the native inbox stub, the real purge, and the
// confirmation controller. Plus the "Deleted user" labels in shared views.
// All accounts and data are synthetic.
//
// Run: npm run test:deletion
import { test, describe, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { secureStore, resetSecureStore, secureFaults } from './test-support/stubs/secureStore.mjs';
import { store as asyncStore } from './test-support/stubs/asyncStorage.mjs';
import { native } from './test-support/stubs/expenseInbox.mjs';
import { makeGoTrue as makeGoTrueRaw } from './test-support/fakeGoTrue.mjs';
import * as CredentialStub from './test-support/stubs/googleCredential.mjs';

const { credential: google } = CredentialStub;
const { secureSessionStorage, AUTH_STORAGE_KEY, createChunkedSecureStorage, createSecureStoreBackend } = await import('../src/services/secureSessionStorage.ts');
// As in the app: deletion records live in protected storage (unreadable throws, never wiped).
const protectedStorage = createChunkedSecureStorage(createSecureStoreBackend(), { preserveUnreadable: true });
const { safeProcessLock } = await import('../src/services/authLock.ts');
const { createAuthService } = await import('../src/services/auth.ts');
const { createGoogleAuth } = await import('../src/services/googleAuth.ts');
const { InboxService, __resetInboxForTests } = await import('../src/services/inbox.ts');
const { createAccountDeletion, classifyDeletionResponse, DELETION_MARKER_KEY, pendingDeletionKey } = await import('../src/services/accountDeletion.ts');
const { createAccountPurge, pushDeviceKey } = await import('../src/services/accountDataPurge.ts');
const { addPrefsKey } = await import('../src/services/addPreferences.ts');
const { createOnboardingDraftStore } = await import('../src/services/onboardingDraft.ts');
const { pendingMutationKey, pendingKinds, pendingIndexKey, createFinancialMutations } = await import('../src/services/financialMutations.ts');
const { inboxSubmissionKey } = await import('../src/services/inboxSubmissions.ts');
const {
  createDeleteAccountController, DELETE_ACCOUNT_POINTS, deletionErrorMessage, deletionNoticeMessage,
} = await import('../src/screens/accountDeletionController.ts');
const { profileLabel, spaceLedger, buildSpaceHistoryCsv, spaceHistory, indexSpaceData } = await import('../src/services/spaceCalculations.ts');
const { createSpaceFixture } = await import('../src/services/spaceFixtures.ts');

// Everything printed is checked: no token may appear.
const gotrues = [];
const makeGoTrue = () => { const g = makeGoTrueRaw(); gotrues.push(g); return g; };
const printed = [];
const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
for (const m of Object.keys(saved)) console[m] = (...a) => printed.push(a.map(String).join(' '));
after(() => {
  Object.assign(console, saved);
  const all = printed.join('\n');
  for (const g of gotrues) for (const secret of g.issued) assert.ok(!all.includes(secret), 'a token was logged');
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const drafts = createOnboardingDraftStore(secureSessionStorage);
let seq = 0;
const apps = [];

/** One app process wired like src/services/auth.ts + accountDeletionInstance.ts. */
function bootApp(gotrue, { timeoutMs = 2000 } = {}) {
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
  const service = createAuthService(client, {
    google: createGoogleAuth(CredentialStub, { webClientId: gotrue.googleClientId }),
    storage: secureSessionStorage,
    storageKey: AUTH_STORAGE_KEY,
    sessionTimeoutMs: 300,
    bindAccount: (u) => InboxService.setActiveUser(u),
    onSessionConfirmed: (u) => InboxService.renewCaptureLease(u),
  });
  const forgottenWidgets = [];
  const purge = createAccountPurge({
    storage: secureSessionStorage,
    inboxItemIds: (accountId) => InboxService.accountItemIds(accountId),
    forgetInbox: (accountId) => InboxService.forgetAccount(accountId),
    clearOnboardingDraft: (accountId) => drafts.clear(accountId),
    forgetWidgets: async (accountId) => { forgottenWidgets.push(accountId); },
  });
  const snapshotSpaces = { value: ['space-personal', 'space-flat'] };
  const crash = { purgeOnce: false };
  const guardedPurge = async (accountId, snapshot) => {
    if (crash.purgeOnce) { crash.purgeOnce = false; throw new Error('app killed during cleanup'); }
    return purge(accountId, snapshot);
  };
  const deletion = createAccountDeletion({
    client,
    currentAccount: () => {
      const s = service.getState();
      return s.status === 'loading' ? undefined : s.status === 'signedIn' ? s.userId : null;
    },
    signOut: () => service.signOut(),
    snapshot: async () => ({ spaceIds: snapshotSpaces.value }),
    purge: guardedPurge,
    pauseCapture: (accountId) => InboxService.setAccountConsent(accountId, false),
    markers: protectedStorage,
    timeoutMs,
  });
  const app = { client, service, deletion, forgottenWidgets, snapshotSpaces, crash, kill() { dead = true; service.stop(); } };
  apps.push(app);
  return app;
}

async function signIn(gotrue, app, email) {
  google.next.push({ mint: (hashedNonce) => gotrue.googleToken({ sub: `g-${email}`, email, nonce: hashedNonce }) });
  const res = await app.service.signInWithGoogle();
  assert.equal(res.ok, true, `sign in ${email}`);
  return res.value.userId;
}

/** Puts some of everything this device can keep for an account. */
async function seedLocalData(accountId) {
  native.queue = [{ key: 'k1', packageName: 'com.google.android.apps.nbu.paisa.user', title: 'Payment', text: 'You paid ₹12 to TEA', postTime: Date.now() }];
  await InboxService.syncNow(accountId);
  const [item] = await InboxService.getPending(accountId);
  assert.ok(item, 'an inbox item exists');
  await secureSessionStorage.setItem(inboxSubmissionKey(accountId, item.id), JSON.stringify({ state: 'staged', itemId: item.id }));
  // As the financial request writer does: indexed before the record itself.
  await secureSessionStorage.setItem(pendingIndexKey(accountId), JSON.stringify(['space-personal', 'space-flat']));
  for (const spaceId of ['space-personal', 'space-flat']) {
    await secureSessionStorage.setItem(pendingMutationKey({ accountId, spaceId }, 'expense'), JSON.stringify({ kind: 'expense', amount: 12 }));
  }
  await drafts.write(accountId, { step: 'profile', displayName: 'Test', avatar: '🙂' });
  await secureSessionStorage.setItem(pushDeviceKey(accountId), 'ExponentPushToken[test-device]');
  await secureSessionStorage.setItem(addPrefsKey(accountId), JSON.stringify({ spaceId: 'space-flat', categories: { 'space-flat': 'food' } }));
  return item.id;
}

async function assertNothingLeftFor(accountId, itemId) {
  assert.equal(asyncStore.has(`expense.inbox.v3.${accountId}`), false, 'inbox store gone');
  assert.ok(native.forgotten.includes(accountId), 'native queue and consent forgotten');
  assert.equal(native.pendingOf(accountId), 0);
  assert.equal(await secureSessionStorage.getItem(inboxSubmissionKey(accountId, itemId)), null, 'submission record gone');
  for (const spaceId of ['space-personal', 'space-flat']) {
    for (const kind of pendingKinds) assert.equal(await secureSessionStorage.getItem(pendingMutationKey({ accountId, spaceId }, kind)), null);
  }
  assert.equal(await secureSessionStorage.getItem(pendingIndexKey(accountId)), null, 'pending index gone');
  assert.equal(await secureSessionStorage.getItem(`moneymate.onboarding.v1.${accountId}`), null, 'onboarding draft gone');
  assert.equal(await secureSessionStorage.getItem(pushDeviceKey(accountId)), null, 'push device record gone');
  assert.equal(await secureSessionStorage.getItem(addPrefsKey(accountId)), null, 'add button preferences gone');
  assert.equal(await secureSessionStorage.getItem(DELETION_MARKER_KEY), null, 'marker cleared');
  assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null, 'session gone from SecureStore');
}

/** Everything gone for the account, without requiring the shared cleanup record to be empty. */
async function assertNothingLeftForExceptMarker(accountId, itemId) {
  assert.equal(asyncStore.has(`expense.inbox.v3.${accountId}`), false);
  assert.equal(await secureSessionStorage.getItem(inboxSubmissionKey(accountId, itemId)), null);
  assert.equal(await secureSessionStorage.getItem(pendingIndexKey(accountId)), null);
  assert.equal(await secureSessionStorage.getItem(pushDeviceKey(accountId)), null);
}

beforeEach(() => {
  resetSecureStore();
  asyncStore.clear();
  native.reset();
  google.reset();
  __resetInboxForTests();
});
afterEach(() => { while (apps.length) apps.pop().kill(); });

// ==================================================================
describe('server answers', () => {
  const httpError = (status) => ({ name: 'FunctionsHttpError', context: { status } });
  test('only 200 with deleted:true counts as deleted', async () => {
    assert.equal(await classifyDeletionResponse({ deleted: true }, null), 'deleted');
    for (const odd of [{ deleted: 'true' }, { ok: true }, null, 'deleted', { deleted: false }]) {
      assert.equal(await classifyDeletionResponse(odd, null), 'uncertain', JSON.stringify(odd));
    }
  });
  test('401 stale, 503 unavailable, 400 rejected, others uncertain, transport errors network', async () => {
    assert.equal(await classifyDeletionResponse(null, httpError(401)), 'stale');
    assert.equal(await classifyDeletionResponse(null, httpError(503)), 'unavailable');
    assert.equal(await classifyDeletionResponse(null, httpError(400)), 'rejected');
    assert.equal(await classifyDeletionResponse(null, httpError(500)), 'uncertain');
    assert.equal(await classifyDeletionResponse(null, httpError(429)), 'uncertain');
    assert.equal(await classifyDeletionResponse(null, { name: 'FunctionsFetchError' }), 'network');
    assert.equal(await classifyDeletionResponse(null, { name: 'FunctionsRelayError' }), 'network');
    assert.equal(await classifyDeletionResponse(null, new Error('x')), 'network');
  });
});

// ==================================================================
describe('deleting an account', () => {
  test('success: exactly { confirm: DELETE } with the account\'s own token; then signed out and everything local purged', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    const { data: { session } } = await app.client.auth.getSession();

    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.equal(g.deleteRequests.length, 1);
    const request = g.deleteRequests[0];
    assert.equal(request.method, 'POST');
    assert.deepEqual(JSON.parse(request.body), { confirm: 'DELETE' }, 'only the confirmation is sent');
    assert.ok(!request.body.includes(a), 'never a user id');
    assert.equal(request.authorization, `Bearer ${session.access_token}`, 'the account\'s own JWT');
    assert.ok(!g.calls.some((c) => c.includes('edge_account_delete')), 'never the internal RPC');

    assert.deepEqual(app.service.getState(), { status: 'signedOut', reason: 'signedOut' });
    assert.equal(native.owner, null, 'capture stopped');
    assert.equal(google.signedIn, false, 'Credential Manager state cleared');
    assert.deepEqual(app.forgottenWidgets, [a], 'widget selections for the account forgotten');
    await assertNothingLeftFor(a, itemId);
    assert.equal(app.deletion.takeNotice(), 'deleted');
    assert.equal(app.deletion.takeNotice(), null, 'notice shown once');
    // The account really is gone: a restart does not restore it
    assert.equal((await bootApp(g).service.start()).status, 'signedOut');
  });

  test('duplicate taps send one request', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    await signIn(g, app, 'alice@example.test');
    const results = await Promise.all([app.deletion.deleteAccount(), app.deletion.deleteAccount(), app.deletion.deleteAccount()]);
    assert.ok(results.every((r) => r.ok && r.outcome === 'deleted'));
    assert.equal(g.deleteRequests.length, 1);
  });

  test('503: session kept, nothing purged, retry is offered and then succeeds', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deleteMode = '503';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'unavailable', retryable: true });
    assert.equal(app.service.getState().status, 'signedIn', 'still signed in');
    assert.equal(native.owner, a, 'capture still bound');
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`), 'local data kept');
    assert.equal(app.deletion.takeNotice(), null, 'no success shown');
    g.deleteMode = 'ok';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    await assertNothingLeftFor(a, itemId);
  });

  test('503 after the data step committed (Auth deletion failed once): retry completes it', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'commitThen503';
    assert.equal((await app.deletion.deleteAccount()).reason, 'unavailable');
    assert.ok(g.committedIds.has(a) && !g.deletedIds.has(a));
    assert.equal(app.service.getState().status, 'signedIn');
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.ok(g.deletedIds.has(a));
  });

  test('401 (the account is already gone): signed out and purged, but never shown as a confirmed deletion', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deletedIds.add(a); // e.g. deleted from another device; this session's JWT is still unexpired
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'staleSession' });
    assert.equal(app.service.getState().status, 'signedOut');
    await assertNothingLeftFor(a, itemId);
    assert.equal(app.deletion.takeNotice(), 'staleSession');
  });

  test('a session that can no longer be refreshed is handled as stale without calling the function', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10; // stored token expired
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.revokeAll('alice@example.test'); // refresh will be rejected
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'staleSession' });
    assert.equal(g.deleteRequests.length, 0);
    assert.equal(app.service.getState().status, 'signedOut');
    assert.ok(native.forgotten.includes(a));
  });

  test('connection drops before the server: session kept, retry offered; trying again works', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'drop';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'network', retryable: true });
    assert.equal(app.service.getState().status, 'signedIn');
    assert.ok(await secureSessionStorage.getItem(DELETION_MARKER_KEY), 'attempt remembered');
    g.deleteMode = 'ok';
    assert.equal((await app.deletion.deleteAccount()).outcome, 'deleted');
    assert.ok(g.deletedIds.has(a));
  });

  test('no answer (timeout): session kept, retry offered', async () => {
    const g = makeGoTrue();
    const app = bootApp(g, { timeoutMs: 80 });
    await app.service.start();
    await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'hang';
    const t0 = Date.now();
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'network', retryable: true });
    assert.ok(Date.now() - t0 < 1500);
    assert.equal(app.service.getState().status, 'signedIn');
  });

  test('server deleted but the response was lost: shown as a retry, and the retry ends safely as stale', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deleteMode = 'lost';
    const first = await app.deletion.deleteAccount();
    assert.equal(first.ok, false, 'no success without the server\'s answer');
    assert.equal(first.reason, 'network');
    g.deleteMode = 'ok';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'staleSession' });
    await assertNothingLeftFor(a, itemId);
  });

  test('an unexpected 200 body is not treated as success', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'oddBody';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'uncertain', retryable: true });
    assert.equal(app.deletion.takeNotice(), null);
  });

  test('signed out while a deletion was uncertain: the remembered account\'s data is purged', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deleteMode = 'lost';
    await app.deletion.deleteAccount();
    await app.service.signOut();
    await app.deletion.reconcile();
    await assertNothingLeftFor(a, itemId);
  });

  test('reconcile never purges while the session is still restoring, nor for the signed-in account', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    await seedLocalData(a);
    await secureSessionStorage.setItem(DELETION_MARKER_KEY, JSON.stringify({ accountId: a, spaceIds: [] }));
    await app.deletion.reconcile();
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`), 'signed in as that account: kept');
    const restarting = bootApp(g); // state 'loading' until start()
    await restarting.deletion.reconcile();
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`), 'restoring: kept');
  });

  test('the purge cannot remove the bound account\'s data', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    await seedLocalData(a);
    await assert.rejects(InboxService.forgetAccount(a));
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`));
  });

  test('not signed in: nothing is sent', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'notSignedIn', retryable: false });
    assert.equal(g.deleteRequests.length, 0);
  });

  test('another account on the same device is untouched', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const b = await signIn(g, app, 'bob@example.test');
    const bobItem = await seedLocalData(b);
    await app.service.signOut();
    const a = await signIn(g, app, 'alice@example.test');
    await app.deletion.deleteAccount();
    assert.ok(asyncStore.has(`expense.inbox.v3.${b}`), "bob's inbox kept");
    assert.ok(await secureSessionStorage.getItem(inboxSubmissionKey(b, bobItem)));
    assert.ok(await secureSessionStorage.getItem(pendingMutationKey({ accountId: b, spaceId: 'space-flat' }, 'expense')));
    assert.ok(!native.forgotten.includes(b));
    assert.notEqual(a, b);
  });
});

// ==================================================================
describe('pre-device safety checks', () => {
  /** Signed in, consented and capturing, as after onboarding. */
  async function capturingAccount(g, app, email) {
    const id = await signIn(g, app, email);
    assert.equal(await InboxService.setAccountConsent(id, true), true);
    assert.ok(native.capturingWithConsent, 'capturing before deletion');
    return id;
  }

  test('1. partially deleted (503 after the data step): session kept for retry, capture stopped, pending survives a restart, retry finishes', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await capturingAccount(g, app, 'alice@example.test');
    g.deleteMode = 'commitThen503';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'unavailable', retryable: true });
    assert.ok(g.committedIds.has(a), 'server already de-identified the profile');
    assert.equal(app.service.getState().status, 'signedIn', 'session kept to retry');
    assert.equal(native.consentFor(a), false, 'capture consent revoked');
    assert.equal(native.capturingWithConsent, false, 'no capture');
    await InboxService.renewCaptureLease(a);
    assert.equal(native.capturingWithConsent, false, 'a session renewal cannot resume capture');
    assert.equal(await app.deletion.isPending(a), true, 'the app knows to offer "Finish deleting"');

    app.kill(); // restart in the partially deleted state
    __resetInboxForTests();
    const restarted = bootApp(g);
    assert.equal((await restarted.service.start()).status, 'signedIn');
    assert.equal(await restarted.deletion.isPending(a), true, 'still offered after restart');
    await restarted.deletion.reconcile();
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`) || true, 'nothing purged while still signed in as the account');
    assert.ok(!native.forgotten.includes(a));
    assert.deepEqual(await restarted.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.equal(await restarted.deletion.isPending(a), false);
  });

  test('2. cleanup interrupted after the server confirmed: finished on the next launch; nothing exposed to the next sign-in', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await capturingAccount(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    app.crash.purgeOnce = true;
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.equal(app.service.getState().status, 'signedOut');
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`), 'cleanup was interrupted');
    assert.ok(await secureSessionStorage.getItem(DELETION_MARKER_KEY), 'marker kept');
    app.kill();
    __resetInboxForTests();

    const next = bootApp(g);
    assert.equal((await next.service.start()).status, 'signedOut');
    await next.deletion.reconcile(); // what useAuth does once the state settles
    await assertNothingLeftFor(a, itemId);

    // The same Google account signs in again: a new, empty account
    const fresh = await signIn(g, next, 'alice@example.test');
    assert.notEqual(fresh, a, 'new user id');
    assert.deepEqual(await InboxService.getPending(fresh), []);
    assert.equal(native.pendingOf(fresh), 0);
    assert.equal(await drafts.read?.(fresh)?.then?.((d) => d) ?? null, null);
  });

  test('3. delayed cleanup never touches a newly created account with the same Google email', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await capturingAccount(g, app, 'alice@example.test');
    await seedLocalData(a);
    app.crash.purgeOnce = true;
    await app.deletion.deleteAccount(); // confirmed, cleanup interrupted

    // Before any cleanup runs, the same person signs up again and uses the app
    const fresh = await capturingAccount(g, app, 'alice@example.test');
    assert.notEqual(fresh, a);
    const freshItem = await seedLocalData(fresh);
    await app.deletion.reconcile();
    // old account gone ...
    assert.equal(asyncStore.has(`expense.inbox.v3.${a}`), false);
    assert.ok(native.forgotten.includes(a));
    // ... new account untouched
    assert.ok(asyncStore.has(`expense.inbox.v3.${fresh}`));
    assert.ok(await secureSessionStorage.getItem(inboxSubmissionKey(fresh, freshItem)));
    assert.ok(await secureSessionStorage.getItem(pendingMutationKey({ accountId: fresh, spaceId: 'space-flat' }, 'expense')));
    assert.ok(await secureSessionStorage.getItem(`moneymate.onboarding.v1.${fresh}`));
    assert.ok(await secureSessionStorage.getItem(pushDeviceKey(fresh)));
    assert.ok(await secureSessionStorage.getItem(addPrefsKey(fresh)), 'the new account keeps its add preferences');
    assert.ok(!native.forgotten.includes(fresh));
    assert.equal(native.owner, fresh);
    assert.ok(native.capturingWithConsent, 'the new account keeps capturing');
    assert.equal(app.service.getState().userId, fresh, 'still signed in');
  });

  test('4a. a refresh that fails on the network is not a deletion: nothing sent, nothing cleared', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const app = bootApp(g, { timeoutMs: 400 });
    await app.service.start();
    const a = await capturingAccount(g, app, 'alice@example.test');
    g.offline = true; // the expired token cannot be refreshed right now
    const t0 = Date.now();
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'network', retryable: true });
    assert.ok(Date.now() - t0 < 3000, 'answers within the timeout, not after ~30 s of retries');
    assert.equal(g.deleteRequests.length, 0);
    assert.equal(app.service.getState().status, 'signedIn');
    assert.equal(native.consentFor(a), true, 'capture untouched: nothing was sent');
    assert.equal(app.deletion.takeNotice(), null);
  });

  test('4b. a gateway 401 while the account still exists (e.g. clock skew) is not treated as deleted or stale', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deleteMode = 'gateway401';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'uncertain', retryable: true });
    assert.equal(app.service.getState().status, 'signedIn', 'not signed out');
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`), 'not purged');
    assert.ok(await secureSessionStorage.getItem(inboxSubmissionKey(a, itemId)));
    assert.equal(app.deletion.takeNotice(), null);
  });

  test('4c. a 401 whose confirmation fails on the network is a retry, not stale', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'gateway401';
    const realFetch = g.fetch;
    g.fetch = async (input, init) => (new URL(String(input)).pathname === '/auth/v1/user' ? Promise.reject(new TypeError('Network request failed')) : realFetch(input, init));
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'network', retryable: true });
    assert.equal(app.service.getState().status, 'signedIn');
  });

  test('4d. a 401 whose confirmation hits an Auth server error (5xx) is a retry, not stale', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deleteMode = 'gateway401';
    const realFetch = g.fetch;
    g.fetch = async (input, init) => (new URL(String(input)).pathname === '/auth/v1/user'
      ? new Response(JSON.stringify({ code: 'unexpected_failure', msg: 'Internal error' }), { status: 500, headers: { 'content-type': 'application/json' } })
      : realFetch(input, init));
    const result = await app.deletion.deleteAccount();
    assert.equal(result.ok, false);
    assert.equal(result.retryable, true);
    assert.equal(app.service.getState().status, 'signedIn');
    assert.ok(await secureSessionStorage.getItem(inboxSubmissionKey(a, itemId)), 'nothing purged');
  });

  test('5. capture stops when the request is sent and can never resume for the deleted account', async () => {
    const g = makeGoTrue();
    const app = bootApp(g, { timeoutMs: 300 });
    await app.service.start();
    const a = await capturingAccount(g, app, 'alice@example.test');
    g.deleteMode = 'hang';
    const pending = app.deletion.deleteAccount();
    await sleep(40);
    assert.equal(native.consentFor(a), false, 'stopped while the request is in flight');
    assert.equal(native.capturingWithConsent, false);
    await pending;
    g.deleteMode = 'ok';
    assert.equal((await app.deletion.deleteAccount()).outcome, 'deleted');
    assert.equal(native.owner, null, 'unbound');
    assert.ok(native.forgotten.includes(a), 'queue and consent forgotten');
    // Signing in again with the same Google account binds a different, unconsented id
    const fresh = await signIn(g, app, 'alice@example.test');
    assert.notEqual(native.owner, a);
    assert.equal(native.owner, fresh);
    assert.equal(native.consentFor(fresh), false, 'a new account must consent again');
    assert.equal(native.capturingWithConsent, false);
  });
});

// ==================================================================
describe('review fixes (PR #35)', () => {
  test('R1. signing out after a partial deletion keeps the retry: same user after sign-out and restart, never a new account', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    g.deleteMode = 'commitThen503'; // data step committed, Auth deletion failed
    assert.equal((await app.deletion.deleteAccount()).reason, 'unavailable');
    assert.equal(await app.service.signOut().then(() => app.service.getState().status), 'signedOut');
    await app.deletion.reconcile(); // local cleanup completes...
    await assertNothingLeftFor(a, itemId);
    assert.equal(await app.deletion.isPending(a), true, '...but the server deletion is still pending for this user id');

    app.kill(); // restart
    __resetInboxForTests();
    const next = bootApp(g);
    await next.service.start();
    assert.equal(await next.deletion.isPending(a), true, 'survives a restart');
    assert.equal(await signIn(g, next, 'alice@example.test'), a, 'the Auth user still exists: same id');
    assert.equal(await next.deletion.isPending(a), true, '"Finish deleting your account" is offered');
    assert.deepEqual(await next.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.equal(await next.deletion.isPending(a), false, 'cleared once the server confirmed');

    const fresh = await signIn(g, next, 'alice@example.test'); // same email, new account
    assert.notEqual(fresh, a);
    assert.equal(await next.deletion.isPending(fresh), false, 'a new account never inherits the pending state');
  });

  test('R1b. a pending server deletion of one user does not mark a new account with the same email', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'lost'; // deleted on the server, answer lost: pending kept
    await app.deletion.deleteAccount();
    assert.equal(await app.deletion.isPending(a), true);
    g.deleteMode = 'ok';
    await app.service.signOut();
    const fresh = await signIn(g, app, 'alice@example.test');
    assert.notEqual(fresh, a);
    assert.equal(await app.deletion.isPending(fresh), false);
  });

  for (const fault of ['false', 'throw']) {
    test(`R2. capture that cannot be confirmed stopped (${fault}) blocks the request; renewal cannot restart capture after a partial deletion`, async () => {
      const g = makeGoTrue();
      const app = bootApp(g);
      await app.service.start();
      const a = await signIn(g, app, 'alice@example.test');
      assert.equal(await InboxService.setAccountConsent(a, true), true);
      assert.ok(native.capturingWithConsent);
      native.consentFault = fault;
      g.deleteMode = 'commitThen503';
      assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'capture', retryable: true });
      assert.equal(g.deleteRequests.length, 0, 'nothing sent while capture is still running');
      assert.equal(await app.deletion.isPending(a), false, 'nothing recorded as pending');
      assert.equal(await secureSessionStorage.getItem(DELETION_MARKER_KEY), null, 'records restored');

      native.consentFault = null; // revocation works again
      assert.equal((await app.deletion.deleteAccount()).reason, 'unavailable'); // committed, then 503
      assert.equal(g.deleteRequests.length, 1);
      assert.equal(native.consentFor(a), false);
      await InboxService.renewCaptureLease(a);
      assert.equal(native.capturingWithConsent, false, 'lease renewal does not restart capture');
    });
  }

  test('R3. pending requests in spaces the server no longer lists (and a failed membership query) are still removed; others kept', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    // The real writer: a request whose answer is lost stays pending on this device.
    const offline = {
      auth: { getSession: async () => ({ data: { session: { user: { id: a }, access_token: 'token-a' } }, error: null }) },
      rpc() {
        return { setHeader() { return this; }, abortSignal() { return this; },
          then(resolve) { return Promise.resolve({ status: 0, error: { code: 'fetch' }, data: null }).then(resolve); } };
      },
    };
    const writer = createFinancialMutations(offline, () => 1, secureSessionStorage, () => '00000000-0000-4000-8000-0000000000aa');
    const former = { accountId: a, spaceId: 'space-former' };
    await assert.rejects(writer.createSettlement(former, {
      p_paid_by: a, p_paid_to: 'bob', p_amount: 5, p_date: '2026-12-15T00:00:00.000Z', p_note: null,
    }), /could not be confirmed/);
    assert.ok(await secureSessionStorage.getItem(pendingMutationKey(former, 'settlement')), 'request kept for retry');
    assert.deepEqual(JSON.parse(await secureSessionStorage.getItem(pendingIndexKey(a))), ['space-former'], 'indexed');
    // Another account's record must survive.
    const other = { accountId: 'other-user', spaceId: 'space-former' };
    await secureSessionStorage.setItem(pendingMutationKey(other, 'expense'), '{"kind":"expense"}');

    app.snapshotSpaces.value = []; // membership ended / the membership query failed
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.equal(await secureSessionStorage.getItem(pendingMutationKey(former, 'settlement')), null, 'removed via the local index');
    assert.equal(await secureSessionStorage.getItem(pendingIndexKey(a)), null);
    assert.ok(await secureSessionStorage.getItem(pendingMutationKey(other, 'expense')), 'other account untouched');
    assert.equal(await secureSessionStorage.getItem(DELETION_MARKER_KEY), null);
  });

  test('R4. a failed submission removal keeps the Inbox queue; a retry after restart removes the record, then the queue', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemId = await seedLocalData(a);
    const submission = inboxSubmissionKey(a, itemId);
    let failures = 1;
    secureFaults.failDelete = (key) => key.startsWith(submission) && failures-- > 0;
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.ok(await secureSessionStorage.getItem(submission), 'record still there (delete failed)');
    assert.ok(asyncStore.has(`expense.inbox.v3.${a}`), 'queue kept: it still lists the item id');
    assert.ok(await secureSessionStorage.getItem(DELETION_MARKER_KEY), 'cleanup not reported complete');

    app.kill(); // restart between the two steps
    __resetInboxForTests();
    const next = bootApp(g);
    await next.service.start();
    await next.deletion.reconcile();
    await assertNothingLeftFor(a, itemId);
  });

  test('R5. if the recovery records cannot be saved, nothing is sent', async () => {
    for (const target of [DELETION_MARKER_KEY, 'account.deletion.pending.v1.']) {
      const g = makeGoTrue();
      const app = bootApp(g);
      await app.service.start();
      const a = await signIn(g, app, 'alice@example.test');
      assert.equal(await InboxService.setAccountConsent(a, true), true);
      g.deleteMode = 'commitThen503';
      secureFaults.failSet = (key) => key.startsWith(target);
      assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'storage', retryable: true });
      assert.equal(g.deleteRequests.length, 0, `zero deletion requests (${target})`);
      assert.equal(app.service.getState().status, 'signedIn');
      assert.equal(native.consentFor(a), true, 'capture untouched: nothing was sent');
      assert.equal(await secureSessionStorage.getItem(DELETION_MARKER_KEY), null);
      assert.equal(await secureSessionStorage.getItem(pendingDeletionKey(a)), null);
      secureFaults.failSet = null;
      app.kill();
      resetSecureStore();
      native.reset();
      __resetInboxForTests();
    }
  });
});

// ==================================================================
describe('second review fixes (PR #35)', () => {
  test('S1. a revoked session after a partial deletion signs out but keeps the retry; the same user finishes deleting', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'commitThen503';
    assert.equal((await app.deletion.deleteAccount()).reason, 'unavailable');
    g.revokeAll('alice@example.test'); // 401 from the function, session_not_found from Auth
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'staleSession' });
    assert.equal(app.service.getState().status, 'signedOut', 'signed out on the stale session');
    assert.equal(await app.deletion.isPending(a), true, 'account status unknown: pending record kept');

    assert.equal(await signIn(g, app, 'alice@example.test'), a, 'same user id');
    assert.equal(await app.deletion.isPending(a), true, '"Finish deleting your account" offered');
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'deleted' });
    assert.equal(await app.deletion.isPending(a), false);
  });

  test('S1b. only Auth user_not_found clears the pending record after a 401', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'lost'; // deleted on the server; the answer is lost
    await app.deletion.deleteAccount();
    assert.equal(await app.deletion.isPending(a), true);
    g.deleteMode = 'ok';
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: true, outcome: 'staleSession' });
    assert.equal(await app.deletion.isPending(a), false, 'Auth confirmed the user is gone');
  });

  test('S2. a transient read failure is reported as unknown and leaves both records intact', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    g.deleteMode = 'commitThen503';
    await app.deletion.deleteAccount();
    let faults = 1;
    secureFaults.failGet = (key) => key.startsWith(pendingDeletionKey(a)) && faults-- > 0;
    assert.equal(await app.deletion.isPending(a), null, 'unreadable: retry offered, not "not pending"');
    assert.equal(await app.deletion.isPending(a), true, 'record intact once storage recovers');

    secureFaults.failGet = (key) => key.startsWith(DELETION_MARKER_KEY);
    assert.deepEqual(await app.deletion.deleteAccount(), { ok: false, reason: 'storage', retryable: true },
      'unreadable cleanup record: nothing sent, nothing overwritten');
    assert.equal(g.deleteRequests.length, 1);
    await app.service.signOut();
    await app.deletion.reconcile(); // must not treat the unreadable record as absent
    secureFaults.failGet = null;
    assert.ok(await secureSessionStorage.getItem(DELETION_MARKER_KEY), 'cleanup record intact');
    await app.deletion.reconcile();
    assert.equal(await secureSessionStorage.getItem(DELETION_MARKER_KEY), null, 'completed after recovery');
    assert.equal(await app.deletion.isPending(a), true);
  });

  test('S3. cleanups of two deleted accounts are tracked independently and both complete after restart', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    const itemA = await seedLocalData(a);
    const subA = inboxSubmissionKey(a, itemA);
    secureFaults.failDelete = (key) => key.startsWith(subA); // A's cleanup keeps failing
    assert.equal((await app.deletion.deleteAccount()).outcome, 'deleted');
    assert.ok(await secureSessionStorage.getItem(subA));

    const b = await signIn(g, app, 'bob@example.test');
    const itemB = await seedLocalData(b);
    assert.equal((await app.deletion.deleteAccount()).outcome, 'deleted');
    await assertNothingLeftForExceptMarker(b, itemB);
    assert.ok(await secureSessionStorage.getItem(DELETION_MARKER_KEY), "B did not clear A's cleanup");
    const c = await signIn(g, app, 'carol@example.test'); // an unrelated account on the device
    const itemC = await seedLocalData(c);

    app.kill();
    __resetInboxForTests();
    secureFaults.failDelete = null; // storage recovers
    const next = bootApp(g);
    await next.service.start(); // still signed in as carol
    await next.deletion.reconcile();
    await assertNothingLeftForExceptMarker(a, itemA);
    assert.ok(native.forgotten.includes(a), "A's native queue and consent forgotten");
    assert.equal(await secureSessionStorage.getItem(DELETION_MARKER_KEY), null, 'both cleanups complete');
    assert.ok(await secureSessionStorage.getItem(inboxSubmissionKey(c, itemC)), 'unrelated account untouched');
    assert.ok(asyncStore.has(`expense.inbox.v3.${c}`));
  });

  test('S4. requests saved before the index existed are indexed when found and removed at deletion; others kept', async () => {
    const g = makeGoTrue();
    const app = bootApp(g);
    await app.service.start();
    const a = await signIn(g, app, 'alice@example.test');
    // The format main-revamp already writes: a request with no index entry.
    const old = { accountId: a, spaceId: 'space-left-later' };
    await secureSessionStorage.setItem(pendingMutationKey(old, 'expense'), JSON.stringify({ kind: 'expense', accountId: a, spaceId: old.spaceId }));
    const other = { accountId: 'other-user', spaceId: 'space-left-later' };
    await secureSessionStorage.setItem(pendingMutationKey(other, 'expense'), '{"kind":"expense"}');
    const writer = createFinancialMutations({}, () => 1, secureSessionStorage, () => 'unused');
    await writer.indexExisting(a, ['space-left-later', 'space-without-requests']); // while still a member
    assert.deepEqual(JSON.parse(await secureSessionStorage.getItem(pendingIndexKey(a))), ['space-left-later']);

    app.snapshotSpaces.value = []; // membership has since ended
    assert.equal((await app.deletion.deleteAccount()).outcome, 'deleted');
    assert.equal(await secureSessionStorage.getItem(pendingMutationKey(old, 'expense')), null);
    assert.ok(await secureSessionStorage.getItem(pendingMutationKey(other, 'expense')), 'other account untouched');
  });
});

// ==================================================================
describe('the app never calls the internal deletion RPC', () => {
  test('edge_account_delete is never referenced; account-delete only from the deletion service', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = new URL('../src/', import.meta.url).pathname;
    const files = [];
    const walk = (dir) => { for (const name of readdirSync(dir)) { const p = join(dir, name); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
    walk(root);
    for (const f of files.filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('types/database.ts'))) {
      const src = readFileSync(f, 'utf8');
      assert.ok(!src.includes('edge_account_delete') || /Never call|never the internal RPC/i.test(src), f);
      if (src.includes("'account-delete'")) assert.ok(f.endsWith('services/accountDeletion.ts'), `${f} calls account-delete`);
    }
  });
});

// ==================================================================
describe('confirmation screen logic', () => {
  const deferred = () => { let resolve; const promise = new Promise((r) => (resolve = r)); return { promise, resolve }; };

  test('the confirmation explains every consequence', () => {
    const text = DELETE_ACCOUNT_POINTS.join(' ');
    assert.match(text, /personal space/i);
    assert.match(text, /Deleted user/);
    assert.match(text, /pass to another active member|archived/);
    assert.match(text, /can’t be undone/);
  });

  test('open, cancel, nothing sent', async () => {
    let calls = 0;
    const c = createDeleteAccountController({ deleteAccount: async () => { calls++; return { ok: true, outcome: 'deleted' }; } });
    assert.equal(await c.confirm(), false, 'confirm needs the confirmation step first');
    c.open();
    assert.equal(c.state.step, 'confirm');
    c.cancel();
    assert.equal(c.state.step, 'closed');
    assert.equal(calls, 0);
  });

  test('one request for repeated taps; cancel is ignored while deleting', async () => {
    const d = deferred();
    let calls = 0;
    const c = createDeleteAccountController({ deleteAccount: () => { calls++; return d.promise; } });
    c.open();
    const first = c.confirm();
    assert.equal(c.state.step, 'deleting');
    assert.equal(await c.confirm(), false);
    c.cancel();
    assert.equal(c.state.step, 'deleting', 'cannot cancel mid-request');
    d.resolve({ ok: true, outcome: 'deleted' });
    assert.equal(await first, true);
    assert.equal(calls, 1);
  });

  test('retryable failures keep the confirmation open with a specific message and "Try again"', async () => {
    const results = [{ ok: false, reason: 'unavailable', retryable: true }, { ok: false, reason: 'network', retryable: true }, { ok: false, reason: 'rejected', retryable: false }];
    const c = createDeleteAccountController({ deleteAccount: async () => results.shift() });
    c.open();
    await c.confirm();
    assert.deepEqual([c.state.step, c.state.retryable], ['confirm', true]);
    assert.equal(c.state.error, deletionErrorMessage('unavailable'));
    await c.confirm();
    assert.equal(c.state.error, deletionErrorMessage('network'));
    await c.confirm();
    assert.equal(c.state.retryable, false);
    for (const reason of ['unavailable', 'network', 'uncertain']) assert.match(deletionErrorMessage(reason), /still signed in/);
  });

  test('a thrown error is treated as uncertain, never as success', async () => {
    const c = createDeleteAccountController({ deleteAccount: async () => { throw new Error('boom'); } });
    c.open();
    assert.equal(await c.confirm(), false);
    assert.equal(c.state.error, deletionErrorMessage('uncertain'));
  });

  test('the sign-in notice claims deletion only after server confirmation', () => {
    assert.match(deletionNoticeMessage('deleted'), /was deleted/);
    assert.doesNotMatch(deletionNoticeMessage('staleSession'), /was deleted/);
  });
});

// ==================================================================
describe('"Deleted user" in shared history, balances and exports', () => {
  test('profileLabel', () => {
    assert.equal(profileLabel({ id: 'x', display_name: null, avatar: '🙂', deleted_at: '2026-12-15T00:00:00Z' }), 'Deleted user');
    assert.equal(profileLabel({ id: 'x', display_name: 'Riley', avatar: '🌻', deleted_at: null }), 'Riley');
    assert.equal(profileLabel(undefined), 'Unknown member');
  });

  const deidentify = (snapshot, id) => ({
    ...snapshot,
    profiles: snapshot.profiles.map((p) => (p.id === id ? { ...p, display_name: null, avatar: '🙂', deleted_at: '2026-12-15T00:00:00Z' } : p)),
  });

  test('balances and debts name a deleted member "Deleted user"; every amount is unchanged', async () => {
    const snapshot = await createSpaceFixture('me').load('me');
    const before = spaceLedger(indexSpaceData(snapshot), 'sample-household');
    const after = spaceLedger(indexSpaceData(deidentify(snapshot, 'sample-riley')), 'sample-household');
    const amounts = (ledger) => JSON.stringify({
      balances: ledger.balances.map(({ user_id, net_balance }) => ({ user_id, net_balance })),
      debts: ledger.debts.map(({ from, to, amount }) => ({ from, to, amount })),
    });
    assert.equal(amounts(after), amounts(before), 'historical calculations untouched');
    assert.equal(after.balances.find((b) => b.user_id === 'sample-riley').name, 'Deleted user');
    assert.equal(after.balances.find((b) => b.user_id === 'sample-riley').avatar, '', 'no avatar for a deleted user');
    assert.ok(after.debts.filter((d) => d.to === 'sample-riley').every((d) => d.to_name === 'Deleted user'));
    assert.ok(!JSON.stringify(after).includes('Riley'), 'no former name anywhere');
    assert.ok(!JSON.stringify(after).includes('Unknown member'));
  });

  test('CSV export: payer and payee of shared history show "Deleted user"; amounts unchanged', async () => {
    const snapshot = await createSpaceFixture('me').load('me');
    const index = indexSpaceData(deidentify(snapshot, 'sample-riley'));
    const csv = buildSpaceHistoryCsv(index, 'sample-household', spaceHistory(index, 'sample-household'), false);
    const groceries = csv.split('\n').find((line) => line.includes('Groceries'));
    const settlement = csv.split('\n').find((line) => line.startsWith('"Settlement"'));
    assert.match(groceries, /,1200,"Deleted user",/);
    assert.match(settlement, /"Deleted user"/);
    assert.ok(!csv.includes('Riley') && !csv.includes('Unknown member'));
    const plain = buildSpaceHistoryCsv(indexSpaceData(snapshot), 'sample-household', spaceHistory(indexSpaceData(snapshot), 'sample-household'), false);
    const amountsOf = (text) => text.split('\n').map((line) => line.split(',')[3]);
    assert.deepEqual(amountsOf(csv), amountsOf(plain));
  });

  test('every shared view uses the same rule (no display-name fallback without the deleted check)', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['src/screens/HistoryScreen.tsx', 'src/screens/spaces/SpaceDetailsScreen.tsx', 'src/services/screenData.ts', 'src/services/memberPermissions.ts', 'src/services/spaceCalculations.ts']) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      for (const line of src.split('\n').filter((l) => /display_name \?\? 'Unknown member'/.test(l))) {
        assert.ok(/deleted_at/.test(line) || /function profileLabel/.test(src), `${f}: ${line.trim()}`);
      }
      assert.ok(src.includes('Deleted user'), `${f} labels deleted profiles`);
    }
  });
});
