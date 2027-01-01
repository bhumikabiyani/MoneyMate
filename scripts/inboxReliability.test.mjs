// Regression tests for Step 4 (expense inbox reliability), JavaScript side.
// The native queue is simulated by test-support/stubs/expenseInbox.mjs, which
// mirrors InboxEventLog's two-phase semantics; the native code itself is tested
// on the JVM by scripts/native-inbox-tests.sh. All notification texts are synthetic.
//
// Run: npm run test:inbox
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { store, faults } from './test-support/stubs/asyncStorage.mjs';
import { native } from './test-support/stubs/expenseInbox.mjs';

const inbox = await import('../src/services/inbox.ts');
const { InboxService, mergeEvents, compactStore, INBOX_LIMITS, __resetInboxForTests } = inbox;
const { captureNotice } = await import('../src/services/captureNotice.ts');
const { inboxConsent } = await import('../src/services/inboxConsent.ts');
const { createExpenseFromInbox } = await import('../src/services/inboxExpense.ts');
const { createInboxSubmissions } = await import('../src/services/inboxSubmissions.ts');
const { FinancialMutationError } = await import('../src/services/financialMutations.ts');
const { createChunkedSecureStorage } = await import('../src/services/secureSessionStorage.ts');
const { parseEventToExpense, MAX_RAW_TEXT_LEN } = await import('../src/services/inboxParse.ts');

const GPAY = 'com.google.android.apps.nbu.paisa.user';
const PHONEPE = 'com.phonepe.app';
const SMS = 'com.google.android.apps.messaging';
const GMAIL = 'com.google.android.gm';
const T0 = 1_780_000_000_000;
let n = 0;
const evt = (pkg, text, { t = T0, key, title = 'Payment' } = {}) => ({ key: key ?? `${pkg}|${++n}`, packageName: pkg, title, text, postTime: t });
const keyFor = (u) => `expense.inbox.v3.${u}`;
const CONSENT = { userConfirmed: true };
const stored = (u) => JSON.parse(store.get(keyFor(u)) ?? '{"items":[],"seen":[]}');
const deferred = () => { let resolve; const promise = new Promise((r) => (resolve = r)); return { promise, resolve }; };

beforeEach(async () => {
  store.clear();
  faults.failSetItem = null;
  faults.delayGetMs = 0;
  native.reset();
  __resetInboxForTests();
  await InboxService.setActiveUser('alice');
  await InboxService.renewCaptureLease('alice'); // session confirmed: capture authorised
});

// ==================================================================
describe('capture notice', () => {
  const notice = async (accountId = 'alice') => captureNotice({
    supported: inboxConsent.supported(), androidAccess: await inboxConsent.hasAndroidAccess(), status: await inboxConsent.status(), accountId,
  });

  test('says capture is off until this account allows it, and again once it is stopped', async () => {
    assert.match((await notice()).title, /off for this account/);
    assert.equal(await InboxService.setAccountConsent('alice', true), true);
    assert.equal(await notice(), null);
    assert.equal(await InboxService.setAccountConsent('alice', false), true);
    assert.equal((await notice()).off, true);
  });

  test('says capture is off when Android access is removed, even with consent', async () => {
    await InboxService.setAccountConsent('alice', true);
    native.enabled = false;
    assert.deepEqual([(await notice()).off, (await notice()).title], [true, 'Capture is off']);
  });

  test('says paused, not off, when the sign-in could not be confirmed for too long', async () => {
    await InboxService.setAccountConsent('alice', true);
    native.leaseUntil = 0;
    assert.deepEqual([(await notice()).off, (await notice()).title], [false, 'Capture is paused']);
  });

  test('says nothing about another account, an unknown state or a phone that cannot capture', async () => {
    assert.equal(await notice('bob'), null);
    assert.equal(captureNotice({ supported: true, androidAccess: true, status: null, accountId: 'alice' }), null);
    native.unsupported = true;
    assert.equal(await notice(), null);
  });
});

// ==================================================================
describe('parsing', () => {
  test('successful payments from UPI, SMS and Gmail previews are imported', async () => {
    native.queue = [
      evt(GPAY, 'You paid ₹250 to ZEPTO'),
      evt(SMS, 'Rs 1,299.00 debited from a/c XX12 to AMAZON on 10-10-26', { t: T0 + 60_000 }),
      evt(GMAIL, 'Your card xx2222 was used for INR 839.00 at TEST FOODS on 18/10/26', { t: T0 + 120_000 }),
    ];
    assert.equal(await InboxService.syncNow(), 3);
    const pending = await InboxService.getPending();
    assert.deepEqual(pending.map((p) => [p.source, p.amount]).sort(), [['GPay', 250], ['Gmail', 839], ['SMS', 1299]]);
  });

  test('failed, declined and reversed transactions are never imported', async () => {
    native.queue = [
      'Payment of ₹500 to SWIGGY failed',
      'Your transaction of Rs 200 was declined',
      'Rs 99 debited and reversed',
      'Reversal of INR 50 for your payment',
      'Payment of ₹10 to SHOP cancelled',
      'Transaction of Rs 75 to SHOP unsuccessful',
    ].map((t) => evt(SMS, t));
    assert.equal(await InboxService.syncNow(), 0);
    assert.equal((await InboxService.getPending()).length, 0);
  });

  test('raw notification text is capped before it is stored', () => {
    const long = 'Rs 10 debited to SHOP. ' + 'x'.repeat(5000);
    const p = parseEventToExpense(evt(SMS, long));
    assert.ok(p.rawText.length <= MAX_RAW_TEXT_LEN + 1);
    assert.equal(p.amount, 10);
  });
});

