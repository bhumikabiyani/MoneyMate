import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { expenseFields, parsePaise, settlementFields } from '../src/services/financialInputs.ts';
import { createFinancialMutations } from '../src/services/financialMutations.ts';
import { createChunkedSecureStorage } from '../src/services/secureSessionStorage.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';
import { createExpenseEditorIntent } from '../src/screens/spaces/expenseEditorIntent.ts';

const actor = 'alice';
const space = 'space1';
const destination = { accountId: actor, spaceId: space };
const date = new Date('2027-01-01T00:00:00.000Z');
const all = { active: [actor, 'bob', 'carol'], categories: [{ id: 'food' }] };
const form = { title: 'Groceries', amount: '0.05', categoryId: 'food', payer: actor, date, notes: '',
  shares: all.active.map((id) => ({ id, amount: '' })), equal: true };
const fields = expenseFields(form, all);
const settlement = settlementFields({ from: actor, to: 'bob', amount: '.01', date, note: '' }, all.active);

function harness() {
  const rows = new Map();
  const storage = {
    async getItem(key) { return rows.get(key) ?? null; },
    async setItem(key, value) { rows.set(key, value); },
    async removeItem(key) { rows.delete(key); },
  };
  const stub = { account: actor, epoch: 1, respond: success, rows, storage, calls: [], requests: [] };
  const client = {
    auth: { async getSession() {
      return { data: { session: { user: { id: stub.account }, access_token: `token-${stub.account}` } }, error: null };
    } },
    rpc(method, args) { stub.requests.push(method); return query(method, args); },
    from(table) { stub.requests.push(table); return query(table, {}); },
  };
  function query(method, args) {
    let header;
    return {
      setHeader(key, value) { if (key === 'Authorization') header = value; return this; },
      eq(column, value) { (stub.filters ??= []).push([method, column, value]); return this; }, select() { return this; }, delete() { return this; },
      abortSignal() { return this; }, maybeSingle() { return this; }, overrideTypes() { return this; },
      insert(row) { args = row; return this; }, upsert(row) { args = row; return this; }, single() { return this; },
      then(resolve, reject) {
        stub.calls.push({ method, args, header });
        return Promise.resolve().then(() => stub.respond(method, args)).then(resolve, reject);
      },
    };
  }
  function success(_, args) {
    return { status: 200, error: null, data: { id: 'row', created_by: actor, space_id: space, client_request_id: args.p_client_request_id } };
  }
  return { ...stub, stub, success,
    create: () => createFinancialMutations(client, (id) => stub.account === id ? stub.epoch : null, storage, randomUUID) };
}

test('equal splits assign the full remainder to the payer and custom splits add exactly', () => {
  assert.deepEqual(fields.p_splits.map((row) => row.amount_owed), [0.03, 0.01, 0.01]);
  const custom = expenseFields({ ...form, equal: false, shares: [
    { id: actor, amount: '0.00' }, { id: 'carol', amount: '0.05' },
  ] }, all);
  assert.deepEqual(custom.p_splits.map((row) => row.amount_owed), [0, 0.05]);
  assert.throws(() => expenseFields({ ...form, shares: form.shares.slice(1) }, all), /remaining paise/);
  assert.throws(() => expenseFields({ ...form, equal: false, shares: [{ id: actor, amount: '0.04' }] }, all), /add up/);
});

test('personal expense has one full share and decimal amounts are bounded', () => {
  assert.deepEqual(expenseFields({ ...form, payer: 'bob' }, { ...all, personalOwner: actor }).p_splits,
    [{ user_id: actor, amount_owed: 0.05 }]);
  assert.equal(parsePaise('9999999999.99'), 999999999999n);
  for (const invalid of ['10000000000', '1e1', '1.001', '-1', '', '0', 'NaN']) assert.throws(() => parsePaise(invalid));
  assert.throws(() => expenseFields({ ...form, categoryId: 'other-space' }, all), /category/);
  assert.throws(() => expenseFields({ ...form, shares: [...form.shares, { id: 'former', amount: '' }] }, all), /active/);
  assert.throws(() => settlementFields({ from: actor, to: actor, amount: '10', date, note: '' }, all.active), /different/);
});

