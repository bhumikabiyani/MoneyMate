// Run only against the disposable local Stage 2 project. Pass status JSON on stdin.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { createFinancialMutations } from '../src/services/financialMutations.ts';
import { expenseFields, settlementFields } from '../src/services/financialInputs.ts';
import { createReadDatabase } from '../src/services/db.ts';
import { createScreenReads } from '../src/services/screenData.ts';
import { createChunkedSecureStorage } from '../src/services/secureSessionStorage.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = JSON.parse(input);
const dbUrl = new URL(DB_URL);
const testPorts = { 'http://127.0.0.1:55421': '55422', 'http://127.0.0.1:55721': '55722' };
if (dbUrl.hostname !== '127.0.0.1' || dbUrl.port !== testPorts[API_URL] ||
    !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('Expected the isolated Stage 2 stack on localhost.');

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const fixture = createClient(API_URL, SERVICE_ROLE_KEY, options);
const check = (result) => {
  if (result.error) throw new Error(`Local operation failed: ${result.error.code ?? result.error.name ?? 'unknown'}`);
  return result.data;
};
async function createAccount(label) {
  const email = `stage2-${label}-${randomUUID()}@example.test`;
  const { properties } = check(await fixture.auth.admin.generateLink({ type: 'magiclink', email }));
  const client = createClient(API_URL, ANON_KEY, options);
  const { session, user } = check(await client.auth.verifyOtp({ type: 'email', token_hash: properties.hashed_token }));
  return { id: user.id, client, session, generation: (id) => id === user.id ? 1 : null };
}

const alice = await createAccount('alice');
const bob = await createAccount('bob');
const outsider = await createAccount('outsider');
const reads = createScreenReads(createReadDatabase(alice.client, alice.generation));
const bobReads = createScreenReads(createReadDatabase(bob.client, bob.generation));
const personal = (await reads.workspace(alice.id)).spaces.find((space) => space.type === 'personal').id;
const other = (await bobReads.workspace(bob.id)).spaces.find((space) => space.type === 'personal').id;
const { id: shared } = check(await alice.client.rpc('create_space', { p_name: 'Synthetic finance tests', p_kind: 'family' }));

// Membership setup only. Every mutation under test runs as a synthetic user's JWT.
execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
  env: { ...process.env, PGHOST: dbUrl.hostname, PGPORT: dbUrl.port, PGUSER: dbUrl.username,
    PGPASSWORD: decodeURIComponent(dbUrl.password), PGDATABASE: dbUrl.pathname.slice(1) },
  input: `insert into public.space_members (space_id, user_id, role) values ('${shared}', '${bob.id}', 'member');`,
  stdio: ['pipe', 'pipe', 'pipe'],
});

const store = new Map();
const backend = {
  async getItem(key) { return store.get(key) ?? null; },
  async setItem(key, value) { store.set(key, value); },
  async deleteItem(key) { store.delete(key); },
};
const writerFor = (account, client = account.client, generation = account.generation) =>
  createFinancialMutations(client, generation, createChunkedSecureStorage(backend, { preserveUnreadable: true }), randomUUID);
const writer = writerFor(alice);
const bobWriter = writerFor(bob);
const personalTarget = { accountId: alice.id, spaceId: personal };
const sharedTarget = { accountId: alice.id, spaceId: shared };
const bobShared = { accountId: bob.id, spaceId: shared };
const date = new Date('2027-01-12T12:00:00Z');
const settings = { active: [alice.id, bob.id], categories: [{ id: 'food' }] };
const form = { title: 'Equal synthetic split', amount: '12.01', categoryId: 'food', payer: alice.id, date, notes: '',
  shares: settings.active.map((id) => ({ id, amount: '' })), equal: true };
const equal = expenseFields(form, settings);
const custom = expenseFields({ ...form, title: 'Custom synthetic split', equal: false,
  shares: [{ id: alice.id, amount: '10.10' }, { id: bob.id, amount: '1.91' }] }, settings);
const splitMap = (row) => new Map(row.expense_splits.map((split) => [split.user_id, split.amount_owed]));
const list = async (table, space) => check(await alice.client.from(table).select('id,client_request_id').eq('space_id', space));

await writer.createExpense(personalTarget, expenseFields({ ...form, title: 'Personal synthetic', amount: '0.31' },
  { ...settings, active: [alice.id], personalOwner: alice.id }));