// ==================================================================
describe('duplicates vs legitimate repeats', () => {
  test('the same event delivered twice (app killed before ack) is imported once', async () => {
    native.queue = [evt(GPAY, 'You paid ₹20 to TEA STALL')];
    faults.failSetItem = () => true; // crash-like: storage write fails, so no ack
    assert.equal(await InboxService.syncNow(), 0);
    assert.ok(native.inflight, 'batch kept natively');
    faults.failSetItem = null;
    assert.equal(await InboxService.syncNow(), 1, 'redelivered and imported');
    assert.equal(native.inflight, null, 'acked after the write');
    native.queue = [...native.queue]; // nothing new
    assert.equal(await InboxService.syncNow(), 0);
    assert.equal((await InboxService.getPending()).length, 1);
  });

  test('a batch is acknowledged only after it has been stored', async () => {
    native.queue = [evt(GPAY, 'You paid ₹30 to TEA STALL')];
    faults.failSetItem = () => true;
    await InboxService.syncNow();
    assert.equal(native.calls.ack, 0);
    assert.equal(InboxService.lastSyncFailed(), true);
  });

  test('two genuine identical payments in the same minute are both kept', async () => {
    native.queue = [
      evt(GPAY, 'You paid ₹20 to TEA STALL', { t: T0, key: 'k1' }),
      evt(GPAY, 'You paid ₹20 to TEA STALL', { t: T0 + 5_000, key: 'k1' }), // same notification key, new posting
    ];
    assert.equal(await InboxService.syncNow(), 2);
  });

  test('identical payments an hour apart from different apps are not merged', async () => {
    native.queue = [
      evt(GPAY, 'You paid ₹99 to NETFLIX', { t: T0 }),
      evt(SMS, 'Rs 99 debited; paid to NETFLIX', { t: T0 + 40 * 60_000 }),
    ];
    assert.equal(await InboxService.syncNow(), 2);
  });

  test('UPI app + bank SMS for one payment = one item; two such payments = two items', async () => {
    native.queue = [
      evt(PHONEPE, 'Paid ₹450 to RAMESH KUMAR', { t: T0 }),
      evt(SMS, 'Acct XX498 debited for Rs 450.00; RAMESH KUMAR credited.', { t: T0 + 30_000 }),
    ];
    assert.equal(await InboxService.syncNow(), 1);
    native.queue = [
      evt(PHONEPE, 'Paid ₹450 to RAMESH KUMAR', { t: T0 + 120_000 }),
      evt(SMS, 'Acct XX498 debited for Rs 450.00; RAMESH KUMAR credited.', { t: T0 + 150_000 }),
    ];
    assert.equal(await InboxService.syncNow(), 1);
    assert.equal((await InboxService.getPending()).length, 2);
  });

  test('one UPI notification + two bank SMS for two genuine payments = two items (one-to-one pairing)', async () => {
    native.queue = [
      evt(GPAY, 'You paid ₹60 to CANTEEN', { t: T0 }),
      evt(SMS, 'Rs 60 debited; paid to CANTEEN', { t: T0 + 20_000 }), // twin of the GPay one
      evt(SMS, 'Rs 60 debited; paid to CANTEEN', { t: T0 + 90_000 }), // a second payment (UPI notification missed)
    ];
    assert.equal(await InboxService.syncNow(), 2);
  });

  test('identical payments through two different UPI apps are not merged', async () => {
    native.queue = [
      evt(GPAY, 'You paid ₹60 to CANTEEN', { t: T0 }),
      evt(PHONEPE, 'Paid ₹60 to CANTEEN', { t: T0 + 60_000 }),
    ];
    assert.equal(await InboxService.syncNow(), 2);
  });

  test('a bank SMS and a bank alert email for the same amount are two bank reports, not twins', async () => {
    native.queue = [
      evt(SMS, 'Rs 300 debited; paid to STORE', { t: T0 }),
      evt(GMAIL, 'INR 300.00 spent on your card at STORE', { t: T0 + 60_000 }),
    ];
    // Payee strings differ here anyway; the channel rule keeps them apart even when they match
    assert.equal(await InboxService.syncNow(), 2);
  });

  test('a twin report arriving after the item was added is not suggested again', async () => {
    native.queue = [evt(GPAY, 'You paid ₹70 to BAKERY', { t: T0 })];
    await InboxService.syncNow();
    const [item] = await InboxService.getPending();
    assert.equal(await InboxService.claimForAdd(item.id), 'claimed');
    assert.equal(await InboxService.completeAdd(item.id), true);
    native.queue = [evt(SMS, 'Rs 70 debited; paid to BAKERY', { t: T0 + 60_000 })];
    assert.equal(await InboxService.syncNow(), 0);
  });

  test('previously processed items are not re-imported after being trimmed from the queue', async () => {
    const old = evt(GPAY, 'You paid ₹5 to OLD SHOP', { t: T0 - 1_000_000 });
    native.queue = [old];
    await InboxService.syncNow();
    const [item] = await InboxService.getPending();
    await InboxService.markIgnored(item.id);
    // Push it out of the processed window with newer handled items
    native.queue = Array.from({ length: INBOX_LIMITS.maxProcessed + 20 }, (_, i) => evt(GPAY, `You paid ₹${100 + i} to SHOP ${i}`, { t: T0 + i * 1000 }));
    await InboxService.syncNow();
    await InboxService.ignoreAll();
    assert.ok(!stored('alice').items.some((i) => i.id === item.id), 'old item trimmed');
    native.queue = [old]; // re-delivered
    assert.equal(await InboxService.syncNow(), 0, 'still remembered as handled');
  });
});

