// What the home-screen widget draws in each state, size and colour scheme.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balanceWidget, pausedWidget } from '../src/widgets/widgetLayouts.tsx';
import { palettes } from '../src/theme/tokens.ts';

const shared = { id: 's-1', type: 'shared', name: 'Goa trip' };
const personal = { id: 's-2', type: 'personal', name: 'Personal' };
const wide = { width: 350, height: 150 };
const compact = { width: 180, height: 150 };

/** Every host element under an element, with function components called like the library does. */
function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  if (Array.isArray(element)) return element.flatMap(nodes);
  if (typeof element.type === 'function') return nodes(element.type(element.props));
  return [element, ...nodes(element.props.children)];
}
const texts = (element) => nodes(element).filter((n) => n.type === 'TextWidget').map((n) => n.props.text);
const text = (element, value) => nodes(element).find((n) => n.props.text === value);
const links = (element) => nodes(element).map((n) => n.props.clickActionData?.uri).filter(Boolean);

test('each state says what it means', () => {
  const draw = (space, balance, size = wide) => texts(balanceWidget({ space, balance }, size).light);
  assert.deepEqual(draw(shared, 1204.5), ['Goa trip', 'Shared space', 'You get back', '₹1,204.50', 'Add expense']);
  assert.deepEqual(draw(shared, -860), ['Goa trip', 'Shared space', 'You owe', '₹860', 'Add expense']);
  assert.deepEqual(draw(shared, 0), ['Goa trip', 'Shared space', 'All settled', 'Add expense']);
  assert.deepEqual(draw(personal, 0), ['Personal', 'Only you', 'Spent something?', 'Add expense']);
  assert.deepEqual(draw(shared, 860, compact), ['Goa trip', 'Shared space', 'You get back', '₹860']);
  assert.deepEqual(texts(pausedWidget(wide).light), ['MoneyMate', 'Open the app to see your spending', 'Open MoneyMate']);
});

test('light and dark use their own palette; owed and owe differ by words and arrow, not only colour', () => {
  for (const scheme of ['light', 'dark']) {
    const owed = balanceWidget({ space: shared, balance: 5 }, wide)[scheme];
    const owe = balanceWidget({ space: shared, balance: -5 }, wide)[scheme];
    assert.equal(nodes(owed)[0].props.style.backgroundColor, palettes[scheme].canvas);
    assert.equal(text(owed, '₹5').props.style.color, palettes[scheme].owed);
    assert.equal(text(owe, '₹5').props.style.color, palettes[scheme].owe);
    const arrow = (tile) => nodes(tile).filter((n) => n.type === 'SvgWidget')[1].props.svg.match(/ d="([^"]+)"/)[1];
    assert.notEqual(arrow(owed), arrow(owe));
  }
});

test('the tile opens its space and the button adds to it, with a spoken name at both sizes', () => {
  for (const size of [wide, compact, undefined]) {
    const tile = balanceWidget({ space: shared, balance: 5 }, size).light;
    assert.deepEqual(links(tile), ['moneymateapp://space/s-1', 'moneymateapp://space/s-1', 'moneymateapp://add-expense?space=s-1']);
    const button = nodes(tile).find((n) => n.props.accessibilityLabel === 'Add expense');
    assert.equal(button.props.style.height, 48);
  }
  assert.equal(nodes(pausedWidget().light)[0].props.clickAction, 'OPEN_APP');
});

test('long amounts shrink to fit instead of being cut off', () => {
  for (const [size, room] of [[wide, 162], [compact, 92]]) {
    for (const balance of [5, 1204.5, 123456.78, 12345678.9]) {
      const amount = nodes(balanceWidget({ space: shared, balance }, size).light).find((n) => n.props.text?.startsWith('₹'));
      assert.equal(amount.props.truncate, undefined);
      assert.ok(amount.props.text.length * amount.props.style.fontSize * 0.62 <= room + 1, `${amount.props.text} at ${size.width}`);
    }
  }
});