test('create persists the original payload before sending and blocks duplicate taps', async () => {
  const fake = harness();
  const writer = fake.create();
  fake.stub.respond = (method, args) => {
    // The pending-space index (#15) is written first; the request is the financial.v1 record.
    assert.deepEqual(JSON.parse(fake.rows.get(`financial.index.v1.${actor}`)), [space]);
    const entry = JSON.parse([...fake.rows].find(([key]) => key.startsWith('financial.v1.'))[1]);
    assert.equal(entry.requestId, args.p_client_request_id);
    assert.deepEqual(entry.fields.p_splits, fields.p_splits);
    assert.equal(entry.accountId, actor);
    assert.equal(entry.spaceId, space);
    assert.equal(method, 'create_expense');
    return fake.success(method, args);
  };
  const first = writer.createExpense(destination, fields);
  await assert.rejects(writer.createExpense(destination, fields), { code: 'duplicate' });
  await first;
  assert.match(fake.calls[0].args.p_client_request_id, /^[0-9a-f-]{36}$/);
  assert.equal(fake.calls[0].header, 'Bearer token-alice');
  assert.deepEqual(await writer.pending(destination), []);
});

test('a restarted writer replays the same request, ignores changed input, and stops on MM016', async () => {
  const fake = harness();
  fake.stub.respond = () => { throw new Error('response lost'); };
  await assert.rejects(fake.create().createSettlement(destination, settlement), { code: 'uncertain' });
  const fresh = fake.create();
  assert.deepEqual(await fresh.pending(destination), ['settlement']);
  await assert.rejects(fresh.createSettlement(destination, { ...settlement, p_amount: 2 }), { code: 'pending' });
  fake.stub.respond = () => ({ data: null, error: { code: 'MM016' }, status: 400 });
  await assert.rejects(fresh.retry(destination, 'settlement'), { code: 'MM016' });
  assert.deepEqual(fake.calls[0], fake.calls[1]);
  assert.deepEqual(await fresh.pending(destination), []);
});

test('a settlement carries the payer balance and stops on MM017 with a clear message (#41)', async () => {
  const seen = settlementFields({ from: 'bob', to: actor, amount: '10', date, note: '' }, all.active, -10);
  assert.equal(seen.p_expected_balance, -10);
  assert.equal('p_expected_balance' in settlement, false, 'no balance on screen sends none');
  const fake = harness();
  const writer = fake.create();
  fake.stub.respond = () => ({ data: null, error: { code: 'MM017' }, status: 400 });
  await assert.rejects(writer.createSettlement(destination, seen), (error) => {
    assert.equal(error.code, 'MM017');
    assert.match(error.message, /balance changed/i);
    return true;
  });
  assert.equal(fake.calls[0].args.p_expected_balance, -10);
  // Refused for good: nothing is left to retry, so the old amount can't be sent again.
  assert.deepEqual(await writer.pending(destination), []);
});

test('account switches discard stale results and keep the submitted request with its original account', async () => {
  const fake = harness();
  const writer = fake.create();
  const other = { ...destination, accountId: 'bob' };
  fake.stub.respond = (method, args) => {
    fake.stub.account = 'bob';
    fake.stub.epoch++;
    return fake.success(method, args);
  };
  await assert.rejects(writer.createExpense(destination, fields), SpaceAccessError);
  assert.deepEqual(await writer.pending(other), []);
  await assert.rejects(writer.retry(destination, 'expense'), SpaceAccessError);
  fake.stub.account = actor;
  fake.stub.epoch++;
  assert.deepEqual(await writer.pending(destination), ['expense']);
  fake.stub.respond = fake.success;
  await writer.retry(destination, 'expense');
  assert.deepEqual(fake.calls[0], fake.calls[1]);
});