// ==================================================================
describe('queue limits and preservation', () => {
  test('pending items are kept before processed ones when trimming', () => {
    const mk = (i, status) => ({ id: `i${i}`, amount: 1, payee: 'x', source: 'GPay', whenMs: i, status });
    const items = [...Array.from({ length: 150 }, (_, i) => mk(i, 'pending')), ...Array.from({ length: 200 }, (_, i) => mk(1000 + i, 'added'))];
    const out = compactStore({ version: 2, items, seen: [] });
    assert.equal(out.items.filter((i) => i.status === 'pending').length, 150, 'no pending item lost');
    assert.equal(out.items.filter((i) => i.status === 'added').length, INBOX_LIMITS.maxProcessed);
    assert.ok(out.seen.length <= INBOX_LIMITS.maxSeenIds);
  });

  test('legacy device-wide queue: never assigned automatically; counts only until imported', async () => {
    const legacyItems = [
      { id: 'L1', amount: 774, payee: 'UPI/FLIPKART PAYMENTS', source: 'Gmail', whenMs: T0, rawText: 'INR 774.00 were spent ...', status: 'pending' },
      { id: 'L2', amount: 10, payee: 'TEA', source: 'GPay', whenMs: T0 - 1, status: 'added' },
    ];
    store.set('expense.inbox.v1', JSON.stringify(legacyItems));
    assert.deepEqual(await InboxService.getPending(), [], 'not shown to anyone automatically');
    assert.equal(store.has('expense.inbox.v1'), true, 'preserved');
    assert.deepEqual(await InboxService.getLegacyInboxSummary(), { pending: 1, total: 2 });
    native.queue = [evt(GPAY, 'You paid ₹5 to X')];
    await InboxService.syncNow();
    assert.equal(store.has('expense.inbox.v1'), true, 'a sync does not touch it either');

    await InboxService.setActiveUser('bob');
    await assert.rejects(InboxService.importLegacyInbox(), /confirmation/, 'never without consent');
    await assert.rejects(InboxService.importLegacyInbox({ userConfirmed: 'yes' }), /confirmation/);
    assert.equal(store.has('expense.inbox.v1'), true);
    assert.equal(await InboxService.importLegacyInbox(CONSENT), 2, 'bob confirms they are his');
    assert.equal(store.has('expense.inbox.v1'), false, 'moved, not copied');
    assert.deepEqual((await InboxService.getPending()).map((p) => [p.id, p.source]), [['L1', 'Gmail']]);
    await InboxService.setActiveUser('alice');
    assert.ok(!(await InboxService.getPending()).some((p) => p.id === 'L1'), "alice never sees bob's import");
    assert.deepEqual(await InboxService.getLegacyInboxSummary(), { pending: 0, total: 0 });
  });

  test('legacy import: the legacy copy is kept if writing the profile fails', async () => {
    store.set('expense.inbox.v1', JSON.stringify([{ id: 'L1', amount: 1, payee: 'p', source: 'SMS', whenMs: T0, status: 'pending' }]));
    faults.failSetItem = () => true;
    await assert.rejects(InboxService.importLegacyInbox(CONSENT));
    faults.failSetItem = null;
    assert.equal(store.has('expense.inbox.v1'), true);
    assert.equal(await InboxService.importLegacyInbox(CONSENT), 1);
  });

  test('legacy import: a user switch mid-import imports nothing and keeps the legacy copy', async () => {
    store.set('expense.inbox.v1', JSON.stringify([{ id: 'L1', amount: 1, payee: 'p', source: 'SMS', whenMs: T0, status: 'pending' }]));
    faults.delayGetMs = 15;
    const importing = InboxService.importLegacyInbox(CONSENT);
    await new Promise((r) => setTimeout(r, 5));
    InboxService.setActiveUser('bob');
    assert.equal(await importing, 0);
    faults.delayGetMs = 0;
    assert.equal(store.has('expense.inbox.v1'), true);
    assert.equal(stored('alice').items.length, 0);
    assert.equal(stored('bob').items.length, 0);
  });

  test('legacy import skips items the profile already has, and unreadable legacy data is left alone', async () => {
    store.set('expense.inbox.v1', 'not json');
    assert.equal(await InboxService.importLegacyInbox(CONSENT), 0);
    assert.equal(store.get('expense.inbox.v1'), 'not json');
  });

  test('processed items drop raw text; existing processed items are left as they were', async () => {
    store.set('expense.inbox.v1', JSON.stringify([
      { id: 'OLD', amount: 1, payee: 'p', source: 'SMS', whenMs: T0 - 5, rawText: 'kept as is', status: 'ignored' },
    ]));
    await InboxService.importLegacyInbox(CONSENT);
    native.queue = [evt(SMS, 'Rs 42 debited to CAFE')];
    await InboxService.syncNow();
    const item = (await InboxService.getPending())[0];
    assert.ok(item.rawText);
    await InboxService.markIgnored(item.id);
    const items = stored('alice').items;
    assert.equal(items.find((i) => i.id === item.id).rawText, undefined, 'newly processed: minimized');
    assert.equal(items.find((i) => i.id === 'OLD').rawText, 'kept as is', 'existing data not deleted');
  });
});

