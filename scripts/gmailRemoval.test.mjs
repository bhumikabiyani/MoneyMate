// Regression tests for Step 3 (removal of the direct Gmail API / OAuth integration).
// - Notification-based capture (incl. Gmail notification previews) still works.
// - Items already queued by the old Gmail API sync keep working.
// - Nothing calls Google APIs or references the removed packages.
// - The legacy OAuth token is revoked and only the legacy keys are deleted.
//
// Run: npm run test:gmail
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { store } from './test-support/stubs/asyncStorage.mjs';
import { native } from './test-support/stubs/expenseInbox.mjs';

const { InboxService, __resetInboxForTests } = await import('../src/services/inbox.ts');
const { purgeLegacyGmailData, LEGACY_GMAIL_KEYS, GOOGLE_REVOKE_URL, MAX_ATTEMPTS } = await import('../src/services/legacyGmailCleanup.ts');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEGACY_QUEUE_KEY = 'expense.inbox.v1';
const now = Date.now();
const notif = (packageName, title, text, offsetMs = 0, key = `${packageName}:${offsetMs}`) => ({ key, packageName, title, text, postTime: now - offsetMs });

describe('InboxService after Gmail API removal', () => {
  let fetchCalls;
  beforeEach(async () => {
    store.clear();
    native.reset();
    __resetInboxForTests();
    await InboxService.setActiveUser('me'); // also points native capture at this account
    await InboxService.renewCaptureLease('me');
    fetchCalls = [];
    globalThis.fetch = async (url) => { fetchCalls.push(String(url)); throw new Error('network must not be used'); };
  });

  test('captures UPI, SMS and Gmail notification previews; no network access', async () => {
    native.queue = [
      notif('com.google.android.apps.nbu.paisa.user', 'Paid ₹250', 'You paid ₹250 to ZEPTO', 0),
      notif('com.google.android.apps.messaging', 'VK-HDFCBK', 'Rs 1,299.00 debited from a/c XX12 to AMAZON on 10-10-26', 60_000),
      notif('com.google.android.gm', 'Credit Card Transaction Alert', 'Your HSBC Credit Card xx2222 was used for a transaction of INR 839.00 at RJ 19 FOODS LLP on 18/10/26.', 120_000),
      notif('com.google.android.apps.messaging', 'VK-HDFCBK', 'Your payment of Rs 500 to SWIGGY has failed', 180_000),
    ];
    const added = await InboxService.syncNow();
    assert.equal(added, 3, 'failed payment is ignored');
    const pending = await InboxService.getPending();
    assert.deepEqual(pending.map((p) => p.source).sort(), ['GPay', 'Gmail', 'SMS']);
    assert.deepEqual(fetchCalls, [], 'no Gmail API (or any) network calls');
  });

  test('same payment from a UPI app and a bank SMS is queued once', async () => {
    native.queue = [
      notif('com.phonepe.app', 'Payment successful', 'Paid ₹450 to RAMESH KUMAR', 0, 'a'),
      notif('com.google.android.apps.messaging', 'AD-ICICIB', 'Acct XX498 debited for Rs 450.00; RAMESH KUMAR credited.', 30_000, 'b'),
    ];
    assert.equal(await InboxService.syncNow(), 1);
  });

  test('items queued earlier by the removed Gmail API sync are kept and still usable', async () => {
    const legacy = {
      id: 'legacy1', amount: 774, payee: 'UPI/FLIPKART PAYMENTS', whenMs: now - 3_600_000, source: 'Gmail',
      packageName: 'gmail', rawTitle: 'AU Bank Credit Card Transaction Alert', rawText: 'INR 774.00 were spent ...', status: 'pending',
    };
    store.set(LEGACY_QUEUE_KEY, JSON.stringify([legacy])); // queue from before per-user queues
    assert.equal(await InboxService.importLegacyInbox({ userConfirmed: true }), 1); // the user confirms the import in the Inbox
    native.queue = [notif('com.google.android.apps.nbu.paisa.user', 'Paid ₹10', 'You paid ₹10 to TEA STALL', 0)];
    await InboxService.syncNow();
    const pending = await InboxService.getPending();
    assert.equal(pending.length, 2);
    assert.ok(pending.some((p) => p.id === 'legacy1' && p.source === 'Gmail'));
    await InboxService.markAdded('legacy1');
    assert.ok(!(await InboxService.getPending()).some((p) => p.id === 'legacy1'));
    assert.equal(await InboxService.getPendingCount(), 1);
  });

  test('re-syncing the same events does not duplicate them', async () => {
    const e = notif('com.google.android.gm', 'Alert', 'INR 99.00 were spent on your card at NETFLIX on 10-10-2026', 0, 'same');
    native.queue = [e];
    await InboxService.syncNow();
    native.queue = [e];
    assert.equal(await InboxService.syncNow(), 0);
  });
});