const baseline = {
  id: 'row', space_id: space, amount: fields.p_amount, title: 'Before editing', category_id: fields.p_category_id,
  paid_by: actor, date: fields.p_date, notes: null, updated_at: date.toISOString(), expense_splits: fields.p_splits,
};

test('every financial writer rejects invalid amounts before opening a database request or persisting a draft', async () => {
  const fake = harness();
  const writer = fake.create();
  for (const amount of [-24.99, -100, 0, 24.999, 1e-7, 10_000_000_000, NaN, Infinity]) {
    const expense = { ...fields, p_amount: amount };
    await assert.rejects(writer.createExpense(destination, expense), { code: 'MM010' });
    await assert.rejects(writer.editExpense(destination, baseline, expense), { code: 'MM010' });
    await assert.rejects(writer.sendInboxExpense({ ...destination, requestId: 'request', fields: expense }, () => {}),
      { code: 'MM010' });
    await assert.rejects(writer.createSettlement(destination, { ...settlement, p_amount: amount }), { code: 'MM010' });
    await assert.rejects(writer.saveBudget(actor, 'food', amount), { code: 'MM010' });
    await assert.rejects(writer.addSaving(actor, { amount_saved: amount }), { code: 'MM010' });
  }
  for (const amount of [-24.99, 0.001, 10_000_000_000]) {
    const expense = { ...fields, p_splits: [{ user_id: actor, amount_owed: amount }] };
    await assert.rejects(writer.createExpense(destination, expense), { code: 'MM011' });
    await assert.rejects(writer.editExpense(destination, baseline, expense), { code: 'MM011' });
    await assert.rejects(writer.sendInboxExpense({ ...destination, requestId: 'request', fields: expense }, () => {}),
      { code: 'MM011' });
  }
  assert.deepEqual(fake.requests, []);
  assert.deepEqual(await writer.pending(destination), []);
});

test('private budget and savings writes keep valid decimal amounts unchanged', async () => {
  const fake = harness();
  const writer = fake.create();
  await writer.saveBudget(actor, 'food', 0.01);
  await writer.addSaving(actor, { category_id: 'food', amount_saved: 24.99, title: 'Synthetic saving' });
  assert.deepEqual(fake.calls.map(({ method, args }) => [method, args.monthly_limit ?? args.amount_saved]),
    [['budgets', 0.01], ['savings', 24.99]]);
});

test('deleting a budget targets only my row and reports success only when that row is gone', async () => {
  const fake = harness();
  const writer = fake.create();
  fake.stub.respond = () => ({ status: 200, error: null, data: [{ id: 'budget1' }] });
  await writer.removeBudget(actor, 'budget1');
  assert.deepEqual(fake.stub.filters, [['budgets', 'user_id', actor], ['budgets', 'id', 'budget1']]);
  assert.equal(fake.calls[0].header, 'Bearer token-alice');
  for (const data of [[], [{ id: 'other' }]]) { // already deleted on another phone, or not mine
    fake.stub.respond = () => ({ status: 200, error: null, data });
    await assert.rejects(writer.removeBudget(actor, 'budget1'), { code: 'not_confirmed' });
  }
  fake.stub.respond = () => ({ status: 503, error: { code: '' }, data: null });
  await assert.rejects(writer.removeBudget(actor, 'budget1'), { code: 'uncertain' });
  fake.stub.account = 'bob';
  await assert.rejects(writer.removeBudget(actor, 'budget1'), SpaceAccessError);
});

test('a malformed saved payment journal is retired without attempting a mutation', async () => {
  const fake = harness();
  const writer = fake.create();
  fake.rows.set('financial.v1.alice.space1.expense', JSON.stringify({
    ...destination, kind: 'expense', requestId: 'request', fields: { ...fields, p_amount: -24.99 },
  }));
  await assert.rejects(writer.retry(destination, 'expense'), { code: 'MM010' });
  assert.deepEqual(fake.requests, []);
  assert.deepEqual(await writer.pending(destination), []);
});

