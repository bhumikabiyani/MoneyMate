// Pass a disposable Supabase status JSON document on stdin. Never point this fixture at hosted Supabase.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { createReadDatabase } from '../src/services/db.ts';
import { createScreenReads } from '../src/services/screenData.ts';
import { emptyHistoryFilters } from '../src/services/spaceCalculations.ts';
import { monthRange } from '../src/services/dateRanges.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = JSON.parse(input);
const dbUrl = new URL(DB_URL);
const testPorts = { 'http://127.0.0.1:55321': '55322', 'http://127.0.0.1:55421': '55422', 'http://127.0.0.1:55721': '55722' };
if (dbUrl.hostname !== '127.0.0.1' || dbUrl.port !== testPorts[API_URL] || !ANON_KEY || !SERVICE_ROLE_KEY) {
  throw new Error('Expected a disposable Issue #12 localhost stack.');
}

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const fixture = createClient(API_URL, SERVICE_ROLE_KEY, options);
const check = (result) => {
  if (result.error) throw new Error(`Local fixture operation failed: ${result.error.code ?? result.error.name ?? 'unknown'}`);
  return result.data;
};

// The local project intentionally gives the service role no broad Data API grants.
function seed(table, rows) {
  const columns = Object.keys(rows[0]);
  const sqlValue = (value) => value === null ? 'null' : "'" + String(value).replaceAll("'", "''") + "'";
  const values = rows.map((row) => '(' + columns.map((column) => sqlValue(row[column])).join(',') + ')');
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
    env: { ...process.env, PGHOST: dbUrl.hostname, PGPORT: dbUrl.port, PGUSER: dbUrl.username,
      PGPASSWORD: decodeURIComponent(dbUrl.password), PGDATABASE: dbUrl.pathname.slice(1) },
    input: 'insert into public.' + table + ' (' + columns.join(',') + ') values ' + values.join(',') + ';',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

async function createAccount(label) {
  const email = `stage1-${label}-${randomUUID()}@example.test`;
  const { properties } = check(await fixture.auth.admin.generateLink({ type: 'magiclink', email }));
  const client = createClient(API_URL, ANON_KEY, options);
  const { session, user } = check(await client.auth.verifyOtp({ type: 'email', token_hash: properties.hashed_token }));
  return { id: user.id, client, session };
}

const alice = await createAccount('alice');
const bob = await createAccount('bob');
const former = await createAccount('former');
const aliceReads = createScreenReads(createReadDatabase(alice.client, (id) => id === alice.id ? 1 : null));
const bobReads = createScreenReads(createReadDatabase(bob.client, (id) => id === bob.id ? 1 : null));
const initial = await aliceReads.workspace(alice.id);
const personal = initial.spaces.find((space) => space.type === 'personal').id;
const other = (await bobReads.workspace(bob.id)).spaces[0].id;
const { id: shared } = check(await alice.client.rpc('create_space', { p_name: 'Synthetic read test', p_kind: 'family' }));
seed('space_members', [
  { space_id: shared, user_id: bob.id, role: 'member' },
  { space_id: shared, user_id: former.id, role: 'member' },
]);
const range = monthRange(2027, 0);
const before = monthRange(2026, 11);
const at = range.start.toISOString();
const nextBoundary = new Date(range.end.getTime() + 1).toISOString();
const historical = {
  id: randomUUID(), space_id: shared, created_by: alice.id, paid_by: alice.id,
  title: 'Historical sample', amount: 0.31, category_id: 'food', date: at, client_request_id: randomUUID(),
};
const nextMonth = {
  ...historical, id: randomUUID(), space_id: personal, date: nextBoundary, title: 'Next month', amount: 50, client_request_id: randomUUID(),
};
const privateExpense = {
  ...historical, id: randomUUID(), space_id: other, created_by: bob.id, paid_by: bob.id,
  title: 'Private sample', amount: 99, client_request_id: randomUUID(),
};
seed('expenses', [historical, nextMonth, privateExpense]);
seed('expense_splits', [
  { space_id: shared, expense_id: historical.id, user_id: alice.id, amount_owed: 0.11 },
  { space_id: shared, expense_id: historical.id, user_id: bob.id, amount_owed: 0.07 },
  { space_id: shared, expense_id: historical.id, user_id: former.id, amount_owed: 0.13 },
  { space_id: personal, expense_id: nextMonth.id, user_id: alice.id, amount_owed: 50 },
  { space_id: other, expense_id: privateExpense.id, user_id: bob.id, amount_owed: 99 },
]);
check(await former.client.rpc('leave_space', { p_space_id: shared }));

const bulk = Array.from({ length: 1003 }, (_, i) => ({
  ...historical, id: randomUUID(), space_id: personal, amount: 0.01, title: `Synthetic bulk ${i}`,
  date: new Date(range.end.getTime() - i * 10_000).toISOString(), client_request_id: randomUUID(),
}));
for (let i = 0; i < bulk.length; i += 100) {
  const part = bulk.slice(i, i + 100);
  seed('expenses', part);
  seed('expense_splits', part.map((expense) => ({
    space_id: personal, expense_id: expense.id, user_id: alice.id, amount_owed: 0.01,
  })));
}
seed('savings', [
  { user_id: alice.id, category_id: 'food', title: 'Synthetic saving', amount_saved: 0.21, date: at },
  { user_id: bob.id, category_id: 'food', title: 'Synthetic separate saving', amount_saved: 100, date: at },
]);
seed('budgets', [
  { user_id: alice.id, category_id: 'food', monthly_limit: 200 },
  { user_id: bob.id, category_id: 'food', monthly_limit: 900 },
]);
seed('categories', [
  { id: `synthetic-shared-${randomUUID()}`, space_id: shared, name: 'Stage one shared', icon: '🏷️', created_by: alice.id },
  { id: `synthetic-private-${randomUUID()}`, space_id: other, name: 'Stage one private', icon: '🏷️', created_by: bob.id },
]);

const metadata = await aliceReads.workspace(alice.id);
assert.deepEqual(new Set(metadata.spaces.map((space) => space.id)), new Set([personal, shared]));
assert.ok(metadata.memberships.some((row) => row.user_id === former.id && row.status === 'left'));
assert.ok(metadata.categories.some((row) => row.space_id === shared));
assert.ok(metadata.categories.every((row) => row.space_id !== other));
await assert.rejects(aliceReads.details(alice.id, other), SpaceAccessError);
assert.deepEqual(check(await alice.client.from('expenses').select('id').eq('space_id', other)), []);
console.log('PASS: active spaces, authorized profiles/categories, and direct cross-space RLS denial');

const detail = await aliceReads.details(alice.id, shared);
assert.equal(detail.balances.find((row) => row.user_id === former.id).net_balance, -0.13);
assert.deepEqual(detail.history.rows.map((row) => row.row.id), [historical.id]);
const dash = await aliceReads.dashboard(alice.id, 2027, 0);
assert.equal(dash.spend, 10.14);
assert.equal(dash.saved, 0.21);
const budget = await aliceReads.budgets(alice.id, 2027, 0);
assert.deepEqual(budget.budgets.map((row) => row.monthly_limit), [200]);
assert.equal(budget.spend.get('food'), 10.14);
assert.equal((await bobReads.budgets(bob.id, 2027, 0)).budgets[0].monthly_limit, 900);
const analytics = await aliceReads.analytics(alice.id, personal, range, before, () => 'blue');
assert.equal(analytics.totalSpend, 10.03);
assert.equal(analytics.prevMonthSpend, 0);
console.log('PASS: former-member balances, date boundaries, exact paise, and savings/budget isolation');

let pagination = null;
const history = [];
do {
  const page = await aliceReads.history(alice.id, personal, { ...emptyHistoryFilters, search: 'Synthetic' }, pagination);
  assert.ok(page.rows.length <= 40);
  history.push(...page.rows.map(({ row }) => row.id));
  pagination = page.next;
} while (pagination);
assert.equal(history.length, 1003);
assert.equal(new Set(history).size, 1003);
console.log('PASS: 1,003 matching History rows with bounded pages and no duplicates');

// Buffer an authenticated response so a real membership change lands during the read.
let held = false;
let seen;
let release;
const arrived = new Promise((resolve) => { seen = resolve; });
const gate = new Promise((resolve) => { release = resolve; });
const delayed = createClient(API_URL, ANON_KEY, { ...options, global: { fetch: async (...args) => {
  const response = await fetch(...args);
  if (!held && String(args[0]).includes('/rest/v1/expenses?')) {
    held = true;
    seen();
    await gate;
  }
  return response;
} } });
check(await delayed.auth.setSession(bob.session));
let generation = 1;
let selected = bob.id;
const delayedReads = createScreenReads(createReadDatabase(delayed, (id) => id === selected ? generation : null));
const revokePending = delayedReads.details(bob.id, shared);
const revoked = assert.rejects(revokePending, SpaceAccessError);
try {
  await arrived;
  check(await alice.client.rpc('remove_member', { p_space_id: shared, p_user_id: bob.id }));
} finally {
  release();
}
await revoked;
assert.deepEqual(check(await bob.client.from('expenses').select('id').eq('space_id', shared)), []);

held = false;
const switchArrived = new Promise((resolve) => { seen = resolve; });
const switchGate = new Promise((resolve) => { release = resolve; });
const switchClient = createClient(API_URL, ANON_KEY, { ...options, global: { fetch: async (...args) => {
  const response = await fetch(...args);
  if (!held && String(args[0]).includes('/rest/v1/expenses?')) {
    held = true;
    seen();
    await switchGate;
  }
  return response;
} } });
check(await switchClient.auth.setSession(bob.session));
const switchReads = createScreenReads(createReadDatabase(switchClient, (id) => id === selected ? generation : null));
const switchPending = assert.rejects(switchReads.details(bob.id, other), SpaceAccessError);
await switchArrived;
selected = alice.id;
generation++;
try {
  check(await switchClient.auth.setSession(alice.session));
  await assert.rejects(switchReads.workspace(bob.id), SpaceAccessError);
} finally {
  release();
}
await switchPending;
assert.ok((await switchReads.workspace(alice.id)).spaces.some((space) => space.id === personal));
console.log('PASS: membership revocation and account switching discard buffered authenticated results');
