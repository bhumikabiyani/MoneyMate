// Run only against the disposable local Stage 3 project. Pass status JSON on stdin.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { InboxService, __resetInboxForTests } from '../src/services/inbox.ts';
import { createInboxSubmissions } from '../src/services/inboxSubmissions.ts';
import { createFinancialMutations } from '../src/services/financialMutations.ts';
import { expenseFields } from '../src/services/financialInputs.ts';
import { createChunkedSecureStorage } from '../src/services/secureSessionStorage.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';
import { native } from './test-support/stubs/expenseInbox.mjs';
import { store as queues, faults } from './test-support/stubs/asyncStorage.mjs';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = JSON.parse(input);
const dbUrl = new URL(DB_URL);
const testPorts = { 'http://127.0.0.1:55521': '55522', 'http://127.0.0.1:55721': '55722' };
if (dbUrl.hostname !== '127.0.0.1' || dbUrl.port !== testPorts[API_URL] ||
    !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('Expected the isolated Stage 3 stack on localhost.');

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const fixture = createClient(API_URL, SERVICE_ROLE_KEY, options);
function check(result) {
  if (result.error) throw new Error(`Local operation failed: ${result.error.code ?? result.error.name ?? 'unknown'}`);
  return result.data;
}

async function account(label) {
  const email = `stage3-${label}-${randomUUID()}@example.test`;
  const { properties } = check(await fixture.auth.admin.generateLink({ type: 'magiclink', email }));
  const client = createClient(API_URL, ANON_KEY, options);
  const { session, user } = check(await client.auth.verifyOtp({ type: 'email', token_hash: properties.hashed_token }));
  const { id: personal } = check(await client.from('spaces').select('id').eq('type', 'personal').single());
  return { id: user.id, client, session, personal };
}

const alice = await account('alice');
const bob = await account('bob');
const { id: shared } = check(await alice.client.rpc('create_space', { p_name: 'Synthetic inbox space', p_kind: 'family' }));
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
  env: { ...process.env, PGHOST: dbUrl.hostname, PGPORT: dbUrl.port, PGUSER: dbUrl.username,
    PGPASSWORD: decodeURIComponent(dbUrl.password), PGDATABASE: dbUrl.pathname.slice(1) },
  input: `insert into public.space_members (space_id,user_id,role) values ('${shared}','${bob.id}','member');`,
  stdio: ['pipe', 'pipe', 'pipe'],
});

let chosen = alice.id;
let epoch = 1;
const generation = (id) => id === chosen ? epoch : null;
const secure = new Map();
let failSecure = false;
const backend = {
  async getItem(key) { return secure.get(key) ?? null; },
  async setItem(key, value) { if (failSecure) throw new Error('Simulated secure storage failure'); secure.set(key, value); },
  async deleteItem(key) { secure.delete(key); },
};
function saver(client) {
  const storage = createChunkedSecureStorage(backend, { preserveUnreadable: true });
  return createInboxSubmissions(createFinancialMutations(client, generation, storage, randomUUID), storage, generation, randomUUID);
}

const payments = [];
let drop = false;
let afterResponse = null;
const testingClient = createClient(API_URL, ANON_KEY, {
  ...options, global: { fetch: async (input, init) => {
    const creation = String(input).includes('/rest/v1/rpc/create_expense');
    if (creation) payments.push(JSON.parse(init.body));
    const response = await fetch(input, init);
    if (creation && afterResponse) await afterResponse();
    if (creation && drop && response.ok) {
      drop = false;
      await response.arrayBuffer();
      throw new Error('Simulated transport loss after a server commit');
    }
    return response;
  } },
});
async function switchTo(who) {
  chosen = who.id;
  epoch++;
  check(await testingClient.auth.setSession(who.session));
  await InboxService.setActiveUser(who.id);
  await InboxService.renewCaptureLease(who.id);
}

let eventOrder = 0;
function event() {
  return {
    packageName: 'com.google.android.apps.nbu.paisa.user', key: randomUUID(), title: 'Synthetic capture',
    text: 'You paid ₹12.01 to TEST SHOP', postTime: Date.parse('2027-02-12T12:00:00Z') + (++eventOrder * 1000),
  };
}

