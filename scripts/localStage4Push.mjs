// Use only the isolated Stage 4 project. Pass Supabase status JSON on stdin.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { createAuthService } from '../src/services/auth.ts';
import { createPushDevice } from '../src/services/pushDevice.ts';
import { createPushDelivery } from '../src/services/pushDelivery.ts';
import { createFinancialMutations } from '../src/services/financialMutations.ts';
import { createInboxSubmissions } from '../src/services/inboxSubmissions.ts';
import { createReadDatabase } from '../src/services/db.ts';
import { createScreenReads } from '../src/services/screenData.ts';
import { InboxService } from '../src/services/inbox.ts';
import { createPushIntent } from '../src/navigation/pushIntent.ts';
import { native } from './test-support/stubs/expenseInbox.mjs';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = JSON.parse(input);
const dbUrl = new URL(DB_URL);
const testPorts = { 'http://127.0.0.1:55621': '55622', 'http://127.0.0.1:55721': '55722' };
if (dbUrl.hostname !== '127.0.0.1' || dbUrl.port !== testPorts[API_URL] ||
    !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('Expected isolated Stage 4 localhost Supabase.');

// Deno checks the Edge sources separately from the app TypeScript project.
const edgeSources = new URL('../supabase/functions/_shared/', import.meta.url);
const { production } = await import(new URL('api.ts', edgeSources).href);
const { handler } = await import(new URL('handler.ts', edgeSources).href);

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const fixture = createClient(API_URL, SERVICE_ROLE_KEY, options);
function check(result) {
  if (result.error) throw new Error(`Local operation failed: ${result.error.code ?? result.error.name ?? 'unknown'}`);
  return result.data;
}
function sql(input) {
  return execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    env: { ...process.env, PGHOST: dbUrl.hostname, PGPORT: dbUrl.port, PGUSER: dbUrl.username,
      PGPASSWORD: decodeURIComponent(dbUrl.password), PGDATABASE: dbUrl.pathname.slice(1) },
    input, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8',
  }).trim();
}
async function account(label) {
  const email = `stage4-${label}-${randomUUID()}@example.test`;
  const { properties } = check(await fixture.auth.admin.generateLink({ type: 'magiclink', email }));
  const client = createClient(API_URL, ANON_KEY, options);
  const { session, user } = check(await client.auth.verifyOtp({ type: 'email', token_hash: properties.hashed_token }));
  return { id: user.id, client, session };
}

function memory() {
  const map = new Map();
  return {
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => { map.set(key, value); },
    removeItem: async (key) => { map.delete(key); },
  };
}

const [alice, bob, outsider] = await Promise.all([account('alice'), account('bob'), account('outsider')]);
const { id: shared } = check(await alice.client.rpc('create_space', { p_name: 'Synthetic push space', p_kind: 'family' }));
sql(`insert into public.space_members (space_id,user_id,role) values ('${shared}','${bob.id}','member');`);
const storedDevice = memory();
const token = () => `ExpoPushToken[synthetic-${randomUUID()}]`;
const senderToken = token();
const previous = token();
const recipientToken = token();
const generation = (subject) => (id) => id === subject.id ? 1 : null;
const separateTransport = createClient(API_URL, ANON_KEY, { accessToken: async () => null });
const devices = (subject) => createPushDevice(subject.client, storedDevice, generation(subject), separateTransport);
const aliceDevice = devices(alice);
const bobDevice = devices(bob);
const own = async (subject) => check(await subject.client.from('push_tokens').select('token').order('id')).map((row) => row.token);
const first = aliceDevice.register(alice.id, previous, 'android');
assert.equal(first, aliceDevice.register(alice.id, previous, 'android'));
assert.equal(await first, true);
assert.equal(await aliceDevice.register(alice.id, senderToken, 'android'), true);
assert.deepEqual(await own(alice), [senderToken]);
assert.equal(await bobDevice.register(bob.id, senderToken, 'android'), true);
assert.deepEqual(await own(alice), []);
// This simulates a stale owner whose sign-out cleanup arrives after takeover.
await aliceDevice.cleanup(alice.id, alice.session.access_token, new AbortController().signal);
assert.deepEqual(await own(bob), [senderToken]);
assert.equal(await bobDevice.register(bob.id, recipientToken, 'android'), true);
assert.deepEqual(await own(bob), [recipientToken]);
assert.equal(await aliceDevice.register(alice.id, senderToken, 'android'), true);
// Foreground recheck repairs a last-writer change without touching any other device.
assert.equal(await devices(outsider).register(outsider.id, senderToken, 'android'), true);
assert.equal(await aliceDevice.register(alice.id, senderToken, 'android', true), true);
assert.deepEqual(await own(outsider), []);
console.log('PASS: authenticated device registration, rotation, takeover, late cleanup and foreground ownership repair');

