// Tests for issue #8 (Google sign-in auth service and secure session storage).
// - Storage: the real adapter over an in-memory SecureStore stub that enforces
//   SecureStore's key alphabet and 2048-byte limit, with fault injection.
// - Session lifecycle: the REAL supabase-js client (same version as the app)
//   talking to a scripted in-memory GoTrue via `global.fetch`. No network, no
//   real Supabase project. All accounts, codes and tokens are synthetic.
//
// Run: npm run test:auth
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { secureStore, secureFaults, secureStats, resetSecureStore } from './test-support/stubs/secureStore.mjs';
import { store as asyncStore } from './test-support/stubs/asyncStorage.mjs';
import { makeGoTrue } from './test-support/fakeGoTrue.mjs';
import * as CredentialStub from './test-support/stubs/googleCredential.mjs';
const { credential: google, sha256Hex } = CredentialStub;

const storageMod = await import('../src/services/secureSessionStorage.ts');
const {
  createChunkedSecureStorage, createSecureStoreBackend, secureSessionStorage, splitIntoChunks, checksum,
  AUTH_STORAGE_KEY, CHUNK_BYTES, MAX_CHUNKS, SessionTooLargeError,
} = storageMod;
const { safeProcessLock } = await import('../src/services/authLock.ts');
const { createGoogleAuth, classifyCredentialError } = await import('../src/services/googleAuth.ts');
const authMod = await import('../src/services/auth.ts');
const {
  createAuthService, nextAuthState, endedUserId, classifyAuthError, classifyIdTokenError, authService,
} = authMod;

const K = 'test.session';
const backend = createSecureStoreBackend();
const keysFor = (k) => [...secureStore.keys()].filter((x) => x === `${k}.m` || x.startsWith(`${k}.a.`) || x.startsWith(`${k}.b.`)).sort();
const big = (n, ch = 'x') => ch.repeat(n);

// Console capture: nothing this module does may print a code or a token.
const printed = [];
const originalConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
beforeEach(() => {
  resetSecureStore();
  asyncStore.clear();
  google.reset();
  printed.length = 0;
  for (const m of Object.keys(originalConsole)) console[m] = (...args) => printed.push(args.map(String).join(' '));
});
afterEach(() => {
  Object.assign(console, originalConsole);
});