describe('legacy Gmail credential cleanup', () => {
  const makeDeps = (initial = {}, fetchImpl) => {
    const data = new Map(Object.entries(initial));
    const calls = { fetch: [], deleted: [] };
    return {
      data,
      calls,
      deps: {
        getItem: async (k) => (data.has(k) ? data.get(k) : null),
        setItem: async (k, v) => { data.set(k, v); },
        deleteItem: async (k) => { calls.deleted.push(k); data.delete(k); },
        fetch: async (url, init) => { calls.fetch.push({ url, init }); return fetchImpl(url, init); },
      },
    };
  };
  const TOKENS = JSON.stringify({ accessToken: 'ya29.ACCESS', refreshToken: '1//REFRESH', expiresAtMs: 1 });
  const UNRELATED = { moneymate_user_profile: '{"id":"me"}', moneymate_device_id: 'dev' };

  test('nothing stored: no network call, nothing deleted', async () => {
    const { deps, calls } = makeDeps(UNRELATED, () => assert.fail('must not fetch'));
    assert.equal(await purgeLegacyGmailData(deps), 'nothing-to-clean');
    assert.deepEqual(calls.deleted, []);
  });

  test('revokes the refresh token at Google, then deletes only the legacy keys', async () => {
    const { deps, calls, data } = makeDeps({ ...UNRELATED, [LEGACY_GMAIL_KEYS.tokens]: TOKENS, [LEGACY_GMAIL_KEYS.seenMessageIds]: '["m1"]' }, async () => ({ ok: true, status: 200 }));
    assert.equal(await purgeLegacyGmailData(deps), 'revoked-and-deleted');
    assert.equal(calls.fetch.length, 1);
    assert.equal(calls.fetch[0].url, GOOGLE_REVOKE_URL);
    assert.equal(calls.fetch[0].init.method, 'POST');
    assert.equal(calls.fetch[0].init.body, `token=${encodeURIComponent('1//REFRESH')}`, 'refresh token preferred');
    assert.ok(!data.has(LEGACY_GMAIL_KEYS.tokens) && !data.has(LEGACY_GMAIL_KEYS.seenMessageIds));
    assert.equal(data.get('moneymate_user_profile'), '{"id":"me"}', 'unrelated data untouched');
    assert.equal(data.get('moneymate_device_id'), 'dev');
    assert.ok(calls.deleted.every((k) => Object.values(LEGACY_GMAIL_KEYS).includes(k)), 'only legacy keys deleted');
  });

  test('token already invalid at Google (400): deleted locally', async () => {
    const { deps, data } = makeDeps({ [LEGACY_GMAIL_KEYS.tokens]: TOKENS }, async () => ({ ok: false, status: 400 }));
    assert.equal(await purgeLegacyGmailData(deps), 'deleted-already-invalid');
    assert.ok(!data.has(LEGACY_GMAIL_KEYS.tokens));
  });

  test('offline / server error: token kept and retried; deleted after the attempt limit', async () => {
    for (const failure of [async () => { throw new Error('offline'); }, async () => ({ ok: false, status: 503 })]) {
      const { deps, data } = makeDeps({ [LEGACY_GMAIL_KEYS.tokens]: TOKENS }, failure);
      for (let i = 1; i < MAX_ATTEMPTS; i++) {
        assert.equal(await purgeLegacyGmailData(deps), 'retry-later');
        assert.ok(data.has(LEGACY_GMAIL_KEYS.tokens), 'kept so it can still be revoked');
      }
      assert.equal(await purgeLegacyGmailData(deps), 'deleted-after-max-attempts');
      assert.ok(!data.has(LEGACY_GMAIL_KEYS.tokens));
      assert.ok(!data.has(LEGACY_GMAIL_KEYS.cleanupAttempts));
    }
  });

  test('unreadable or token-less record: deleted without a network call', async () => {
    for (const raw of ['not json', '{}', JSON.stringify({ accessToken: '' })]) {
      const { deps, data, calls } = makeDeps({ [LEGACY_GMAIL_KEYS.tokens]: raw }, () => assert.fail('must not fetch'));
      assert.equal(await purgeLegacyGmailData(deps), 'deleted-unreadable');
      assert.ok(!data.has(LEGACY_GMAIL_KEYS.tokens));
      assert.equal(calls.fetch.length, 0);
    }
  });

  test('only the seen-id list left: removed, no network call', async () => {
    const { deps, data } = makeDeps({ [LEGACY_GMAIL_KEYS.seenMessageIds]: '["m1"]' }, () => assert.fail('must not fetch'));
    assert.equal(await purgeLegacyGmailData(deps), 'nothing-to-clean');
    assert.ok(!data.has(LEGACY_GMAIL_KEYS.seenMessageIds));
  });

  test('never rejects and never blocks: hanging fetch times out, throwing storage is tolerated', async () => {
    // fetch that never settles and ignores the abort signal
    const { deps, data } = makeDeps({ [LEGACY_GMAIL_KEYS.tokens]: TOKENS }, () => new Promise(() => {}));
    const t0 = Date.now();
    assert.equal(await purgeLegacyGmailData({ ...deps, revokeTimeoutMs: 30 }), 'retry-later');
    assert.ok(Date.now() - t0 < 2000);
    assert.ok(data.has(LEGACY_GMAIL_KEYS.tokens), 'kept for a later retry');

    const boom = async () => { throw new Error('keystore unavailable'); };
    const broken = { getItem: boom, setItem: boom, deleteItem: boom, fetch: boom, revokeTimeoutMs: 30 };
    await assert.doesNotReject(purgeLegacyGmailData(broken));
    const brokenWithToken = { ...broken, getItem: async (k) => (k === LEGACY_GMAIL_KEYS.tokens ? TOKENS : null) };
    await assert.doesNotReject(purgeLegacyGmailData(brokenWithToken));
    const syncThrow = { ...broken, getItem: () => { throw new Error('sync'); } };
    await assert.doesNotReject(purgeLegacyGmailData(syncThrow));
  });

  test('the token is never logged', async () => {
    const logged = [];
    const orig = { log: console.log, warn: console.warn, error: console.error };
    console.log = console.warn = console.error = (...a) => logged.push(a.map(String).join(' '));
    try {
      const { deps } = makeDeps({ [LEGACY_GMAIL_KEYS.tokens]: TOKENS }, async () => { throw new Error('offline'); });
      await purgeLegacyGmailData(deps);
    } finally {
      Object.assign(console, orig);
    }
    assert.ok(!logged.some((l) => l.includes('REFRESH') || l.includes('ACCESS')));
  });
});