// Run the real Edge handler, overriding only its Expo transport. The production
// HTTP API service still authenticates user JWTs and runs the real database RPCs.
const secret = 'synthetic-local-receipt-scheduler-only';
const env = {
  SUPABASE_URL: API_URL, SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY, PUSH_RECEIPT_SECRET: secret,
};
globalThis.Deno = { env: { get: (name) => env[name] } };
const messages = [];
let failExpo = false;
let expoAttempts = 0;
let labels = 0;
const edge = handler('notify', {
  ...production(),
  async expo(path, payload) {
    if (path === 'getReceipts') return Object.fromEntries(payload.ids.map((id) => [id, { status: 'ok' }]));
    expoAttempts++;
    if (failExpo) throw new Error('Synthetic Expo failure');
    assert.ok(payload.every((message) => message.to === recipientToken));
    messages.push(...payload);
    return payload.map(() => ({ status: 'ok', id: `synthetic-ticket-${++labels}` }));
  },
});

let loseExpenseResponse = false;
let loseNotificationResponse = false;
const deliveryCalls = [];
const app = createClient(API_URL, ANON_KEY, {
  ...options, global: { fetch: async (url, init) => {
    const path = String(url);
    if (path.endsWith('/functions/v1/notify-space')) {
      deliveryCalls.push(JSON.parse(init.body));
      const response = await edge(new Request(url, init));
      if (loseNotificationResponse && response.ok) {
        loseNotificationResponse = false;
        await response.arrayBuffer();
        throw new Error('Synthetic notification response loss');
      }
      return response;
    }
    const response = await fetch(url, init);
    if (path.endsWith('/rest/v1/rpc/create_expense') && loseExpenseResponse && response.ok) {
      loseExpenseResponse = false;
      await response.arrayBuffer();
      throw new Error('Synthetic finance response loss');
    }
    return response;
  } },
});
check(await app.auth.setSession(alice.session));
const pending = [];
const notify = createPushDelivery(app);
const storage = memory();
const writer = createFinancialMutations(app, generation(alice), storage, randomUUID, (created) => {
  const result = notify(created);
  pending.push(result);
  return result;
});
const destination = { accountId: alice.id, spaceId: shared };
const at = '2027-02-15T12:30:00.000Z';
const expense = {
  p_title: 'Private synthetic title', p_date: at, p_amount: 12.01,
  p_category_id: 'food', p_paid_by: alice.id, p_notes: 'Private synthetic note',
  p_splits: [{ user_id: alice.id, amount_owed: 6.01 }, { user_id: bob.id, amount_owed: 6 }],
};

loseExpenseResponse = true;
await assert.rejects(writer.createExpense(destination, expense), { code: 'uncertain' });
assert.equal(deliveryCalls.length, 0);
loseNotificationResponse = true;
await writer.retry(destination, 'expense');
await Promise.all(pending);
const created = check(await alice.client.from('expenses').select('id').eq('space_id', shared).single());
assert.equal(deliveryCalls.length, 2);
assert.deepEqual(deliveryCalls[0], deliveryCalls[1]);
assert.deepEqual(deliveryCalls[0], { space_id: shared, entity_id: created.id, event: 'expense_created' });
assert.equal(expoAttempts, 1);
assert.equal(messages[0].title, 'Synthetic push space');
assert.equal(messages[0].body, 'Someone added Private synthetic title · ₹12.01\nYour share ₹6');
check(await bob.client.rpc('set_push_details', { p_enabled: false }));
assert.deepEqual(messages[0].data, { spaceId: shared });
const baseline = await writer.expense(destination, created.id);
await writer.editExpense(destination, baseline, { ...expense, p_title: 'Edited privately' });
assert.equal(deliveryCalls.length, 2);

await writer.createSettlement(destination, {
  p_amount: 6, p_date: at, p_paid_by: bob.id, p_paid_to: alice.id,
});
await Promise.all(pending);
const settlement = check(await alice.client.from('settlements').select('id').eq('space_id', shared).single());
assert.deepEqual(deliveryCalls.at(-1), { space_id: shared, entity_id: settlement.id, event: 'settlement_created' });

await InboxService.setActiveUser(alice.id);
await InboxService.renewCaptureLease(alice.id);
native.queue = [{
  key: randomUUID(), packageName: 'com.google.android.apps.nbu.paisa.user', title: 'Synthetic receipt',
  text: 'You paid ₹12.01 to TEST SHOP', postTime: Date.parse(at),
}];
await InboxService.syncNow(alice.id);
const [item] = await InboxService.getPending(alice.id);
assert.equal(await createInboxSubmissions(writer, storage, generation(alice), randomUUID).confirm(alice.id, item.id, {
  spaceId: shared, fields: { ...expense, p_title: 'Reviewed capture' },
}), 'added');
await Promise.all(pending);
const inboxExpense = check(await alice.client.from('expenses').select('id').eq('source', 'inbox').eq('space_id', shared).single());
assert.deepEqual(deliveryCalls.at(-1), { space_id: shared, entity_id: inboxExpense.id, event: 'expense_created' });
assert.equal(messages.length, 3);
assert.deepEqual(messages.slice(1).map(({ title, body }) => [title, body]),
  [['MoneyMate', 'A new settlement was recorded.'], ['MoneyMate', 'A new expense was added.']]);