// ==================================================================
describe('secure session storage', () => {
  test('round-trips small, empty and multi-chunk values; every stored value stays under 2048 bytes', async () => {
    const s = createChunkedSecureStorage(backend);
    for (const v of ['', 'a', big(CHUNK_BYTES), big(CHUNK_BYTES + 1), big(CHUNK_BYTES * 3 + 17)]) {
      await s.setItem(K, v);
      assert.equal(await s.getItem(K), v);
    }
    assert.ok(secureStats.maxValueBytes <= 2048);
  });

  test('multi-byte characters are never split across chunks', async () => {
    const s = createChunkedSecureStorage(backend);
    const v = '₹🙂é'.repeat(900) + 'tail';
    for (const c of splitIntoChunks(v)) assert.ok(Buffer.byteLength(c, 'utf8') <= CHUNK_BYTES);
    await s.setItem(K, v);
    assert.equal(await s.getItem(K), v);
  });

  test('replacing with a shorter value removes every chunk of the old one', async () => {
    const s = createChunkedSecureStorage(backend);
    await s.setItem(K, big(CHUNK_BYTES * 4));
    await s.setItem(K, 'short');
    assert.equal(await s.getItem(K), 'short');
    assert.equal(keysFor(K).length, 2); // manifest + 1 chunk
  });

  test('crash while writing a new value: the old value is still returned, and the debris is cleaned by the next write', async () => {
    const s = createChunkedSecureStorage(backend);
    const old = big(CHUNK_BYTES * 2, 'o');
    await s.setItem(K, old);
    let writes = 0;
    secureFaults.failSet = () => ++writes === 3; // dies on the 3rd chunk of the new value
    await assert.rejects(s.setItem(K, big(CHUNK_BYTES * 3, 'n')));
    secureFaults.failSet = null;
    assert.equal(await s.getItem(K), old);

    await s.setItem(K, 'fresh');
    assert.equal(await s.getItem(K), 'fresh');
    assert.equal(keysFor(K).length, 2);
  });

  test('crash after the commit but before cleanup: the new value is returned; the next write removes stale chunks', async () => {
    const s = createChunkedSecureStorage(backend);
    await s.setItem(K, big(CHUNK_BYTES * 3, 'o'));
    secureFaults.failDelete = () => true; // cleanup fails entirely
    const issues = [];
    const s2 = createChunkedSecureStorage(backend, { onIssue: (i) => issues.push(i) });
    await s2.setItem(K, 'new');
    assert.ok(issues.includes('cleanupFailed'));
    secureFaults.failDelete = null;
    assert.equal(await s2.getItem(K), 'new');
    await s2.setItem(K, 'newer');
    assert.equal(keysFor(K).length, 2);
  });

  test('a corrupted chunk, a missing chunk or a garbage manifest is never returned and is wiped', async () => {
    const issues = [];
    const s = createChunkedSecureStorage(backend, { onIssue: (i) => issues.push(i) });
    const cases = [
      (slot) => secureStore.set(`${K}.${slot}.1`, 'tampered'),
      (slot) => secureStore.delete(`${K}.${slot}.0`),
      () => secureStore.set(`${K}.m`, '{not json'),
      () => secureStore.set(`${K}.m`, JSON.stringify({ v: 1, slot: 'a', n: 99, len: 1, sum: '0' })),
    ];
    for (const damage of cases) {
      await s.setItem(K, big(CHUNK_BYTES * 2 + 5, 'v'));
      const slot = JSON.parse(secureStore.get(`${K}.m`)).slot;
      damage(slot);
      assert.equal(await s.getItem(K), null);
      assert.deepEqual(keysFor(K), []);
    }
    assert.ok(issues.every((i) => i === 'corrupt'));
  });

  test('a keystore read error (e.g. key invalidated) is treated as no session and wiped', async () => {
    const issues = [];
    const s = createChunkedSecureStorage(backend, { onIssue: (i) => issues.push(i) });
    await s.setItem(K, 'value');
    secureFaults.failGet = () => true;
    assert.equal(await s.getItem(K), null);
    secureFaults.failGet = null;
    assert.deepEqual(keysFor(K), []);
    assert.deepEqual(issues, ['unreadable']);
  });

  test('a value that is too large is rejected without touching the stored one', async () => {
    const s = createChunkedSecureStorage(backend);
    await s.setItem(K, 'keep');
    await assert.rejects(s.setItem(K, big(CHUNK_BYTES * MAX_CHUNKS + 1)), SessionTooLargeError);
    assert.equal(await s.getItem(K), 'keep');
  });

  test('removeItem deletes the manifest and every chunk; keys of other entries are untouched', async () => {
    const s = createChunkedSecureStorage(backend);
    await s.setItem(K, big(CHUNK_BYTES * 3));
    await s.setItem('other.key', 'x');
    await s.removeItem(K);
    assert.equal(await s.getItem(K), null);
    assert.deepEqual(keysFor(K), []);
    assert.equal(await s.getItem('other.key'), 'x');
  });

  test('concurrent operations are serialized (a read never sees a half-replaced value)', async () => {
    const s = createChunkedSecureStorage(backend);
    const a = big(CHUNK_BYTES * 3, 'a');
    const b = big(CHUNK_BYTES * 3, 'b');
    await s.setItem(K, a);
    const reads = [];
    const ops = [];
    for (let i = 0; i < 6; i++) {
      ops.push(s.setItem(K, i % 2 ? a : b));
      ops.push(s.getItem(K).then((v) => reads.push(v)));
    }
    await Promise.all(ops);
    assert.ok(reads.every((v) => v === a || v === b));
  });

  test('keys outside the SecureStore alphabet are refused', async () => {
    const s = createChunkedSecureStorage(backend);
    assert.throws(() => s.getItem('bad key/with spaces'));
  });

  test('checksum differs for different values', () => {
    assert.notEqual(checksum('abc'), checksum('abd'));
    assert.equal(checksum('abc'), checksum('abc'));
  });
});

// ==================================================================
describe('session state machine', () => {
  const loading = { status: 'loading' };
  const alice = { status: 'signedIn', userId: 'u-alice', email: 'alice@example.test', offline: false };

  test('transitions', () => {
    assert.deepEqual(nextAuthState(loading, { type: 'noSession' }), { status: 'signedOut', reason: 'none' });
    assert.deepEqual(nextAuthState(loading, { type: 'session', userId: 'u1', email: null }), { status: 'signedIn', userId: 'u1', email: null, offline: false });
    assert.deepEqual(nextAuthState(alice, { type: 'offline', userId: 'u-alice', email: 'alice@example.test' }), { ...alice, offline: true });
    assert.deepEqual(nextAuthState(alice, { type: 'noSession' }), { status: 'signedOut', reason: 'expired' });
    assert.deepEqual(nextAuthState(alice, { type: 'ended', reason: 'signedOut' }), { status: 'signedOut', reason: 'signedOut' });
    const out = { status: 'signedOut', reason: 'revoked' };
    assert.equal(nextAuthState(out, { type: 'noSession' }), out); // keeps the reason
  });

  test('endedUserId detects sign-out and account switch, not refresh or offline', () => {
    const bob = { ...alice, userId: 'u-bob' };
    assert.equal(endedUserId(alice, { status: 'signedOut', reason: 'signedOut' }), 'u-alice');
    assert.equal(endedUserId(alice, bob), 'u-alice');
    assert.equal(endedUserId(alice, { ...alice, offline: true }), null);
    assert.equal(endedUserId(loading, alice), null);
  });

});