describe('no remaining references to the removed integration', () => {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['node_modules', '.git', 'android', 'ios', '.expo', 'build'].includes(e.name)) walk(p, out); }
      else if (/\.(ts|tsx|js|json|kt|xml)$/.test(e.name) && e.name !== 'package-lock.json') out.push(p);
    }
    return out;
  };
  const appFiles = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'modules')), path.join(ROOT, 'App.tsx'), path.join(ROOT, 'index.ts'), path.join(ROOT, 'app.json'), path.join(ROOT, 'package.json')];

  test('no imports of removed packages or the Gmail service; no Gmail API endpoints', () => {
    const banned = [/expo-auth-session/, /expo-web-browser/, /services\/gmail['"]/, /GmailService/, /gmail\.googleapis\.com/, /auth\/gmail\.readonly/, /EXPO_PUBLIC_GMAIL/];
    const hits = [];
    for (const f of appFiles) {
      const s = fs.readFileSync(f, 'utf8');
      for (const re of banned) if (re.test(s)) hits.push(`${path.relative(ROOT, f)}: ${re}`);
    }
    assert.deepEqual(hits, []);
    assert.equal(fs.existsSync(path.join(ROOT, 'src/services/gmail.ts')), false);
  });

  test('package.json, app.json and .env.example are clean', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    for (const d of ['expo-auth-session', 'expo-web-browser']) assert.ok(!(d in (pkg.dependencies || {})) && !(d in (pkg.devDependencies || {})), d);
    const plugins = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
    assert.ok(!plugins.includes('expo-web-browser'));
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8'), /GMAIL/i);
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
    assert.ok(!lock.packages['node_modules/expo-auth-session'] && !lock.packages['node_modules/expo-web-browser'], 'lockfile in sync');
  });

  test('Android widgets are kept', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.ok(pkg.dependencies['react-native-android-widget']);
    assert.ok(fs.existsSync(path.join(ROOT, 'src/widgets/GroupBalanceWidget.tsx')));
    assert.match(fs.readFileSync(path.join(ROOT, 'index.ts'), 'utf8'), /registerWidgetTaskHandler/);
  });
});