const [personalExpense] = await list('expenses', personal);
assert.deepEqual(splitMap(await writer.expense(personalTarget, personalExpense.id)), new Map([[alice.id, 0.31]]));
await writer.createExpense(sharedTarget, equal);
const [sharedExpense] = await list('expenses', shared);
let saved = await writer.expense(sharedTarget, sharedExpense.id);
assert.deepEqual(splitMap(saved), new Map([[alice.id, 6.01], [bob.id, 6]]));
await assert.rejects(bobWriter.editExpense(bobShared, saved, custom), { code: 'MM003' });
await assert.rejects(writer.editExpense(sharedTarget, saved, {
  ...custom, p_splits: [{ user_id: alice.id, amount_owed: 12 }],
}), { code: 'MM011' });
assert.deepEqual(await writer.expense(sharedTarget, sharedExpense.id), saved);
await writer.editExpense(sharedTarget, saved, custom);
saved = await writer.expense(sharedTarget, sharedExpense.id);
assert.equal(saved.title, custom.p_title);
assert.deepEqual(splitMap(saved), new Map([[alice.id, 10.10], [bob.id, 1.91]]));
console.log('PASS: personal and shared expense creation, paise allocation, role denial and atomic edit rollback');

let loseMethod = 'create_expense';
const writeCalls = [];
let failBeforeWrite = false;
const filteredFetch = async (...args) => {
  const method = String(args[0]).split('/rpc/')[1];
  if (['create_expense', 'update_expense', 'create_settlement'].includes(method)) writeCalls.push(method);
  if (method === 'update_expense' && failBeforeWrite) {
    failBeforeWrite = false;
    throw new Error('Simulated disconnect before sending an update');
  }
  const response = await fetch(...args);
  if (method && method === loseMethod && response.ok) {
    loseMethod = null;
    await response.arrayBuffer();
    throw new Error('Simulated lost response');
  }
  return response;
};
const dropping = createClient(API_URL, ANON_KEY, { ...options, global: { fetch: filteredFetch } });
check(await dropping.auth.setSession(alice.session));
const delayedWriter = writerFor(alice, dropping);
const creating = delayedWriter.createExpense(sharedTarget, { ...equal, p_title: 'Lost response' });
const lost = assert.rejects(creating, { code: 'uncertain' });
await assert.rejects(delayedWriter.createExpense(sharedTarget, equal), { code: 'duplicate' });
await lost;
const restart = writerFor(alice, dropping);
assert.deepEqual(await restart.pending(sharedTarget), ['expense']);
const afterCommit = await list('expenses', shared);
assert.equal(afterCommit.length, 2);
await restart.retry(sharedTarget, 'expense');
assert.deepEqual(await list('expenses', shared), afterCommit);
assert.equal(writeCalls.filter((name) => name === 'create_expense').length, 2);

// Independent concurrent clients use the same immutable create payload.
const key = randomUUID();
const payload = { ...equal, p_title: 'Concurrent replay', p_space_id: shared, p_client_request_id: key };
const concurrent = await Promise.all([alice.client.rpc('create_expense', payload), dropping.rpc('create_expense', payload)]);
assert.equal(check(concurrent[0]).id, check(concurrent[1]).id);
assert.equal((await list('expenses', shared)).filter((row) => row.client_request_id === key).length, 1);

loseMethod = 'update_expense';
await assert.rejects(delayedWriter.editExpense(sharedTarget, saved, { ...custom, p_title: 'Edited despite response loss' }), { code: 'uncertain' });
await restart.retry(sharedTarget, 'edit');
assert.equal(writeCalls.filter((name) => name === 'update_expense').length, 1);
saved = await writer.expense(sharedTarget, sharedExpense.id);
assert.equal(saved.title, 'Edited despite response loss');
failBeforeWrite = true;
await assert.rejects(delayedWriter.editExpense(sharedTarget, saved, { ...custom, p_title: 'Retried unsent edit' }), { code: 'uncertain' });
assert.deepEqual(await writer.expense(sharedTarget, sharedExpense.id), saved);
await restart.retry(sharedTarget, 'edit');
assert.equal((await writer.expense(sharedTarget, sharedExpense.id)).title, 'Retried unsent edit');
console.log('PASS: concurrent duplicate protection, lost-response create and edit recovery after writer restart');