/**
 * A new app process: fresh client and service over the same SecureStore.
 * Each boot has its own process lock (as separate app processes would), and
 * kill() freezes its network so background retries of a "dead" process can
 * never touch the shared storage afterwards.
 */
let bootSeq = 0;
const booted = [];
function boot(gotrue, hooks = [], options = {}) {
  const id = ++bootSeq;
  let dead = false;
  const client = createClient('http://gotrue.test', 'anon-test-key', {
    auth: {
      storage: secureSessionStorage,
      storageKey: AUTH_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: false, // no timers in tests; getSession refreshes on demand
      detectSessionInUrl: false,
      flowType: 'pkce',
      lock: (name, timeout, fn) => safeProcessLock(`${name}#${id}`, timeout, fn),
    },
    global: { fetch: (input, init) => (dead ? new Promise(() => {}) : gotrue.fetch(input, init)) },
  });
  const ended = [];
  const googleAuth = createGoogleAuth(CredentialStub, { webClientId: gotrue.googleClientId });
  const service = createAuthService(client, {
    storage: secureSessionStorage,
    storageKey: AUTH_STORAGE_KEY,
    onSessionEnded: [(u) => ended.push(u), ...hooks],
    sessionTimeoutMs: 300,
    google: googleAuth,
    ...options,
  });
  const app = { client, service, ended, googleAuth, kill: () => { dead = true; service.stop(); } };
  booted.push(app);
  return app;
}
afterEach(() => {
  while (booted.length) booted.pop().kill();
});

/** The user picks `email` in Google's account picker. */
/** The user picks `email` in Google's account chooser; the token carries the attempt's hashed nonce. */
function pickGoogleAccount(gotrue, email, claims = {}, extra = {}) {
  google.next.push({ mint: (hashedNonce) => gotrue.googleToken({ sub: `g-${email}`, email, nonce: hashedNonce, ...claims }), ...extra });
}

async function signIn(gotrue, service, email) {
  pickGoogleAccount(gotrue, email);
  const res = await service.signInWithGoogle();
  assert.equal(res.ok, true, `sign in ${email}: ${JSON.stringify(res)}`);
  return res.value.userId;
}

function assertNoSecretsLeaked(gotrue) {
  const asyncDump = JSON.stringify([...asyncStore.entries()]);
  const logs = printed.join('\n');
  const secureDump = JSON.stringify([...secureStore.entries()]);
  for (const secret of gotrue.issued) {
    assert.ok(!asyncDump.includes(secret), 'a token reached AsyncStorage');
    assert.ok(!logs.includes(secret), 'a token was logged');
    if (secret.includes('.gsig')) assert.ok(!secureDump.includes(secret), 'a Google ID token was stored');
  }
  assert.equal(asyncStore.size, 0, 'auth must not write to AsyncStorage');
}