test('an uncertain edit checks the saved state and never transmits an already-applied edit again', async () => {
  const fake = harness();
  let row = baseline;
  fake.stub.respond = (method) => {
    if (method === 'expenses') return { status: 200, error: null, data: row };
    row = { ...baseline, title: fields.p_title, updated_at: '2027-01-02T00:00:00Z' };
    throw new Error('response lost');
  };
  await assert.rejects(fake.create().editExpense(destination, baseline, fields), { code: 'uncertain' });
  await fake.create().retry(destination, 'edit');
  assert.deepEqual(fake.calls.map((call) => call.method), ['expenses', 'update_expense', 'expenses']);
});

test('changed expense revisions stop a retry instead of overwriting a newer edit', async () => {
  const fake = harness();
  fake.stub.respond = (method) => {
    if (method === 'expenses') return { status: 200, error: null, data: baseline };
    throw new Error('response lost');
  };
  await assert.rejects(fake.create().editExpense(destination, baseline, fields), { code: 'uncertain' });
  fake.stub.respond = () => ({ status: 200, error: null, data: { ...baseline, updated_at: '2027-01-02T00:00:00Z' } });
  await assert.rejects(fake.create().retry(destination, 'edit'), { code: 'edit_conflict' });
  assert.deepEqual(await fake.create().pending(destination), []);
  assert.equal(fake.calls.filter((call) => call.method === 'update_expense').length, 1);
});

test('an edit sends the version it was made from, and a newer save on the server stops it (#42)', async () => {
  const fake = harness();
  // The pre-check still sees the old version: the other save lands between it and the update.
  fake.stub.respond = (method) => method === 'expenses'
    ? { status: 200, error: null, data: baseline }
    : { status: 400, error: { code: 'MM018' }, data: null };
  await assert.rejects(fake.create().editExpense(destination, baseline, fields), (error) => {
    assert.equal(error.code, 'MM018');
    assert.match(error.message, /has changed/);
    return true;
  });
  const update = fake.calls.find((call) => call.method === 'update_expense');
  assert.equal(update.args.p_expected_updated_at, baseline.updated_at);
  // Nothing is kept to retry, so the stale fields are never sent again.
  assert.deepEqual(await fake.create().pending(destination), []);
});

test('delete succeeds only when the requested ID is returned', async () => {
  const fake = harness();
  for (const data of [[], [{ id: 'other' }]]) {
    fake.stub.respond = () => ({ status: 200, error: null, data });
    await assert.rejects(fake.create().remove(destination, 'settlements', 'row'), { code: 'not_confirmed' });
  }
  fake.stub.respond = () => ({ status: 200, error: null, data: [{ id: 'row' }] });
  await fake.create().remove(destination, 'settlements', 'row');
});

test('a secure read failure cannot erase a pending key or allow a replacement submission', async () => {
  const values = new Map();
  let readable = true;
  const storage = createChunkedSecureStorage({
    async getItem(key) { if (!readable) throw new Error('keystore busy'); return values.get(key) ?? null; },
    async setItem(key, value) { values.set(key, value); },
    async deleteItem(key) { values.delete(key); },
  }, { preserveUnreadable: true });
  await storage.setItem('pending', 'a stored expense');
  readable = false;
  await assert.rejects(storage.getItem('pending'), /Secure data could not be read/);
  readable = true;
  assert.equal(await storage.getItem('pending'), 'a stored expense');
});

test('recovery retires an edit of a deleted row only when the account still has space access', async () => {
  const fake = harness();
  fake.stub.respond = (method) => {
    if (method === 'expenses') return { status: 200, error: null, data: baseline };
    throw new Error('response lost');
  };
  await assert.rejects(fake.create().editExpense(destination, baseline, fields), { code: 'uncertain' });
  fake.stub.respond = () => ({ status: 200, error: null, data: null });
  await assert.rejects(fake.create().retry(destination, 'edit'), { code: 'MM002' });
  assert.deepEqual(await fake.create().pending(destination), ['edit']);
  fake.stub.respond = (method) => ({
    status: 200, error: null, data: method === 'space_members' ? { user_id: actor } : null,
  });
  await assert.rejects(fake.create().retry(destination, 'edit'), { code: 'edit_removed' });
  assert.deepEqual(await fake.create().pending(destination), []);
});