const payment = settlementFields({ from: bob.id, to: alice.id, amount: '1.05', date, note: 'Synthetic payment' }, settings.active);
loseMethod = 'create_settlement';
await assert.rejects(delayedWriter.createSettlement(sharedTarget, payment), { code: 'uncertain' });
const [settlement] = await list('settlements', shared);
await restart.retry(sharedTarget, 'settlement');
assert.deepEqual(await list('settlements', shared), [settlement]);
await assert.rejects(bobWriter.remove(bobShared, 'settlements', settlement.id), { code: 'not_confirmed' });
await assert.rejects(bobWriter.remove(bobShared, 'expenses', sharedExpense.id), { code: 'not_confirmed' });
await assert.rejects(writer.createExpense({ accountId: alice.id, spaceId: other }, equal), { code: 'MM002' });
await assert.rejects(writerFor(outsider).createSettlement({ accountId: outsider.id, spaceId: shared }, payment), { code: 'MM002' });

check(await alice.client.from('spaces').update({ archived_at: new Date().toISOString() }).eq('id', shared));
await assert.rejects(writer.createExpense(sharedTarget, equal), { code: 'MM005' });
await assert.rejects(writer.createSettlement(sharedTarget, payment), { code: 'MM005' });
await assert.rejects(writer.remove(sharedTarget, 'expenses', sharedExpense.id), { code: 'not_confirmed' });
check(await alice.client.from('spaces').update({ archived_at: null }).eq('id', shared));
await writer.remove(sharedTarget, 'settlements', settlement.id);
assert.deepEqual(await list('settlements', shared), []);
saved = await writer.expense(sharedTarget, sharedExpense.id);
failBeforeWrite = true;
await assert.rejects(delayedWriter.editExpense(sharedTarget, saved, { ...custom, p_title: 'Pending before removal' }), { code: 'uncertain' });
await writer.remove(sharedTarget, 'expenses', sharedExpense.id);
await assert.rejects(restart.retry(sharedTarget, 'edit'), { code: 'edit_removed' });
assert.deepEqual(check(await alice.client.from('expense_splits').select('expense_id').eq('expense_id', sharedExpense.id)), []);
loseMethod = 'create_expense';
await assert.rejects(delayedWriter.createExpense(sharedTarget, { ...equal, p_title: 'Deleted before retry' }), { code: 'uncertain' });
const deleted = check(await alice.client.from('expenses').select('id').eq('title', 'Deleted before retry').single());
await writer.remove(sharedTarget, 'expenses', deleted.id);
await assert.rejects(restart.retry(sharedTarget, 'expense'), { code: 'MM016' });
assert.deepEqual(await restart.pending(sharedTarget), []);
console.log('PASS: settlements, return-confirmed deletion, split cascade, archives, unauthorized writes and MM016');

await writer.createCategory(sharedTarget, 'Synthetic custom', '🧾');
const category = (await reads.workspace(alice.id)).categories.find((row) => row.name === 'Synthetic custom');
assert.equal(category.space_id, shared);
await writer.createCategory(personalTarget, 'Unused personal', '🏷️');
const unused = (await reads.workspace(alice.id)).categories.find((row) => row.name === 'Unused personal');
await writer.remove(personalTarget, 'categories', unused.id);
assert.ok(!(await reads.workspace(alice.id)).categories.some((row) => row.id === unused.id));

await writer.addSaving(alice.id, { category_id: category.id, amount_saved: 0.21, title: 'Alice synthetic saving', date: date.toISOString() });
await bobWriter.addSaving(bob.id, { category_id: 'food', amount_saved: 5, title: 'Bob synthetic saving', date: date.toISOString() });
await writer.saveBudget(alice.id, category.id, 20);
await writer.saveBudget(alice.id, category.id, 30);
await bobWriter.saveBudget(bob.id, 'food', 200);
assert.deepEqual((await reads.savings(alice.id)).savings.map((row) => row.amount_saved), [0.21]);
assert.deepEqual((await bobReads.savings(bob.id)).savings.map((row) => row.amount_saved), [5]);
assert.deepEqual((await reads.budgets(alice.id, 2027, 0)).budgets.map((row) => row.monthly_limit), [30]);
assert.deepEqual((await bobReads.budgets(bob.id, 2027, 0)).budgets.map((row) => row.monthly_limit), [200]);
assert.deepEqual(check(await bob.client.from('savings').select('id').eq('user_id', alice.id)), []);
await assert.rejects(writer.remove(sharedTarget, 'categories', category.id), { code: '23503' });
const denied = await bob.client.from('budgets').upsert({ user_id: alice.id, category_id: category.id, monthly_limit: 90 },
  { onConflict: 'user_id,category_id' });