// ==================================================================
describe('concurrency', () => {
  test('concurrent syncNow calls share one run', async () => {
    native.queue = [evt(GPAY, 'You paid ₹1 to A')];
    native.beginDelayMs = 20;
    const [a, b, c] = await Promise.all([InboxService.syncNow(), InboxService.syncNow(), InboxService.syncNow()]);
    assert.equal(a + b + c, 1 * 3, 'all callers see the same result');
    assert.equal(native.calls.begin, 2, 'one run: one batch + one empty check');
  });

  test('a background sync cannot overwrite an ignore/claim made while it was running', async () => {
    native.queue = [evt(GPAY, 'You paid ₹11 to ONE')];
    await InboxService.syncNow();
    const [item] = await InboxService.getPending();

    native.queue = [evt(GPAY, 'You paid ₹12 to TWO', { t: T0 + 1000 })];
    faults.delayGetMs = 15; // sync reads the queue slowly
    const sync = InboxService.syncNow();
    const ignore = InboxService.markIgnored(item.id); // issued while the sync is in progress
    await Promise.all([sync, ignore]);
    faults.delayGetMs = 0;
    const items = stored('alice').items;
    assert.equal(items.find((i) => i.id === item.id).status, 'ignored', 'ignore survived the sync');
    assert.equal(items.length, 2, 'and the sync still imported the new item');
  });

  test('a failed task does not block the queue for later operations', async () => {
    native.queue = [evt(GPAY, 'You paid ₹13 to X')];
    faults.failSetItem = () => true;
    await InboxService.syncNow();
    faults.failSetItem = null;
    assert.equal(await InboxService.syncNow(), 1);
  });

  test('native failure is reported, never thrown, and keeps existing items', async () => {
    native.queue = [evt(GPAY, 'You paid ₹14 to Y')];
    await InboxService.syncNow();
    native.failBegin = true;
    assert.equal(await InboxService.syncNow(), 0);
    assert.equal(InboxService.lastSyncFailed(), true);
    assert.equal((await InboxService.getPending()).length, 1);
    native.failBegin = false;
    await InboxService.syncNow();
    assert.equal(InboxService.lastSyncFailed(), false);
  });

  test('a binary without per-account queues drains nothing (its device-wide queue has no owner)', async () => {
    native.legacyQueue = [evt(GPAY, 'You paid ₹15 to Z')];
    native.unsupported = true;
    assert.equal(await InboxService.syncNow(), 0);
    assert.equal(InboxService.lastSyncFailed(), true, 'reported as unavailable');
    assert.equal(native.legacyQueue.length, 1, 'left untouched');
    assert.equal(stored('alice').items.length, 0);
  });
});

// ==================================================================
describe('user switching', () => {
  test('a sync started for one user is abandoned if the user changes; the events stay with that user', async () => {
    native.queue = [evt(GPAY, 'You paid ₹16 to SHOP')]; // captured while alice is signed in
    native.beginDelayMs = 20;
    const running = InboxService.syncNow(); // alice
    await new Promise((r) => setTimeout(r, 5));
    await InboxService.setActiveUser(null); // alice signs out while draining
    await InboxService.setActiveUser('bob');
    await InboxService.renewCaptureLease('bob');
    assert.equal(await running, 0);
    assert.equal(stored('alice').items.length, 0, 'nothing written for alice by the stale run');
    assert.equal(stored('bob').items.length, 0, 'nothing written for bob by the stale run');
    assert.equal(native.pendingOf('alice'), 1, "alice's events kept natively (not acknowledged)");
    native.beginDelayMs = 0;
    assert.equal(await InboxService.syncNow(), 0, "bob never receives alice's notifications");
    assert.equal(stored('bob').items.length, 0);
    await InboxService.setActiveUser(null);
    await InboxService.setActiveUser('alice');
    assert.equal(await InboxService.syncNow(), 1, 'alice gets them when she is back');
    assert.equal(stored('alice').items.length, 1);
  });

  test('a mutation started before a user switch does not touch the new user\'s queue', async () => {
    native.queue = [evt(GPAY, 'You paid ₹17 to SHOP')];
    await InboxService.syncNow();
    const [item] = await InboxService.getPending();
    faults.delayGetMs = 15;
    const ignoring = InboxService.markIgnored(item.id);
    await new Promise((r) => setTimeout(r, 5)); // switch while its read is in flight
    InboxService.setActiveUser('bob');
    assert.equal(await ignoring, false);
    faults.delayGetMs = 0;
    InboxService.setActiveUser('alice');
    assert.equal((await InboxService.getPending()).length, 1, 'alice item untouched');
  });

  test('signed out: capture is off and nothing is drained', async () => {
    await InboxService.setActiveUser(null);
    assert.equal(native.owner, null, 'native capture stopped');
    native.queue = [evt(GPAY, 'You paid ₹18 to SHOP')]; // arrives while signed out: dropped natively
    assert.equal(await InboxService.syncNow(), 0);
    assert.equal(native.calls.begin, 0);
    await InboxService.setActiveUser('bob');
    await InboxService.renewCaptureLease('bob');
    assert.equal(await InboxService.syncNow(), 0, 'nothing captured while signed out reaches the next account');
  });
});