test('a rejected, reconciled edit releases the space edit slot without retiring a create on a role error', async () => {
  const fake = harness();
  const other = { ...baseline, created_by: 'bob' };
  fake.stub.respond = (method) => {
    if (method === 'expenses') return { status: 200, error: null, data: other };
    throw new Error('response lost before the write');
  };
  const writer = fake.create();
  await assert.rejects(writer.editExpense(destination, other, fields), { code: 'uncertain' });
  await assert.rejects(writer.createExpense(destination, fields), { code: 'uncertain' });

  const restarted = fake.create();
  fake.stub.respond = (method) => method === 'expenses'
    ? { status: 200, error: null, data: other }
    : { status: 403, error: { code: 'MM003' }, data: null };
  await assert.rejects(restarted.retry(destination, 'edit'), { code: 'MM003' });
  await assert.rejects(restarted.retry(destination, 'expense'), { code: 'MM003' });
  assert.deepEqual(await restarted.pending(destination), ['expense']);

  const own = { ...baseline, id: 'own', created_by: actor };
  fake.stub.respond = (method) => ({ status: 200, error: null, data: method === 'expenses' ? own : {
    ...own, title: fields.p_title,
  } });
  await fake.create().editExpense(destination, own, fields);
  assert.deepEqual(await fake.create().pending(destination), ['expense']);
});

test('an invalid existing manifest stops a protected replacement before any chunks are written', async () => {
  const values = new Map();
  const storage = createChunkedSecureStorage({
    async getItem(key) { return values.get(key) ?? null; },
    async setItem(key, value) { values.set(key, value); },
    async deleteItem(key) { values.delete(key); },
  }, { preserveUnreadable: true });
  const original = JSON.stringify({ requestId: randomUUID(), payload: fields });
  await storage.setItem('pending', original);
  const manifest = values.get('pending.m');
  values.set('pending.m', '{"v":1,"slot":"a","n":0}');
  const before = [...values];

  await assert.rejects(storage.setItem('pending', 'receipt'), /Secure data could not be read/);
  assert.deepEqual([...values], before);
  values.set('pending.m', manifest);
  assert.equal(await storage.getItem('pending'), original);
});

test('a slow expense response cannot replace the newer editor or its draft', async () => {
  const intent = createExpenseEditorIntent();
  let finishA;
  let finishB;
  const a = new Promise((resolve) => { finishA = resolve; });
  const b = new Promise((resolve) => { finishB = resolve; });
  let draft;
  const callbacks = {
    isCurrent: () => true,
    show: (expense) => { draft = { id: expense.id, title: expense.title }; },
    fail: () => assert.fail('Unexpected load failure'),
  };
  const openA = intent.open('a', { ...callbacks, read: () => a });
  const openB = intent.open('b', { ...callbacks, read: () => b });
  finishB({ ...baseline, id: 'b' });
  await openB;
  draft.title = 'User draft';
  finishA({ ...baseline, id: 'a' });
  await openA;
  assert.deepEqual(draft, { id: 'b', title: 'User draft' });
});

test('replacing or closing an editor discards pending load errors and successes', async () => {
  const intent = createExpenseEditorIntent();
  let rejectOld;
  let finishClosed;
  const old = new Promise((_, reject) => { rejectOld = reject; });
  const closed = new Promise((resolve) => { finishClosed = resolve; });
  const callbacks = {
    isCurrent: () => true,
    show: () => assert.fail('Stale expense opened'),
    fail: () => assert.fail('Stale error was displayed'),
  };
  const pendingOld = intent.open('a', { ...callbacks, read: () => old });
  const pendingClosed = intent.open('b', { ...callbacks, read: () => closed });
  rejectOld(new Error('Late error for A'));
  await pendingOld;
  intent.cancel();
  finishClosed({ ...baseline, id: 'b' });
  await pendingClosed;
});