assert.equal(denied.error?.code, '42501');
console.log('PASS: custom category scope and deletion constraints, private v2 savings, budget upserts and RLS isolation');

// Hold the real server response while the session and account generation change.
let selected = alice.id;
let generation = 1;
let release;
let arrived;
const held = new Promise((resolve) => { arrived = resolve; });
const gate = new Promise((resolve) => { release = resolve; });
const switching = createClient(API_URL, ANON_KEY, { ...options, global: { fetch: async (...args) => {
  const response = await fetch(...args);
  if (String(args[0]).includes('/rpc/create_expense')) { arrived(); await gate; }
  return response;
} } });
check(await switching.auth.setSession(alice.session));
const switchWriter = writerFor(alice, switching, (id) => id === selected ? generation : null);
const switched = assert.rejects(switchWriter.createExpense(sharedTarget, { ...equal, p_title: 'Account switch' }), SpaceAccessError);
await held;
try {
  selected = bob.id;
  generation++;
  check(await switching.auth.setSession(bob.session));
  assert.deepEqual(await switchWriter.pending(bobShared), []);
} finally { release(); }
await switched;
assert.deepEqual(await writer.pending(sharedTarget), ['expense']);
const count = (await list('expenses', shared)).length;
await writer.retry(sharedTarget, 'expense');
assert.equal((await list('expenses', shared)).length, count);

// A demoted admin cannot replay an unapplied edit of someone else's expense.
check(await alice.client.rpc('change_role', { p_space_id: shared, p_user_id: bob.id, p_role: 'admin' }));
await writer.createExpense(sharedTarget, { ...equal, p_title: 'Role downgrade baseline' });
await bobWriter.createExpense(bobShared, { ...equal, p_title: 'Member-owned expense', p_paid_by: bob.id });
const roleRows = check(await alice.client.from('expenses').select('id,title').eq('space_id', shared)
  .in('title', ['Role downgrade baseline', 'Member-owned expense']));
const original = await writer.expense(sharedTarget, roleRows.find((row) => row.title === 'Role downgrade baseline').id);
const own = await bobWriter.expense(bobShared, roleRows.find((row) => row.title === 'Member-owned expense').id);
const bobDropping = createClient(API_URL, ANON_KEY, { ...options, global: { fetch: filteredFetch } });
check(await bobDropping.auth.setSession(bob.session));
failBeforeWrite = true;
await assert.rejects(writerFor(bob, bobDropping).editExpense(bobShared, original, {
  ...equal, p_title: 'Unsent admin edit',
}), { code: 'uncertain' });
check(await alice.client.rpc('change_role', { p_space_id: shared, p_user_id: bob.id, p_role: 'member' }));
assert.deepEqual(await writer.expense(sharedTarget, original.id), original);
await assert.rejects(writerFor(bob).retry(bobShared, 'edit'), { code: 'MM003' });
assert.deepEqual(await writerFor(bob).pending(bobShared), []);
assert.deepEqual(await writer.expense(sharedTarget, original.id), original);
await writerFor(bob).editExpense(bobShared, own, {
  ...equal, p_paid_by: bob.id, p_title: 'Member edited their own expense',
});
assert.equal((await bobWriter.expense(bobShared, own.id)).title, 'Member edited their own expense');
console.log('PASS: a role rejection retires the unchanged pending edit and the member can edit their own expense');

check(await alice.client.rpc('remove_member', { p_space_id: shared, p_user_id: bob.id }));
await assert.rejects(bobWriter.createSettlement(bobShared, payment), { code: 'MM002' });
await assert.rejects(bobReads.details(bob.id, shared), SpaceAccessError);
assert.ok((await reads.details(alice.id, shared)).balances.some((row) => row.user_id === bob.id));
console.log('PASS: account switching during a server commit, draft isolation, revocation and former-member reads');