// ==================================================================
describe('expense creation from an inbox item', () => {
  const seedOne = async () => {
    native.queue = [evt(GPAY, 'You paid ₹250 to ZEPTO')];
    await InboxService.syncNow();
    return (await InboxService.getPending())[0];
  };

  test('success: expense created once, item marked added', async () => {
    const item = await seedOne();
    let creates = 0;
    const res = await createExpenseFromInbox(item.id, async () => { creates++; return 'exp1'; });
    assert.deepEqual(res, { status: 'created', value: 'exp1', inboxMarked: true });
    assert.equal(creates, 1);
    assert.equal(stored('alice').items[0].status, 'added');
    assert.equal(await InboxService.getPendingCount(), 0);
  });

  test('double submission: a concurrent second attempt is refused and the expense is created once', async () => {
    const item = await seedOne();
    const gate = deferred();
    let creates = 0;
    const create = async () => { creates++; await gate.promise; return 'exp'; };
    const first = createExpenseFromInbox(item.id, create);
    await new Promise((r) => setTimeout(r, 5));
    // The second attempt must be refused right away, not wait for (or repeat) the first
    const second = await Promise.race([
      createExpenseFromInbox(item.id, create),
      new Promise((r) => setTimeout(() => r('blocked: second attempt was allowed to proceed'), 300)),
    ]);
    assert.deepEqual(second, { status: 'duplicate', reason: 'in-progress' });
    gate.resolve();
    assert.equal((await first).status, 'created');
    assert.deepEqual(await createExpenseFromInbox(item.id, create), { status: 'duplicate', reason: 'already-added' });
    assert.equal(creates, 1);
  });

  test('creation failure: the item is kept and can be retried', async () => {
    const item = await seedOne();
    const res = await createExpenseFromInbox(item.id, async () => { throw new Error('network'); });
    assert.equal(res.status, 'failed');
    const pending = await InboxService.getPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].status, 'pending');
    assert.equal(pending[0].maybeAdded, undefined);
    assert.equal((await createExpenseFromInbox(item.id, async () => 'ok')).status, 'created');
  });

  test('expense created but the inbox write fails: reported, item flagged "may already be added"', async () => {
    const item = await seedOne();
    const realNow = Date.now;
    const res = await createExpenseFromInbox(item.id, async () => {
      faults.failSetItem = () => true; // storage breaks after the claim
      return 'exp';
    });
    faults.failSetItem = null;
    assert.deepEqual(res, { status: 'created', value: 'exp', inboxMarked: false });
    assert.equal(await InboxService.getPendingCount(), 0, 'still claimed, so not offered again immediately');
    Date.now = () => realNow() + INBOX_LIMITS.claimStaleMs + 1000;
    try {
      const [shown] = await InboxService.getPending();
      assert.equal(shown.id, item.id);
      assert.equal(shown.maybeAdded, true, 'user is warned it may already exist');
    } finally {
      Date.now = realNow;
    }
  });

  test('app killed mid-creation: after the claim expires the item is offered again, flagged', async () => {
    const item = await seedOne();
    assert.equal(await InboxService.claimForAdd(item.id), 'claimed');
    assert.equal(await InboxService.getPendingCount(), 0);
    const realNow = Date.now;
    Date.now = () => realNow() + INBOX_LIMITS.claimStaleMs + 1000;
    try {
      const [shown] = await InboxService.getPending();
      assert.equal(shown.maybeAdded, true);
      assert.equal(await InboxService.claimForAdd(item.id), 'claimed', 'stale claim can be taken over');
    } finally {
      Date.now = realNow;
    }
  });

  test('no inbox item: just creates the expense', async () => {
    assert.deepEqual(await createExpenseFromInbox(undefined, async () => 7), { status: 'created', value: 7, inboxMarked: true });
  });

  test('item no longer in the queue: no expense is created', async () => {
    assert.equal((await createExpenseFromInbox('gone', async () => assert.fail('unclaimed write'))).status, 'failed');
  });
});

