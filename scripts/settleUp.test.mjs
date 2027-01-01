// The "all square" moment after a settlement (src/services/settleUp.ts).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { settledOutcome } = await import('../src/services/settleUp.ts');

const me = 'asha';
const names = { asha: 'Asha', ben: 'Ben', chen: 'Chen' };
const nameOf = (id) => names[id];
const pay = (from, to, amount) => ({ p_paid_by: from, p_paid_to: to, p_amount: amount });

describe('settled up', () => {
  test('paying the whole of the only debt makes the space all square', () => {
    const outcome = settledOutcome([{ from: 'ben', to: me, amount: 2428.25 }], pay('ben', me, 2428.25), me, 'Flat 4B', nameOf);
    assert.deepEqual(outcome, { title: 'Flat 4B is all square', subtitle: 'Nobody owes anybody here' });
  });

  test('clearing one of several debts names the pair', () => {
    const debts = [{ from: me, to: 'ben', amount: 300 }, { from: 'chen', to: 'ben', amount: 120 }];
    assert.deepEqual(settledOutcome(debts, pay(me, 'ben', 300), me, 'Trip', nameOf),
      { title: 'Settled up', subtitle: 'You and Ben are all square' });
    assert.equal(settledOutcome(debts, pay('chen', 'ben', 120), me, 'Trip', nameOf).subtitle, 'Chen and Ben are all square');
  });

  test('a part payment, the wrong direction or an unknown pair is not a celebration', () => {
    const debts = [{ from: 'ben', to: me, amount: 2428.25 }];
    assert.equal(settledOutcome(debts, pay('ben', me, 2000), me, 'Flat 4B', nameOf), null, 'part payment');
    assert.equal(settledOutcome(debts, pay('ben', me, 2428.24), me, 'Flat 4B', nameOf), null, 'a paisa short');
    assert.equal(settledOutcome(debts, pay(me, 'ben', 2428.25), me, 'Flat 4B', nameOf), null, 'wrong direction');
    assert.equal(settledOutcome([], pay('ben', me, 10), me, 'Flat 4B', nameOf), null, 'nothing owed');
  });

  test('amounts compare in paise', () => {
    const debts = [{ from: 'ben', to: me, amount: 0.1 + 0.2 }];
    assert.ok(settledOutcome(debts, pay('ben', me, 0.3), me, 'Flat 4B', nameOf));
  });
});
