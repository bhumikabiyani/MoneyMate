// Faster expense entry (src/services/fastEntry.ts): keypad, quick amounts, category suggestions.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const { amountText, pressKey, quickAmounts, suggestCategory } = await import('../src/services/fastEntry.ts');
const { amountError } = await import('../src/services/financialInputs.ts');

const type = (keys, start = '') => [...keys].reduce((value, key) => pressKey(value, key === '<' ? 'back' : key), start);

describe('amount keypad', () => {
  test('digits, one decimal point, two decimals', () => {
    assert.equal(type('1250'), '1250');
    assert.equal(type('12.5'), '12.5');
    assert.equal(type('12.505'), '12.50', 'a third decimal is ignored');
    assert.equal(type('1..2'), '1.2', 'a second point is ignored');
    assert.equal(type('.5'), '0.5', 'a leading point becomes 0.');
  });

  test('no leading zeros', () => {
    assert.equal(type('007'), '7');
    assert.equal(type('0.07'), '0.07');
  });

  test('delete removes the last character', () => {
    assert.equal(type('12.5<<'), '12');
    assert.equal(type('<'), '');
  });

  test('never more whole digits than the form accepts', () => {
    const big = type('99999999999');
    assert.equal(big.length, 10);
    assert.equal(amountError(big), undefined);
  });

  test('whatever is typed, the form accepts it or asks for a non-zero amount', () => {
    const keys = ['0', '1', '5', '9', '.', 'back'];
    let value = '';
    for (let i = 0; i < 400; i++) {
      value = pressKey(value, keys[(i * 7 + (i >> 3)) % keys.length]);
      const error = amountError(value, true);
      assert.ok(value === '' || error === undefined, `"${value}": ${error}`);
    }
  });

  test('a chip amount is typed without trailing zeros', () => {
    assert.equal(amountText(1200), '1200');
    assert.equal(amountText(12.5), '12.5');
    assert.equal(amountText(0.1 + 0.2), '0.3');
  });
});

describe('quick amounts', () => {
  test('two most recent distinct amounts first, then standard ones, five at most', () => {
    assert.deepEqual(quickAmounts([250, 1222, 250, 600]), [
      { amount: 250, recent: true }, { amount: 1222, recent: true },
      { amount: 100, recent: false }, { amount: 200, recent: false }, { amount: 500, recent: false },
    ]);
  });

  test('a recent amount that is also standard appears once', () => {
    assert.deepEqual(quickAmounts([500]).map(({ amount }) => amount), [500, 100, 200, 1000]);
  });

  test('with nothing recent, the standard chips', () => {
    assert.deepEqual(quickAmounts([]).map(({ amount }) => amount), [100, 200, 500, 1000]);
    assert.deepEqual(quickAmounts([0, -5]).map(({ recent }) => recent), [false, false, false, false]);
  });
});

describe('category from the title', () => {
  const builtIn = ['food', 'online_grocery', 'offline_grocery', 'shopping', 'travel', 'entertainment', 'bills', 'health', 'home', 'other']
    .map((id) => ({ id }));
  const past = [
    { title: 'Netflix', category_id: 'entertainment' },
    { title: 'Office lunch', category_id: 'custom-office' },
    { title: 'Uber to office', category_id: 'travel' },
  ];

  test('a title used before in this space suggests its category', () => {
    assert.deepEqual(suggestCategory('netflix', past, builtIn), { categoryId: 'entertainment', reason: 'history' });
    assert.deepEqual(suggestCategory('Uber t', past, builtIn), { categoryId: 'travel', reason: 'history' });
  });

  test('known words suggest a built-in category', () => {
    assert.equal(suggestCategory('Swiggy dinner', [], builtIn).categoryId, 'food');
    assert.equal(suggestCategory('Blinkit order', [], builtIn).categoryId, 'online_grocery');
    assert.equal(suggestCategory('Cab to airport', [], builtIn).categoryId, 'travel');
    assert.equal(suggestCategory('June rent', [], builtIn).categoryId, 'home');
    assert.equal(suggestCategory('Wifi bill', [], builtIn).categoryId, 'bills');
  });

  test('whole words only, at least three letters, nothing for unknown titles', () => {
    assert.equal(suggestCategory('Ub', [], builtIn), null);
    assert.equal(suggestCategory('Gift for Riya', [], builtIn), null);
    assert.equal(suggestCategory('Autumn plants', [], builtIn), null, '"auto" inside another word');
  });

  test('only categories the form offers', () => {
    assert.equal(suggestCategory('Office lunch', past, builtIn).categoryId, 'food', 'deleted custom category: falls back to words');
    assert.equal(suggestCategory('Swiggy', [], [{ id: 'travel' }]), null);
  });
});