console.log('PASS: confirmed expense, settlement and Inbox delivery, lost-response replay, message details and the opt-out');

sql('update private.push_receipts set due = now() - interval \'1 minute\';');
const receipt = await edge(new Request(`${API_URL}/functions/v1/notify-space`, {
  method: 'POST', headers: { 'x-receipt-secret': secret },
}));
assert.equal(receipt.status, 200);
assert.deepEqual(await receipt.json(), { processed: 3 });
assert.equal(sql('select count(*) from private.push_receipts'), '0');

failExpo = true;
await writer.createExpense(destination, { ...expense, p_title: 'Saved when Expo fails' });
await Promise.all(pending);
assert.ok(check(await alice.client.from('expenses').select('id').eq('title', 'Saved when Expo fails').single()).id);
assert.equal(expoAttempts, 4);
assert.equal(messages.length, 3);
const countBefore = deliveryCalls.length;
await writer.remove(destination, 'expenses', created.id);
await writer.remove(destination, 'settlements', settlement.id);
assert.equal(deliveryCalls.length, countBefore);
const denied = await edge(new Request(`${API_URL}/functions/v1/notify-space`, {
  method: 'POST', headers: { Authorization: `Bearer ${outsider.session.access_token}` },
  body: JSON.stringify({ space_id: shared, entity_id: inboxExpense.id, event: 'expense_created' }),
}));
assert.equal(denied.status, 403);
assert.equal(expoAttempts, 4);
console.log('PASS: Edge receipt processing, upstream failure kept the expense, edits/deletes and unauthorized requests sent nothing');

const intent = createPushIntent(() => ({ status: 'signedIn', accountId: bob.id, epoch: 1 }));
const reads = createScreenReads(createReadDatabase(bob.client, generation(bob)));
intent.receive('valid-tap', { spaceId: shared });
assert.equal(await intent.authorize(intent.snapshot(), reads.canOpenSpace), true);
intent.receive('revoked-tap', { spaceId: shared });
check(await alice.client.rpc('remove_member', { p_space_id: shared, p_user_id: bob.id }));
assert.equal(await intent.authorize(intent.snapshot(), reads.canOpenSpace), false);
console.log('PASS: notification taps require current membership under the authenticated reader');

async function signOut(offline) {
  const person = await account(offline ? 'offline' : 'online');
  const authStorage = memory();
  const currentToken = token();
  const otherDevice = token();
  let disconnected = false;
  const authClient = createClient(API_URL, ANON_KEY, {
    ...options, auth: { ...options.auth, storage: authStorage, storageKey: 'stage4auth', persistSession: true },
    global: { fetch: (...args) => {
      if (disconnected) return Promise.resolve(new Response(null, { status: 503 }));
      return fetch(...args);
    } },
  });
  let auth;
  const push = createPushDevice(authClient, authStorage, (id) => auth.getReadGeneration(id), authClient);
  const order = [];
  auth = createAuthService(authClient, {
    storage: authStorage, storageKey: 'stage4auth',
    bindAccount: async (id) => { if (!id) order.push('unbound'); return InboxService.setActiveUser(id); },
    removeDevicePushToken: async (...args) => { order.push('cleanup'); await push.cleanup(...args); },
    pushCleanupTimeoutMs: 80,
  });
  check(await authClient.auth.setSession(person.session));
  await auth.start();
  check(await person.client.rpc('register_push_token', { p_token: otherDevice, p_platform: 'android' }));
  assert.equal(await push.register(person.id, currentToken, 'android'), true);
  disconnected = offline;
  assert.ok((await auth.signOut()).ok);
  assert.deepEqual(order.slice(0, 2), ['unbound', 'cleanup']);
  assert.equal(native.owner, null);
  assert.equal(await authStorage.getItem('stage4auth'), null);
  if (offline) {
    const next = devices(outsider);
    assert.equal(await next.register(outsider.id, currentToken, 'android'), true);
    assert.ok((await own(outsider)).includes(currentToken));
  }
  const count = sql(`select count(*) from public.push_tokens where user_id = '${person.id}' and token = '${otherDevice}';`);
  assert.equal(count, '1');
  assert.equal(sql(`select count(*) from public.push_tokens where user_id = '${person.id}' and token = '${currentToken}';`), '0');
  auth.stop();
}

await signOut(false);
await signOut(true);
console.log('PASS: online and offline sign-out, native capture unbound first, unrelated devices preserved');