describe('auth service against supabase-js', () => {
  test('first Google sign-in creates the account: signed in, session only in SecureStore (chunked), survives restart', async () => {
    const g = makeGoTrue();
    const { service, client } = boot(g);
    assert.deepEqual(await service.start(), { status: 'signedOut', reason: 'none' });
    const userId = await signIn(g, service, 'alice@example.test');
    assert.deepEqual(service.getState(), { status: 'signedIn', userId, email: 'alice@example.test', offline: false });
    assert.ok(g.calls.includes('POST /token?grant_type=id_token'));
    const manifest = JSON.parse(secureStore.get(`${AUTH_STORAGE_KEY}.m`));
    assert.ok(manifest.n >= 2, 'a real session needs more than one chunk');
    assert.ok(secureStats.maxValueBytes <= 2048);
    service.stop();
    client.auth.stopAutoRefresh();

    const restarted = boot(g);
    assert.deepEqual(await restarted.service.start(), { status: 'signedIn', userId, email: 'alice@example.test', offline: false });
    assert.equal(g.idTokenGrants, 1, 'restore does not ask Google again');
    assertNoSecretsLeaked(g);
  });

  test('the same Google account signs in to the same MoneyMate account', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    const first = await signIn(g, service, 'alice@example.test');
    await service.signOut();
    assert.equal(await signIn(g, service, 'alice@example.test'), first);
  });

  test('cancelling the account chooser (or an interrupted one) is not an error and calls no server', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    for (const outcome of ['cancelled', { code: 'CANCELLED' }, { code: 'INTERRUPTED' }, { code: 'NO_ACTIVITY' }]) {
      google.next.push(outcome);
      assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'cancelled' }, JSON.stringify(outcome));
    }
    assert.equal(g.calls.length, 0);
    assert.equal(service.getState().status, 'loading');
  });

  test('repeated taps share one account chooser and one token exchange', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    google.delayMs = 30;
    pickGoogleAccount(g, 'alice@example.test');
    const results = await Promise.all([service.signInWithGoogle(), service.signInWithGoogle(), service.signInWithGoogle()]);
    assert.ok(results.every((r) => r.ok && r.value.userId === results[0].value.userId));
    assert.equal(google.calls.signIn, 1);
    assert.equal(g.idTokenGrants, 1);
  });

  test('device outcomes: unsupported device, no Google account, failure, bad response, unknown; nothing reaches Supabase', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    google.available = false;
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'unsupportedDevice' });
    google.available = true;
    for (const [code, kind] of [['UNSUPPORTED', 'unsupportedDevice'], ['NO_CREDENTIAL', 'noGoogleAccount'], ['FAILED', 'googleFailed'], ['INVALID_RESPONSE', 'configuration'], ['SOMETHING_NEW', 'unknown']]) {
      google.next.push({ code });
      assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: kind }, code);
    }
    google.next.push({ mint: () => '' });
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'configuration' }, 'empty ID token');
    pickGoogleAccount(g, 'alice@example.test', {}, { rawNonce: 'not-a-hex-nonce' });
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'configuration' }, 'malformed raw nonce never sent');
    assert.equal(g.calls.length, 0, 'nothing reached Supabase');
  });

  test('nonce: raw value to Supabase, SHA-256 in the token; fresh for every attempt', async () => {
    const g = makeGoTrue();
    const sent = [];
    const realFetch = g.fetch;
    g.fetch = async (input, init) => {
      if (String(input).includes('grant_type=id_token')) sent.push(JSON.parse(init.body));
      return realFetch(input, init);
    };
    const { service } = boot(g);
    await signIn(g, service, 'alice@example.test');
    const first = google.lastNonce;
    assert.equal(sent[0].nonce, first.raw, 'the raw nonce is what Supabase receives');
    const claims = JSON.parse(Buffer.from(sent[0].id_token.split('.')[1], 'base64url').toString());
    assert.equal(claims.nonce, sha256Hex(first.raw), 'the token carries the SHA-256 (lowercase hex)');
    assert.notEqual(claims.nonce, first.raw);
    await service.signOut();
    await signIn(g, service, 'alice@example.test');
    assert.notEqual(google.lastNonce.raw, first.raw, 'new nonce per attempt');
  });

  test('replay protection: a token without its raw nonce, a wrong nonce, or another attempt\'s nonce is rejected', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    // 1. wrong raw nonce for this token
    pickGoogleAccount(g, 'mallory@example.test', {}, { rawNonce: 'a'.repeat(64) });
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'invalidToken' });
    // 2. an intercepted token replayed with no nonce, straight against the server
    pickGoogleAccount(g, 'alice@example.test');
    await service.signInWithGoogle();
    const captured = g.issued.filter((t) => t.includes('.gsig')).pop();
    await service.signOut();
    const { error } = await boot(g).client.auth.signInWithIdToken({ provider: 'google', token: captured });
    assert.ok(error, 'token alone is useless');
    // 3. the same token with a different attempt's raw nonce
    const { error: error2 } = await boot(g).client.auth.signInWithIdToken({ provider: 'google', token: captured, nonce: 'b'.repeat(64) });
    assert.ok(error2);
  });

  test('tokens Supabase rejects: wrong audience, expired, foreign issuer -> invalidToken; chooser state cleared', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    for (const claims of [{ aud: 'someone-elses-client' }, { expired: true }, { iss: 'https://evil.example' }]) {
      pickGoogleAccount(g, 'mallory@example.test', claims);
      const before = google.calls.signOut;
      assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'invalidToken' }, JSON.stringify(claims));
      assert.equal(google.calls.signOut, before + 1, 'retry shows the account chooser');
    }
    assert.equal(service.getState().status, 'loading');
    assert.equal(secureStore.size, 0, 'nothing stored');
    assertNoSecretsLeaked(g);
  });

  test('Google provider disabled on the server -> configuration; network failure -> network; no session either way', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    g.googleEnabled = false;
    pickGoogleAccount(g, 'alice@example.test');
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'configuration' });
    g.googleEnabled = true;
    g.offline = true;
    pickGoogleAccount(g, 'alice@example.test');
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'network' });
    assert.equal(secureStore.size, 0);
  });

  test('no Web client ID in the build -> notConfigured, Google never prompted', async () => {
    const g = makeGoTrue();
    const client = createClient('http://gotrue.test', 'anon-test-key', { auth: { storage: secureSessionStorage, storageKey: AUTH_STORAGE_KEY, persistSession: true, autoRefreshToken: false, lock: safeProcessLock }, global: { fetch: g.fetch } });
    const service = createAuthService(client, { storage: secureSessionStorage, storageKey: AUTH_STORAGE_KEY, google: createGoogleAuth(CredentialStub, { webClientId: '  ' }) });
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'notConfigured' });
    assert.equal(google.calls.signIn, 0);
    const bare = createAuthService(client, { storage: secureSessionStorage, storageKey: AUTH_STORAGE_KEY });
    assert.deepEqual(await bare.signInWithGoogle(), { ok: false, error: 'notConfigured' });
  });

  test('SecureStore holds the Supabase session (access + refresh token) and never the Google ID token', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    pickGoogleAccount(g, 'alice@example.test');
    assert.equal((await service.signInWithGoogle()).ok, true);
    const idToken = g.issued.filter((t) => t.includes('.gsig')).pop();
    const rawNonce = google.lastNonce.raw;
    const session = JSON.parse(await secureSessionStorage.getItem(AUTH_STORAGE_KEY));
    assert.ok(session.access_token && session.refresh_token, 'session tokens are persisted (in SecureStore only)');
    assert.ok(g.issued.includes(session.refresh_token));
    const everything = JSON.stringify([...secureStore.entries()]) + JSON.stringify([...asyncStore.entries()]);
    assert.ok(!everything.includes(idToken), 'the Google ID token is not persisted anywhere');
    assert.ok(!everything.includes(rawNonce), 'nor the raw nonce');
    assert.ok(!JSON.stringify([...asyncStore.entries()]).includes(session.refresh_token), 'session tokens never reach AsyncStorage');
    assert.equal(asyncStore.size, 0);
  });

  test('a sign-out during the token exchange wins: no session survives on the device', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    await signIn(g, service, 'alice@example.test');
    await service.signOut();
    g.idTokenDelayMs = 60;
    pickGoogleAccount(g, 'bob@example.test');
    const signingIn = service.signInWithGoogle();
    await new Promise((r) => setTimeout(r, 15)); // picker done, exchange in flight
    await service.signOut();
    assert.deepEqual(await signingIn, { ok: false, error: 'cancelled' });
    assert.equal(service.getState().status, 'signedOut');
    assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null, 'the late session was removed');
    assert.equal((await boot(g).service.start()).status, 'signedOut', 'and is not restored on the next launch');
    assert.equal(google.signedIn, false);
  });

  test('a leftover sign-out marker cannot sign out the account that signs in next', async () => {
    const g = makeGoTrue();
    await secureSessionStorage.setItem(`${AUTH_STORAGE_KEY}-signout-pending`, '1'); // removal failed earlier
    const first = boot(g);
    assert.equal((await first.service.start()).status, 'signedOut'); // finishes the old sign-out
    await secureSessionStorage.setItem(`${AUTH_STORAGE_KEY}-signout-pending`, '1'); // and suppose it stuck again
    const userId = await signIn(g, first.service, 'alice@example.test');
    assert.deepEqual(await boot(g).service.start(), { status: 'signedIn', userId, email: 'alice@example.test', offline: false });
  });

  test('a server error during signup (e.g. the profile trigger failing: HTTP 500) is "unavailable", not "offline"', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    g.idTokenStatus = 500;
    pickGoogleAccount(g, 'alice@example.test');
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'unavailable' });
    assert.equal(secureStore.size, 0);
  });

  test('a sign-out while the account picker is open wins: the picked token is not used', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    await signIn(g, service, 'alice@example.test');
    await service.signOut();
    google.delayMs = 40;
    pickGoogleAccount(g, 'bob@example.test');
    const signingIn = service.signInWithGoogle();
    await new Promise((r) => setTimeout(r, 10));
    await service.signOut(); // e.g. an interrupted-sign-out completion racing the picker
    assert.deepEqual(await signingIn, { ok: false, error: 'cancelled' });
    assert.equal(service.getState().status, 'signedOut');
    assert.equal(g.idTokenGrants, 1, 'only the first sign-in exchanged a token');
  });

  test('expired access token: refreshed on restart (token rotated and persisted)', async () => {
    const g = makeGoTrue();
    g.accessTtl = 30; // inside supabase-js's 90 s refresh margin: always due
    const { service } = boot(g);
    const userId = await signIn(g, service, 'dave@example.test');
    const before = secureStore.get(`${AUTH_STORAGE_KEY}.m`);

    const restarted = boot(g);
    assert.deepEqual(await restarted.service.start(), { status: 'signedIn', userId, email: 'dave@example.test', offline: false });
    assert.ok(g.calls.some((c) => c === 'POST /token?grant_type=refresh_token'));
    assert.notEqual(secureStore.get(`${AUTH_STORAGE_KEY}.m`), before, 'rotated session was stored');
    assertNoSecretsLeaked(g);
  });

  test('offline with an expired token: answers quickly as signed in (offline), session kept; recovers when the network returns', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10; // already expired
    const first = boot(g);
    const userId = await signIn(g, first.service, 'erin@example.test');
    first.kill();

    g.offline = true;
    const offlineApp = boot(g);
    const t0 = Date.now();
    assert.deepEqual(await offlineApp.service.start(), { status: 'signedIn', userId, email: 'erin@example.test', offline: true });
    assert.ok(Date.now() - t0 < 2000, 'start() does not wait for supabase-js\'s ~30 s retry loop');
    assert.deepEqual(offlineApp.ended, [], 'no sign-out hooks on a network failure');
    assert.ok(secureStore.has(`${AUTH_STORAGE_KEY}.m`), 'session kept for later');
    offlineApp.kill();

    g.offline = false;
    g.accessTtl = 3600;
    const back = boot(g);
    assert.deepEqual(await back.service.start(), { status: 'signedIn', userId, email: 'erin@example.test', offline: false });
    assertNoSecretsLeaked(g);
  });

  test('a running app that goes offline: the background refresh outcome arrives as an event', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = boot(g);
    const userId = await signIn(g, first.service, 'erin2@example.test');
    first.kill();

    g.offline = true;
    const app = boot(g);
    const seen = [];
    app.service.subscribe((s) => seen.push(s));
    assert.equal((await app.service.start()).offline, true);
    g.offline = false; // network returns while supabase-js is still retrying
    g.accessTtl = 3600;
    for (let i = 0; i < 50 && app.service.getState().offline !== false; i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(app.service.getState(), { status: 'signedIn', userId, email: 'erin2@example.test', offline: false });
    assert.deepEqual(app.ended, []);
  });

  test('validateSession offline keeps the user signed in (offline)', async () => {
    const g = makeGoTrue();
    const { service, ended } = boot(g);
    const userId = await signIn(g, service, 'olga@example.test');
    g.offline = true;
    assert.deepEqual(await service.validateSession(), { status: 'signedIn', userId, email: 'olga@example.test', offline: true });
    assert.deepEqual(ended, []);
    g.offline = false;
    assert.equal((await service.validateSession()).offline, false);
  });

  test('server-side gateway errors (503) are transient too', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = boot(g);
    const userId = await signIn(g, first.service, 'faye@example.test');
    first.kill();
    const realFetch = g.fetch;
    g.fetch = async (input, init) => (String(input).includes('/token') ? new Response('upstream down', { status: 503 }) : realFetch(input, init));
    const app = boot(g);
    assert.equal((await app.service.start()).offline, true);
    assert.equal(app.service.getState().userId, userId);
  });

  test('refresh token rejected (revoked on the server): signed out as expired, storage wiped, hooks run', async () => {
    const g = makeGoTrue();
    g.accessTtl = -10;
    const first = boot(g);
    const userId = await signIn(g, first.service, 'gil@example.test');
    first.kill();
    g.revokeAll('gil@example.test');

    const app = boot(g);
    await app.service.start();
    // The initial state is computed after supabase-js already dropped the session:
    assert.deepEqual(app.service.getState(), { status: 'signedOut', reason: 'expired' });
    assert.deepEqual(keysFor(AUTH_STORAGE_KEY), []);

    // A running app that was signed in sees the transition and runs the hooks for that user.
    const g2 = makeGoTrue();
    g2.accessTtl = 3600;
    resetSecureStore();
    const live = boot(g2);
    const uid = await signIn(g2, live.service, 'gil2@example.test');
    g2.revokeAll('gil2@example.test');
    assert.equal(google.signedIn, true);
    assert.deepEqual(await live.service.validateSession(), { status: 'signedOut', reason: 'revoked' });
    assert.deepEqual(live.ended, [uid]);
    assert.equal(google.signedIn, false, 'a revoked session also clears the Google choice');
    assert.deepEqual(keysFor(AUTH_STORAGE_KEY), []);
    assert.ok(userId);
  });

  test('sign out online: revoked on the server, cleared locally, Google state cleared, hooks run once', async () => {
    const g = makeGoTrue();
    const { service, ended } = boot(g);
    const userId = await signIn(g, service, 'hana@example.test');
    assert.equal(google.signedIn, true);
    const res = await service.signOut();
    assert.equal(google.signedIn, false, 'account picker shows next time');
    assert.deepEqual(res, { ok: true, value: { revokedOnServer: true } });
    assert.ok(g.calls.includes('POST /logout?scope=local'));
    assert.deepEqual(service.getState(), { status: 'signedOut', reason: 'signedOut' });
    assert.deepEqual(ended, [userId]);
    assert.deepEqual(keysFor(AUTH_STORAGE_KEY), []);
    assert.equal((await boot(g).service.start()).status, 'signedOut');
  });

  test('sign out offline: still cleared locally and hooks run; reports that the server was not reached', async () => {
    const g = makeGoTrue();
    const { service, ended } = boot(g);
    const userId = await signIn(g, service, 'ivan@example.test');
    g.offline = true;
    assert.deepEqual(await service.signOut(), { ok: true, value: { revokedOnServer: false } });
    assert.equal(google.signedIn, false, 'Google state cleared offline too');
    assert.deepEqual(ended, [userId]);
    assert.deepEqual([...secureStore.keys()].filter((k) => k.startsWith(AUTH_STORAGE_KEY)), []);
    g.offline = false;
    assert.equal((await boot(g).service.start()).status, 'signedOut');
  });

  test('sign out when secure storage cannot be cleared reports storageError (state is still signed out)', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    await signIn(g, service, 'jo@example.test');
    secureFaults.failDelete = (k) => k === `${AUTH_STORAGE_KEY}.m`;
    assert.deepEqual(await service.signOut(), { ok: false, error: 'storageError' });
    assert.equal(service.getState().status, 'signedOut');
    secureFaults.failDelete = null;
  });

  test('account switch: sign out A, sign in B; A\'s hooks finish before anyone hears about B', async () => {
    const g = makeGoTrue();
    const order = [];
    const slowHook = async (u) => {
      await new Promise((r) => setTimeout(r, 20));
      order.push(`ended:${u}`);
    };
    const { service } = boot(g, [slowHook]);
    service.subscribe((s) => order.push(s.status === 'signedIn' ? `in:${s.userId}` : `out:${s.reason}`));
    const a = await signIn(g, service, 'alice@example.test');
    await service.signOut();
    const b = await signIn(g, service, 'bob@example.test');
    assert.notEqual(a, b);
    assert.deepEqual(order, [`in:${a}`, `ended:${a}`, 'out:signedOut', `in:${b}`]);
    assert.deepEqual(service.getState(), { status: 'signedIn', userId: b, email: 'bob@example.test', offline: false });
    assertNoSecretsLeaked(g);
  });

  test('signing in while signed in is refused and changes nothing (no picker, no token)', async () => {
    const g = makeGoTrue();
    const { service, ended } = boot(g);
    const a = await signIn(g, service, 'alice@example.test');
    const prompts = google.calls.signIn;
    assert.deepEqual(await service.signInWithGoogle(), { ok: false, error: 'alreadySignedIn' });
    assert.equal(google.calls.signIn, prompts);
    assert.equal(service.getState().userId, a);
    assert.deepEqual(ended, []);
  });

  test('when a session is replaced outside our sign-out, hooks still run for the previous user', async () => {
    const g = makeGoTrue();
    const { service, client, ended } = boot(g);
    await service.start();
    const a = await signIn(g, service, 'alice@example.test');
    // e.g. a future browser-based flow handled directly by supabase-js
    await client.auth.signInWithIdToken({ provider: 'google', token: g.googleToken({ sub: 'g-bob', email: 'bob@example.test' }) });
    for (let i = 0; i < 20 && service.getState().userId === a; i++) await new Promise((r) => setTimeout(r, 10));
    assert.notEqual(service.getState().userId, a);
    assert.deepEqual(ended, [a]);
  });

  test('a failing hook does not block sign-out', async () => {
    const g = makeGoTrue();
    const { service } = boot(g, [() => { throw new Error('hook failed'); }]);
    await signIn(g, service, 'kim@example.test');
    assert.equal((await service.signOut()).ok, true);
    assert.equal(service.getState().status, 'signedOut');
  });

  test('corrupted stored session: treated as signed out, never as signed in', async () => {
    const g = makeGoTrue();
    const { service } = boot(g);
    await signIn(g, service, 'lee@example.test');
    const slot = JSON.parse(secureStore.get(`${AUTH_STORAGE_KEY}.m`)).slot;
    secureStore.set(`${AUTH_STORAGE_KEY}.${slot}.0`, 'garbage');
    assert.deepEqual(await boot(g).service.start(), { status: 'signedOut', reason: 'none' });
    assert.deepEqual(keysFor(AUTH_STORAGE_KEY), []);
  });

  test('error classification', () => {
    assert.deepEqual(classifyAuthError(null), { kind: 'unknown' });
    assert.deepEqual(classifyAuthError(new Error('x')), { kind: 'unknown' });
    assert.deepEqual(classifyIdTokenError(new Error('x')), { kind: 'unknown' });
  });

  test('the app instance exists and is wired to the configured client', () => {
    assert.ok(authService);
    assert.equal(authService.getState().status, 'loading');
  });
});