async function capture(raw = event()) {
  native.queue = [raw];
  const count = await InboxService.syncNow(chosen);
  assert.equal(count, 1);
  return (await InboxService.getPending(chosen))[0];
}

const readExpenses = async (client, space) => check(await client.from('expenses')
  .select('id,title,amount,paid_by,category_id,date,source,client_request_id').eq('space_id', space).order('id'));
const readSplits = async (client, id) => check(await client.from('expense_splits')
  .select('user_id,amount_owed').eq('expense_id', id).order('user_id'));
function form(item, who, space, categoryId = 'food') {
  const active = space === shared ? [alice.id, bob.id] : [who.id];
  return {
    spaceId: space,
    fields: expenseFields({
      title: `Reviewed payment ${eventOrder}`, amount: String(item.amount), date: new Date(item.whenMs),
      payer: who.id, categoryId, notes: '', equal: true, shares: active.map((id) => ({ id, amount: '' })),
    }, { active, personalOwner: space === who.personal ? who.id : undefined, categories: [{ id: categoryId }] }),
  };
}

await switchTo(alice);
const personalEvent = event();
const personalItem = await capture(personalEvent);
native.queue = [personalEvent];
assert.equal(await InboxService.syncNow(alice.id), 0);
assert.deepEqual(await readExpenses(alice.client, alice.personal), []);
const personal = form(personalItem, alice, alice.personal, 'shopping');
assert.equal(await saver(testingClient).confirm(alice.id, personalItem.id, personal), 'added');
const [onlyPersonal] = await readExpenses(alice.client, alice.personal);
assert.equal(onlyPersonal.source, 'inbox');
assert.equal(onlyPersonal.category_id, 'shopping');
assert.deepEqual(await readSplits(alice.client, onlyPersonal.id), [{ user_id: alice.id, amount_owed: 12.01 }]);
assert.equal(payments[0].p_title, personal.fields.p_title);
assert.deepEqual(Object.keys(payments[0]).sort(), [
  'p_amount', 'p_category_id', 'p_client_request_id', 'p_date', 'p_paid_by', 'p_source', 'p_space_id', 'p_splits', 'p_title',
]);
console.log('PASS: captured notification deduplication, explicit personal confirmation, category and exact personal share');

const sharedItem = await capture();
const sharedForm = form(sharedItem, alice, shared, 'travel');
drop = true;
const first = saver(testingClient).confirm(alice.id, sharedItem.id, sharedForm);
const lost = assert.rejects(first, { code: 'uncertain' });
await assert.rejects(saver(testingClient).confirm(alice.id, sharedItem.id, sharedForm), { reason: 'in-progress' });
await lost;
const [onlyShared] = await readExpenses(alice.client, shared);
const active = (await InboxService.getPending(alice.id))[0];
assert.equal(active.submission.requestId, onlyShared.client_request_id);
assert.equal(await InboxService.markIgnored(sharedItem.id, alice.id), false);

// Recreate the JS Inbox service state and SecureStore adapter with durable data retained.
__resetInboxForTests();
await switchTo(alice);
const restarted = saver(testingClient);
await assert.rejects(restarted.confirm(alice.id, sharedItem.id, form(sharedItem, alice, alice.personal)), { code: 'pending' });
assert.equal(await restarted.retry(alice.id, sharedItem.id), 'added');
await assert.rejects(restarted.retry(alice.id, sharedItem.id), { reason: 'already-handled' });
assert.deepEqual(await readExpenses(alice.client, shared), [onlyShared]);
assert.equal(onlyShared.category_id, 'travel');
assert.equal(onlyShared.source, 'inbox');
assert.deepEqual(new Map((await readSplits(alice.client, onlyShared.id)).map((row) => [row.user_id, row.amount_owed])),
  new Map([[alice.id, 6.01], [bob.id, 6]]));
assert.deepEqual(payments[1], payments[2]);
console.log('PASS: shared split, concurrent tap guard, server-response loss and restart replay with one expense and one split set');

