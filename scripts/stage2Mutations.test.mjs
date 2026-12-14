import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { expenseFields, parsePaise, settlementFields } from '../src/services/financialInputs.ts';
import { createFinancialMutations } from '../src/services/financialMutations.ts';
import { createChunkedSecureStorage } from '../src/services/secureSessionStorage.ts';
import { SpaceAccessError } from '../src/services/spaces.ts';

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
  const stub = { account: actor, epoch: 1, respond: success, rows, storage, calls: [] };
  const client = {
    auth: { async getSession() {
      return { data: { session: { user: { id: stub.account }, access_token: `token-${stub.account}` } }, error: null };
    } },
    rpc(method, args) { return query(method, args); },
    from(table) { return query(table, {}); },
  };
  function query(method, args) {
    let header;
    return {
      setHeader(key, value) { if (key === 'Authorization') header = value; return this; },
      eq() { return this; }, select() { return this; }, delete() { return this; },
      abortSignal() { return this; }, maybeSingle() { return this; }, overrideTypes() { return this; },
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
    const entry = JSON.parse([...fake.rows.values()][0]);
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