// ==================================================================
describe('Google sign-in service (Credential Manager)', () => {
  const mk = (id = 'web-client.apps.googleusercontent.com') => createGoogleAuth(CredentialStub, { webClientId: id });

  test('outcomes', async () => {
    const auth = mk();
    google.next.push({ mint: (h) => `tok-${h.slice(0, 4)}` });
    const r = await auth.requestIdToken();
    assert.equal(r.type, 'token');
    assert.match(r.nonce, /^[0-9a-f]{64}$/);
    assert.deepEqual(await auth.requestIdToken(), { type: 'cancelled' }, 'empty queue = user cancelled');
    assert.equal(mk('').isConfigured, false);
    assert.deepEqual(await mk('').requestIdToken(), { type: 'error', kind: 'notConfigured' });
  });

  test('native codes map to results; messages are never used', () => {
    const cases = {
      CANCELLED: { type: 'cancelled' }, IN_PROGRESS: { type: 'cancelled' }, INTERRUPTED: { type: 'cancelled' }, NO_ACTIVITY: { type: 'cancelled' },
      NO_CREDENTIAL: { type: 'error', kind: 'noAccount' }, UNSUPPORTED: { type: 'error', kind: 'unsupported' },
      FAILED: { type: 'error', kind: 'failed' }, INVALID_RESPONSE: { type: 'error', kind: 'invalidResponse' },
      NOT_CONFIGURED: { type: 'error', kind: 'notConfigured' },
    };
    for (const [code, expected] of Object.entries(cases)) {
      assert.deepEqual(classifyCredentialError({ code, message: 'account alice@example.test' }), expected, code);
    }
    assert.deepEqual(classifyCredentialError(new Error('no code')), { type: 'error', kind: 'unknown' });
    assert.deepEqual(classifyCredentialError({ code: 10 }), { type: 'error', kind: 'unknown' });
  });

  test('signOut clears the credential state and never throws', async () => {
    const auth = mk();
    await auth.signOut();
    assert.equal(google.calls.signOut, 1);
    const failing = createGoogleAuth({ isGoogleCredentialAvailable: true, signIn: async () => ({}), signOut: async () => { throw new Error('x'); } }, { webClientId: 'w' });
    await failing.signOut();
  });
});

