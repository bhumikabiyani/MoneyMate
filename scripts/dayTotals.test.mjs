// Totals under Activity's day headers (src/services/dayTotals.ts).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { dayKey, dayTotals } = await import('../src/services/dayTotals.ts');

const at = (day, hour) => new Date(2026, 11, day, hour, 0).toISOString();
const expense = (id, day, hour, amount) => ({ kind: 'expense', row: { id, date: at(day, hour), amount } });
const settlement = (id, day, hour, amount) => ({ kind: 'settlement', row: { id, date: at(day, hour), amount } });
const shown = (item) => item.row.amount;

describe('day totals', () => {
  // Newest first, as Activity lists them.
  const rows = [
    expense('a', 22, 20, 1222), expense('b', 22, 9, 1564),
    settlement('s', 20, 12, 100), expense('c', 20, 8, 0.1), expense('d', 20, 7, 0.2),
    settlement('t', 19, 10, 500),
  ];

  test('each local day sums its expenses in paise', () => {
    const totals = dayTotals(rows, shown, false);
    assert.equal(totals.get(dayKey(at(22, 0))), 2786);
    assert.equal(totals.get(dayKey(at(20, 0))), 0.3, 'no float drift');
  });

  test('settlements are not spending', () => {
    const totals = dayTotals(rows, shown, false);
    assert.equal(totals.get(dayKey(at(19, 0))), 0, 'a day of only settlements totals zero (the header shows none)');
  });

  test('the amount counted is the caller\'s: your share in a shared space', () => {
    const shares = new Map([['a', 611], ['b', 782]]);
    const totals = dayTotals(rows, (item) => shares.get(item.row.id) ?? null, false);
    assert.equal(totals.get(dayKey(at(22, 0))), 1393);
    assert.equal(totals.get(dayKey(at(20, 0))), 0, 'rows without a share are left out');
  });

  test('the last day gets no total while more history is still to load', () => {
    const partial = dayTotals(rows.slice(0, 4), shown, true);
    assert.equal(partial.has(dayKey(at(20, 0))), false, 'day 20 may continue on the next page');
    assert.equal(partial.get(dayKey(at(22, 0))), 2786, 'earlier days are complete');
    assert.equal(dayTotals([], shown, true).size, 0);
  });

  test('day keys follow local midnight, like the header', () => {
    assert.equal(dayKey(new Date(2026, 11, 22, 0, 1).toISOString()), dayKey(new Date(2026, 11, 22, 23, 59).toISOString()));
    assert.notEqual(dayKey(new Date(2026, 11, 22, 23, 59).toISOString()), dayKey(new Date(2026, 11, 23, 0, 1).toISOString()));
  });
});