describe('mergeEvents (pure)', () => {
  test('unknown events only; known ids skipped', () => {
    const s0 = { version: 2, items: [], seen: [] };
    const e = evt(GPAY, 'You paid ₹1 to A');
    const r1 = mergeEvents(s0, [e]);
    assert.equal(r1.added, 1);
    const r2 = mergeEvents(r1.store, [e, e]);
    assert.equal(r2.added, 0);
  });
});

// ==================================================================
describe('native sources are Android-compatible', () => {
  test('the synthetic notification test mode is gated on a release-false compile-time flag', async () => {
    const { readFileSync } = await import('node:fs');
    const svc = readFileSync(new URL('../modules/expense-inbox/android/src/main/java/expo/modules/expenseinbox/InboxListenerService.kt', import.meta.url), 'utf8');
    const gate = svc.slice(svc.indexOf('private fun syntheticOnly'), svc.indexOf('companion object'));
    assert.match(gate, /BuildConfig\.DEBUG &&/, 'compile-time DEBUG flag (false in release variants)');
    assert.match(gate, /FLAG_DEBUGGABLE/, 'runtime debuggable check');
    assert.match(gate, /SYNTHETIC_ONLY_MARKER/, 'marker file');
    assert.match(svc, /if \(syntheticOnly\(\)\) return pkg == SHELL_PACKAGE/);
    const gradle = readFileSync(new URL('../modules/expense-inbox/android/build.gradle', import.meta.url), 'utf8');
    assert.match(gradle, /buildConfig true/, 'BuildConfig generated for the library');
  });

  test('no regex flags that Android (ICU) rejects at runtime', async () => {
    // The JVM accepts (?U) / UNICODE_CHARACTER_CLASS, so JVM tests pass, but on a
    // device the class fails to initialise and every notification is dropped.
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = new URL('../modules/expense-inbox/android/src/main/java/expo/modules/expenseinbox/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.kt'));
    assert.ok(files.length >= 5);
    for (const f of files) {
      const src = readFileSync(new URL(f, dir), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '') // block comments
        .replace(/\/\/.*$/gm, ''); // line comments: only code is checked
      assert.ok(!/\(\?[a-zA-Z]*U[a-zA-Z]*\)|UNICODE_CHARACTER_CLASS/.test(src), `${f} uses an Android-unsupported regex flag`);
    }
  });
});

// ==================================================================
describe('capture lease', () => {
  test('binding alone does not capture; a confirmed session does; the lease expires on its own', async () => {
    await InboxService.setActiveUser(null);
    await InboxService.setActiveUser('carol');
    native.queue = [evt(GPAY, 'You paid ₹5 to UNCONFIRMED')];
    assert.equal(native.pendingOf('carol'), 0, 'bound but not confirmed: dropped');
    await InboxService.renewCaptureLease('carol');
    native.queue = [evt(GPAY, 'You paid ₹6 to CONFIRMED')];
    assert.equal(native.pendingOf('carol'), 1);
    native.leaseUntil = Date.now() - 1; // lease ran out (app not opened for a week)
    native.queue = [evt(GPAY, 'You paid ₹7 to AFTER EXPIRY')];
    assert.equal(native.pendingOf('carol'), 1, 'nothing captured after expiry');
    assert.equal(await InboxService.syncNow(), 1, 'what was captured can still be drained');
  });

  test('renewals are ignored for an account that is not bound, and throttled', async () => {
    const before = native.calls.renew;
    await InboxService.renewCaptureLease('mallory');
    assert.equal(native.calls.renew, before);
    await InboxService.renewCaptureLease('alice'); // renewed in beforeEach < 1 h ago
    assert.equal(native.calls.renew, before, 'throttled');
  });

  test('the lease is requested for CAPTURE_LEASE_MS', async () => {
    const { CAPTURE_LEASE_MS } = await import('../src/services/inbox.ts');
    assert.equal(CAPTURE_LEASE_MS, 7 * 24 * 60 * 60 * 1000);
    const remaining = native.leaseUntil - Date.now();
    assert.ok(remaining > CAPTURE_LEASE_MS - 60_000 && remaining <= CAPTURE_LEASE_MS);
  });
});