test('push cleanup uses the departing JWT after native unbind and before session revocation', async () => {
  const gotrue = makeGoTrue();
  const state = { bound: null, events: [] };
  const app = boot(gotrue, [], {
    bindAccount: (id) => { state.bound = id; if (id === null) state.events.push('unbound'); },
    removeDevicePushToken: async (id, token) => {
      assert.equal(state.bound, null);
      assert.ok(gotrue.access.has(token));
      assert.equal(id, leaving);
      assert.ok(!gotrue.calls.some((call) => call.includes('/logout')));
      state.events.push('push cleanup');
    },
  });
  const leaving = await signIn(gotrue, app.service, 'local-push-signout@example.test');
  await app.service.signOut();
  assert.deepEqual(state.events.slice(0, 2), ['unbound', 'push cleanup']);
  assert.ok(gotrue.calls.some((call) => call.includes('/logout')));
  assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
});

test('offline sign-out aborts a hung push cleanup and clears credentials', async () => {
  const gotrue = makeGoTrue();
  let aborted = false;
  const app = boot(gotrue, [], {
    pushCleanupTimeoutMs: 15,
    removeDevicePushToken: (_, __, signal) => {
      signal.addEventListener('abort', () => { aborted = true; }, { once: true });
      return new Promise(() => {});
    },
  });
  await signIn(gotrue, app.service, 'local-push-offline@example.test');
  gotrue.offline = true;
  const result = await app.service.signOut();
  assert.ok(aborted);
  assert.equal(result.ok, true);
  assert.equal(app.service.getState().status, 'signedOut');
  assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
});

test('an interrupted sign-out can clean up the stored device token before restoring a session', async () => {
  const gotrue = makeGoTrue();
  const first = boot(gotrue);
  const leaving = await signIn(gotrue, first.service, 'local-push-restart@example.test');
  await secureSessionStorage.setItem(`${AUTH_STORAGE_KEY}-signout-pending`, '1');
  first.kill();
  const cleaned = [];
  const restarted = boot(gotrue, [], {
    bindAccount: (id) => { assert.equal(id, null); },
    removeDevicePushToken: async (id, jwt) => {
      if (gotrue.access.has(jwt)) cleaned.push(id);
    },
  });
  assert.equal((await restarted.service.start()).status, 'signedOut');
  assert.deepEqual(cleaned, [leaving]);
  assert.equal(await secureSessionStorage.getItem(AUTH_STORAGE_KEY), null);
});