const failedClaim = await capture();
const countBeforeFailure = payments.length;
failSecure = true;
await assert.rejects(restarted.confirm(alice.id, failedClaim.id, form(failedClaim, alice, shared)), { reason: 'unavailable' });
failSecure = false;
faults.failSetItem = (key) => key === `expense.inbox.v3.${alice.id}`;
await assert.rejects(restarted.confirm(alice.id, failedClaim.id, form(failedClaim, alice, shared)), { reason: 'unavailable' });
faults.failSetItem = null;
assert.equal(payments.length, countBeforeFailure);
await assert.rejects(restarted.confirm(alice.id, failedClaim.id, form(failedClaim, alice, alice.personal)), { code: 'pending' });
assert.equal(await restarted.retry(alice.id, failedClaim.id), 'added');
console.log('PASS: secure staging and queue claim failures issue zero RPCs and preserve the selected destination');

const deleted = await capture();
drop = true;
await assert.rejects(restarted.confirm(alice.id, deleted.id, form(deleted, alice, shared)), { code: 'uncertain' });
const requestId = payments.at(-1).p_client_request_id;
const removed = check(await alice.client.from('expenses').delete().eq('client_request_id', requestId).select('id').single());
assert.equal(await restarted.retry(alice.id, deleted.id), 'deleted');
await assert.rejects(restarted.retry(alice.id, deleted.id), { reason: 'already-handled' });
assert.deepEqual(await readSplits(alice.client, removed.id), []);
assert.ok(!(await readExpenses(alice.client, shared)).some((row) => row.client_request_id === requestId));
console.log('PASS: MM016 retires a deleted request and never recreates its expense or splits');

const archived = await capture();
check(await alice.client.from('spaces').update({ archived_at: new Date().toISOString() }).eq('id', shared));
const archivedCount = (await readExpenses(alice.client, shared)).length;
await assert.rejects(restarted.confirm(alice.id, archived.id, form(archived, alice, shared)), { code: 'MM005' });
assert.equal((await readExpenses(alice.client, shared)).length, archivedCount);
check(await alice.client.from('spaces').update({ archived_at: null }).eq('id', shared));
assert.equal((await InboxService.getPending(alice.id))[0].submission, undefined);
const archivedRequestId = payments.at(-1).p_client_request_id;
await restarted.confirm(alice.id, archived.id, form(archived, alice, shared));
assert.equal(payments.at(-1).p_client_request_id, archivedRequestId);

const common = event();
const switchItem = await capture(common);
let arrived;
let release;
const arrivedGate = new Promise((resolve) => { arrived = resolve; });
const releaseGate = new Promise((resolve) => { release = resolve; });
afterResponse = async () => { arrived(); await releaseGate; };
const switching = assert.rejects(restarted.confirm(alice.id, switchItem.id, form(switchItem, alice, shared)), SpaceAccessError);
await arrivedGate;
try { await switchTo(bob); } finally { afterResponse = null; release(); }
await switching;
const bobItem = await capture(common);
assert.equal(bobItem.id, switchItem.id);
assert.deepEqual(await InboxService.getPending(alice.id), []);
await assert.rejects(restarted.retry(bob.id, bobItem.id), { reason: 'missing' });
assert.equal((await InboxService.getPending(bob.id))[0].submission, undefined);
await switchTo(alice);
const before = await readExpenses(alice.client, shared);
assert.equal(await restarted.retry(alice.id, switchItem.id), 'added');
assert.deepEqual(await readExpenses(alice.client, shared), before);
console.log('PASS: archived-space write denial and account switch during server commit with a matching fingerprint');

await switchTo(bob);
const revokeItem = await capture();
drop = true;
await assert.rejects(restarted.confirm(bob.id, revokeItem.id, form(revokeItem, bob, shared)), { code: 'uncertain' });
const beforeRevoke = await readExpenses(alice.client, shared);
check(await alice.client.rpc('remove_member', { p_space_id: shared, p_user_id: bob.id }));
await assert.rejects(restarted.retry(bob.id, revokeItem.id), { code: 'MM002' });
await assert.rejects(restarted.confirm(bob.id, revokeItem.id, form(revokeItem, bob, bob.personal)), { code: 'pending' });
assert.deepEqual(await readExpenses(alice.client, shared), beforeRevoke);
assert.deepEqual(await readExpenses(bob.client, bob.personal), []);
const bobQueue = JSON.parse(queues.get(`expense.inbox.v3.${bob.id}`));
assert.equal(bobQueue.items.find((item) => item.id === revokeItem.id).submission.spaceId, shared);
console.log('PASS: membership revocation preserves the original pending request and forbids rerouting it');