describe('authenticated Inbox submission lifecycle', () => {
  const financial = {
    p_title: 'Synthetic grocery', p_amount: 0.31, p_paid_by: 'alice',
    p_category_id: 'food', p_date: new Date(T0).toISOString(),
    p_splits: [{ user_id: 'alice', amount_owed: 0.31 }],
  };
  const confirmed = { spaceId: 'personal', fields: financial };

  async function capture() {
    native.queue = [evt(GPAY, 'You paid ₹0.31 to TEST SHOP', { key: 'stable-capture' })];
    await InboxService.syncNow('alice');
    return (await InboxService.getPending('alice'))[0];
  }

  function createHarness() {
    const secure = new Map();
    const requests = [];
    let failSecureWrite = false;
    let failManifest = false;
    const account = { id: 'alice', epoch: 1 };
    const backend = {
      async getItem(key) {
        if (failManifest && key.endsWith('.m')) throw new Error('manifest temporarily unreadable');
        return secure.get(key) ?? null;
      },
      async setItem(key, value) {
        if (failSecureWrite || (failManifest && key.endsWith('.m'))) throw new Error('disk unavailable');
        secure.set(key, value);
      },
      async deleteItem(key) { secure.delete(key); },
    };
    return {
      requests, secure, account,
      failSecure() { failSecureWrite = true; },
      failManifest(value) { failManifest = value; },
      create(send = async () => {}) {
        const writer = {
          async sendInboxExpense(record, check) {
            check();
            requests.push(structuredClone(record));
            await send(record, check);
            check();
          },
        };
        return createInboxSubmissions(writer, createChunkedSecureStorage(backend, { preserveUnreadable: true }),
          (id) => account.id === id ? account.epoch : null, randomUUID);
      },
    };
  }

  test('sync only stages a suggestion, confirmation writes the payload and claim before RPC', async () => {
    const fake = createHarness();
    const item = await capture();
    assert.deepEqual(fake.requests, []);
    const saver = fake.create(async (record) => {
      const row = stored('alice').items[0];
      assert.equal(row.status, 'adding');
      assert.deepEqual(row.submission, { requestId: record.requestId, spaceId: 'personal' });
      assert.ok([...fake.secure.values()].some((value) => value.includes(record.requestId)));
      assert.deepEqual(record.fields, financial);
      assert.equal(Object.hasOwn(record.fields, 'rawText'), false);
      assert.equal(record.itemId, item.id);
    });
    assert.equal(await saver.confirm('alice', item.id, confirmed), 'added');
    assert.equal((await InboxService.getPending('alice')).length, 0);
    assert.equal(stored('alice').items[0].rawText, undefined);
    assert.deepEqual([...fake.secure], []);
    await assert.rejects(saver.confirm('alice', item.id, confirmed), { reason: 'already-handled' });
    assert.equal(fake.requests.length, 1);
  });

  test('claim storage and secure staging failures prevent every RPC', async () => {
    const fake = createHarness();
    const item = await capture();
    fake.failSecure();
    await assert.rejects(fake.create().confirm('alice', item.id, confirmed), { reason: 'unavailable' });

    const disk = createHarness();
    faults.failSetItem = (key) => key === keyFor('alice');
    await assert.rejects(disk.create().confirm('alice', item.id, confirmed), { reason: 'unavailable' });
    assert.deepEqual(disk.requests, []);
    assert.deepEqual(fake.requests, []);

    // The secure stage survived even though AsyncStorage failed. A fresh
    // confirmation may not silently reuse it or redirect it.
    faults.failSetItem = null;
    await assert.rejects(disk.create().confirm('alice', item.id, { ...confirmed, spaceId: 'another-space' }), { code: 'pending' });
    assert.deepEqual(disk.requests, []);
    assert.equal((await InboxService.getPending('alice'))[0].submission.spaceId, 'personal');
    assert.equal(await disk.create().retry('alice', item.id), 'added');
    assert.equal(disk.requests[0].spaceId, 'personal');
  });

  test('lost response survives restart, preserves destination and payload, and blocks duplicate or ignore', async () => {
    const fake = createHarness();
    const item = await capture();
    const sent = deferred();
    const unblock = deferred();
    const saver = fake.create(async () => {
      sent.resolve();
      await unblock.promise;
      throw new FinancialMutationError('uncertain');
    });
    const lost = assert.rejects(saver.confirm('alice', item.id, confirmed), { code: 'uncertain' });
    await sent.promise;
    await assert.rejects(fake.create().retry('alice', item.id), { reason: 'in-progress' });
    assert.equal(await InboxService.markIgnored(item.id, 'alice'), false);
    assert.equal(await InboxService.ignoreAll('alice'), 0);
    unblock.resolve();
    await lost;

    __resetInboxForTests();
    await InboxService.setActiveUser('alice');
    const restarted = fake.create();
    const [pending] = await InboxService.getPending('alice');
    assert.equal(pending.id, item.id);
    await assert.rejects(restarted.confirm('alice', item.id, { spaceId: 'another-space', fields: { ...financial, p_amount: 32 } }),
      { code: 'pending' });
    assert.equal(await restarted.retry('alice', item.id), 'added');
    assert.deepEqual(fake.requests[0], fake.requests[1]);
  });

  test('failed local finalization uses the secure success receipt on restart without a second RPC', async () => {
    const fake = createHarness();
    const item = await capture();
    const saver = fake.create(async () => { faults.failSetItem = (key) => key === keyFor('alice'); });
    await assert.rejects(saver.confirm('alice', item.id, confirmed), { reason: 'unavailable' });
    assert.equal(stored('alice').items[0].status, 'adding');
    assert.ok([...fake.secure.values()].some((value) => value.includes('"state":"added"')));
    faults.failSetItem = null;
    assert.equal(await fake.create().retry('alice', item.id), 'added');
    assert.equal(stored('alice').items[0].status, 'added');
    assert.equal(fake.requests.length, 1);
  });

  test('an unreadable manifest during the receipt write preserves the staged request for restart', async () => {
    const fake = createHarness();
    const item = await capture();
    let staged;
    const saver = fake.create(async () => {
      staged = [...fake.secure];
      fake.failManifest(true);
    });
    await assert.rejects(saver.confirm('alice', item.id, confirmed), { reason: 'unavailable' });
    assert.deepEqual([...fake.secure], staged, 'replacement must not write any chunks');
    assert.equal(stored('alice').items[0].status, 'adding');

    fake.failManifest(false);
    __resetInboxForTests();
    await InboxService.setActiveUser('alice');
    assert.equal(await fake.create().retry('alice', item.id), 'added');
    assert.equal(fake.requests.length, 2);
    assert.deepEqual(fake.requests[1], fake.requests[0], 'the replay preserves the request ID and submitted payload');
  });

  test('an account switch cannot mark another account’s matching notification or release the original claim', async () => {
    const fake = createHarness();
    const item = await capture();
    const saver = fake.create(async () => {
      fake.account.id = 'bob';
      ++fake.account.epoch;
      await InboxService.setActiveUser('bob');
    });
    await assert.rejects(saver.confirm('alice', item.id, confirmed), /changed/);
    await InboxService.renewCaptureLease('bob');
    native.queue = [evt(GPAY, 'You paid ₹0.31 to TEST SHOP', { key: 'stable-capture' })];
    await InboxService.syncNow('bob');
    assert.deepEqual(await InboxService.getPending('alice'), []);
    assert.equal((await InboxService.getPending('bob'))[0].id, item.id);
    assert.equal(stored('bob').items[0].status, 'pending');
    await assert.rejects(fake.create().retry('bob', item.id), { reason: 'missing' });
    assert.equal(fake.requests.length, 1);
    fake.account.id = 'alice';
    ++fake.account.epoch;
    await InboxService.setActiveUser('alice');
    assert.equal(await fake.create().retry('alice', item.id), 'added');
    assert.equal(stored('bob').items[0].status, 'pending');
    assert.deepEqual(fake.requests[0], fake.requests[1]);
  });

  test('MM016 retires the payment without claiming a current expense or sending another create', async () => {
    const fake = createHarness();
    const item = await capture();
    await assert.rejects(fake.create(async () => { throw new FinancialMutationError('uncertain'); })
      .confirm('alice', item.id, confirmed), { code: 'uncertain' });
    const saver = fake.create(async () => { throw new FinancialMutationError('MM016'); });
    assert.equal(await saver.retry('alice', item.id), 'deleted');
    assert.equal(stored('alice').items[0].status, 'ignored');
    await assert.rejects(saver.retry('alice', item.id), { reason: 'already-handled' });
    assert.deepEqual(fake.requests[0], fake.requests[1]);
  });

  test('definitive input rejection allows a correction with the same UUID', async () => {
    const fake = createHarness();
    const item = await capture();
    const failing = fake.create(async () => { throw new FinancialMutationError('MM014'); });
    await assert.rejects(failing.confirm('alice', item.id, confirmed), { code: 'MM014' });
    assert.equal((await InboxService.getPending('alice'))[0].submission, undefined);
    await fake.create().confirm('alice', item.id, { ...confirmed, fields: { ...financial, p_category_id: 'other' } });
    assert.equal(fake.requests[0].requestId, fake.requests[1].requestId);
    assert.equal(fake.requests[1].fields.p_category_id, 'other');
  });

  test('queue trimming preserves unresolved claims and their fingerprint', async () => {
    const fake = createHarness();
    const item = await capture();
    const saver = fake.create(async () => { throw new FinancialMutationError('uncertain'); });
    await assert.rejects(saver.confirm('alice', item.id, confirmed), { code: 'uncertain' });
    const queue = stored('alice');
    queue.items.push(...Array.from({ length: INBOX_LIMITS.maxPending }, (_, index) => ({
      ...queue.items[0], id: `new-${index}`, whenMs: T0 + index + 1, submission: undefined, status: 'pending',
    })));
    const compacted = compactStore(queue);
    assert.equal(compacted.items.length, INBOX_LIMITS.maxPending);
    assert.ok(compacted.items.some(({ id, submission }) => id === item.id && submission));
  });
});

test('Inbox capture controls require explicit per-account consent even when Android access is already enabled', async () => {
  assert.equal(await InboxService.isListenerEnabled(), true);
  assert.equal(native.consentFor('alice'), false);
  assert.equal(await InboxService.setAccountConsent('alice', true), true);
  assert.equal(native.consentFor('alice'), true);
  await InboxService.setActiveUser('bob');
  assert.equal(await InboxService.isListenerEnabled(), true);
  assert.equal(native.consentFor('bob'), false);
  assert.equal(await InboxService.setAccountConsent('alice', false), false);
  assert.equal(native.consentFor('alice'), true);
  native.enabled = false;
  assert.equal(await InboxService.setAccountConsent('bob', true), false);
  native.enabled = true;
  assert.equal(await InboxService.setAccountConsent('bob', true), true);
  assert.equal(await InboxService.setAccountConsent('bob', false), true);
  assert.equal(native.consentFor('bob'), false);
});
