import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import React from 'react';
import ts from 'typescript';
import * as financialInputs from '../src/services/financialInputs.ts';
import * as splitFill from '../src/services/splitFill.ts';
import * as fastEntry from '../src/services/fastEntry.ts';
import * as money from '../src/services/money.ts';
import * as dateRanges from '../src/services/dateRanges.ts';
import * as categoryNames from '../src/utils/categoryNames.ts';
import * as tokens from '../src/theme/tokens.ts';

const invalidAmounts = [
  '-24.99', '-100', '0', '0.00', '24.999', '', '   ', '24..99',
  'abc', '2e3', '  -24.99\n', '10000000000', '999999999999999999999999999999.99',
];
const validAmounts = [['0.01', 0.01], ['24.99', 24.99], ['.01', 0.01], ['24.', 24],
  ['9999999999.99', 9999999999.99]];
const category = { id: 'food', name: 'Food', icon: '🍽️' };
const people = [{ id: 'me', name: 'Me' }, { id: 'peer', name: 'Peer' }];
const baseline = {
  title: 'Synthetic expense', amount: 24.99, category_id: 'food', paid_by: 'me',
  date: '2026-12-01T00:00:00.000Z', notes: null, expense_splits: [{ user_id: 'me', amount_owed: 24.99 }],
};

const factories = new Map();

function loadScreen(relativePath, modules) {
  if (!factories.has(relativePath)) {
    const { outputText } = ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
    });
    factories.set(relativePath, new Function('require', 'module', 'exports', outputText));
  }
  const module = { exports: {} };
  function require(name) {
    assert.ok(Object.hasOwn(modules, name), `Provide a test dependency for ${name}`);
    return modules[name];
  }
  factories.get(relativePath)(require, module, module.exports);
  return module.exports;
}

function find(root, type, props = {}) {
  function scan(node) {
    if (Array.isArray(node)) {
      for (const element of node) {
        const found = scan(element);
        if (found) return found;
      }
    } else if (React.isValidElement(node)) {
      if (node.type === type && Object.entries(props).every(([key, value]) => node.props[key] === value)) return node;
      return scan(node.props.children) ?? scan(node.props.footer);
    }
  }
  const node = scan(root);
  assert.ok(node, `Expected ${type} ${JSON.stringify(props)} in the form`);
  return node.props;
}

// Render the actual screen and input functions with host components represented as
// element names. Follow their real callbacks and preserve state between renders.
function fixture(kind) {
  const state = [];
  const writes = [];
  let hook = 0;
  let runEffects = false;
  const react = {
    ...React,
    useState(initial) {
      const index = hook++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next; }];
    },
    useEffect(effect) { if (runEffects) effect(); },
    useCallback: (callback) => callback,
    useMemo: (fn) => fn(),
  };
  const writer = {
    saveBudget(_account, _category, value) { writes.push(value); },
    addSaving(_account, saving) { writes.push(saving.amount_saved); },
  };
  const native = Object.fromEntries(['Text', 'View', 'TextInput', 'TouchableOpacity', 'ScrollView'].map((name) => [name, name]));
  const shared = { react, 'react-native': native, './ui/Text': { Text: 'Text' }, '../theme/tokens': tokens, '../services/fastEntry': fastEntry,
    '../theme/ThemeProvider': { useTheme: () => ({ scheme: 'light', colors: tokens.palettes.light }) } };
  const { AmountInput } = loadScreen('../src/components/AmountInput.tsx', shared);
  for (const [name, module] of Object.entries({ AmountInput, Card: 'Card', Button: 'Button', Input: 'Input',
    DatePicker: 'DatePicker', CategorySelector: 'CategorySelector', Modal: 'Modal', Avatar: 'Avatar', NewCategory: 'NewCategory',
    AmountKeypad: 'AmountKeypad' })) {
    for (const prefix of ['../../components/', '../components/']) {
      shared[prefix + name] = { [name]: module };
    }
  }
  const ui = (prefix) => ({
    ...Object.fromEntries(['Chip', 'Icon', 'Segmented', 'Text', 'EmptyState', 'PressableScale'].map((name) => [prefix + name, { [name]: name }])),
    [`${prefix}ListRow`]: { ListRow: 'ListRow', Tile: 'Tile' },
    [`${prefix}MoneyText`]: { MoneyText: 'MoneyText', formatInr: String },
    [`${prefix}Progress`]: { ProgressBar: 'ProgressBar', ProgressRing: 'ProgressRing' },
  });
  Object.assign(shared, ui('../../components/ui/'));
  shared['lucide-react-native'] = new Proxy({}, { get: (_, name) => name });
  // List rows rise in on device; here an Animated.View is a plain host element.
  shared['react-native-reanimated'] = { __esModule: true, default: { View: 'Animated.View' } };
  for (const prefix of ['../components/ui/', '../../components/ui/']) shared[`${prefix}stagger`] = { staggerEntering: () => undefined };
  shared['../../services/financialInputs'] = financialInputs;
  shared['../../services/splitFill'] = splitFill;
  shared['../../services/fastEntry'] = fastEntry;
  shared['../services/financialInputs'] = financialInputs;
  const render = (component, props) => {
    hook = 0;
    return component(props);
  };
  function setAmount(root, label, value) {
    const props = find(root, AmountInput, { label });
    find(AmountInput(props), 'TextInput').onChangeText(value);
  }
  if (kind === 'budget' || kind === 'saving') {
    const modules = {
      ...shared,
      'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
      '../services/money': money,
      '../services/dateRanges': dateRanges,
      '../services/spaceCalculations': { spendByCategory: () => new Map() },
      './spaces/SpaceWorkspace': { useSpaces: () => ({
        accountId: 'me', index: { categories: new Map([[category.id, category]]) }, reads: {},
        canWriteFinancial: true, financialRevision: () => 0, writeFinancial: (_area, _space, run) => run(writer),
      }) },
      './spaces/SpaceControls': { SpaceLoadContent: 'SpaceLoadContent', formatTransactionDate: String },
      '../utils/categoryNames': categoryNames,
      ...ui('../components/ui/'),
      './spaces/useSpaceRead': { useSpaceRead: () => ({ view: { kind: 'content' }, data: { categories: [category], savings: [] } }) },
    };
    const component = kind === 'budget'
      ? loadScreen('../src/screens/BudgetsScreen.tsx', modules).BudgetsScreen
      : loadScreen('../src/screens/SavedInsteadScreen.tsx', modules).SavedInsteadScreen;
    const view = () => render(component);
    find(view(), 'Button', { title: kind === 'budget' ? 'New budget' : 'Log a skipped purchase' }).onPress();
    if (kind === 'saving') find(view(), 'Input', { label: 'What did you avoid buying?' }).onChangeText('Synthetic purchase');
    return { view, writes, AmountInput, setAmount, label: kind === 'budget' ? 'Monthly Limit' : 'Amount Saved',
      button: kind === 'budget' ? 'Save Budget' : 'Log Savings' };
  }

  const { ExpenseForm, SettlementForm } = loadScreen('../src/screens/spaces/FinancialForms.tsx', shared);
  if (kind === 'forms') return { ExpenseForm, SettlementForm, AmountInput, render, setAmount, runEffects: () => { runEffects = true; } };
  const personalOwner = kind === 'personal' || kind === 'edit' ? 'me' : undefined;
  const props = { accountId: 'me', personalOwner, people: personalOwner ? people.slice(0, 1) : people,
    categories: [category], onSave: async (fields) => { writes.push(fields.p_amount); },
    ...(kind === 'edit' ? { baseline } : {}),
    ...(kind === 'inbox' ? { detected: { title: 'Synthetic payment', amount: 24.99, date: new Date(), spaceName: 'Synthetic' } } : {}),
  };
  const view = () => render(kind === 'settlement' ? SettlementForm : ExpenseForm, props);
  if (kind === 'personal' || kind === 'shared' || kind === 'split') {
    find(view(), 'Input', { label: 'Title' }).onChangeText('Synthetic expense');
  }
  if (kind === 'split') find(view(), 'Segmented').onChange('custom');
  return { view, writes, AmountInput, setAmount, label: 'Amount',
    button: kind === 'settlement' ? 'Record Settlement' : kind === 'inbox' ? 'Confirm Expense' : 'Save Expense' };
}

function settlementView(debts, balances) {
  const { SettlementForm, render } = fixture('forms');
  const writes = [];
  const props = { accountId: 'me', people, debts, balances, onSave: async (fields) => { writes.push(fields); } };
  return { writes, props, view: () => render(SettlementForm, props) };
}

function expenseWithCategories() {
  const { ExpenseForm, render, setAmount, runEffects } = fixture('forms');
  runEffects();
  const writes = [];
  const created = [];
  const categories = [category, { id: 'fuel', name: 'Fuel', icon: '⛽' }];
  const props = { personalOwner: 'me', people: people.slice(0, 1), categories, onSave: async (fields) => { writes.push(fields); },
    newCategory: { spaceName: 'Home', create: async (name, icon) => { created.push([name, icon]); } } };
  return { writes, created, categories, setAmount, view: () => render(ExpenseForm, props) };
}

for (const kind of ['personal', 'shared', 'edit', 'inbox', 'settlement', 'budget', 'saving']) {
  describe(`${kind} amount entry`, () => {
    for (const raw of invalidAmounts) {
      test(`rejects ${JSON.stringify(raw)} without invoking the write`, async () => {
        const { view, writes, AmountInput, setAmount, label, button } = fixture(kind);
        setAmount(view(), label, raw);
        assert.equal(find(view(), AmountInput, { label }).value, raw);
        assert.ok(find(view(), AmountInput, { label }).error);
        const save = find(view(), 'Button', { title: button });
        assert.equal(save.disabled, true);
        await save.onPress(); // Even bypassing the disabled control must not reach the mutation.
        assert.deepEqual(writes, []);
      });
    }
    for (const [raw, value] of validAmounts) {
      test(`submits ${raw} exactly`, async () => {
        const { view, writes, setAmount, label, button } = fixture(kind);
        setAmount(view(), label, raw);
        const save = find(view(), 'Button', { title: button });
        assert.equal(save.disabled, false);
        await save.onPress();
        assert.deepEqual(writes, [value]);
      });
    }
  });
}

describe('settle up', () => {
  const debts = [{ from: 'peer', to: 'me', amount: 24.5 }];

  test('starts from what is owed and records it exactly', async () => {
    const { view, writes } = settlementView(debts);
    const save = find(view(), 'Button', { title: 'Record Settlement' });
    assert.equal(save.disabled, false);
    await save.onPress();
    assert.deepEqual(writes.map(({ p_amount, p_paid_by, p_paid_to }) => [p_amount, p_paid_by, p_paid_to]), [[24.5, 'peer', 'me']]);
  });

  test('sends the payer balance on screen so a settled debt is not settled twice (#41)', async () => {
    const { view, writes } = settlementView(debts, [{ user_id: 'me', net_balance: 24.5 }, { user_id: 'peer', net_balance: -24.5 }]);
    await find(view(), 'Button', { title: 'Record Settlement' }).onPress();
    assert.equal(writes[0].p_paid_by, 'peer');
    assert.equal(writes[0].p_expected_balance, -24.5);
  });

  test('a refresh while the form is open still sends the balance the amount was based on (#41 review)', async () => {
    // B (peer) owes A (me) ₹24.50 and A opens Settle up with it filled in.
    const { view, writes, props } = settlementView(debts, [{ user_id: 'me', net_balance: 24.5 }, { user_id: 'peer', net_balance: -24.5 }]);
    view();
    // Meanwhile B records the payment; the space refreshes and the debt is gone.
    props.debts = [];
    props.balances = [{ user_id: 'me', net_balance: 0 }, { user_id: 'peer', net_balance: 0 }];
    await find(view(), 'Button', { title: 'Record Settlement' }).onPress();
    // The form still says ₹24.50, so the server must see -24.50 and refuse it with MM017.
    assert.deepEqual([writes[0].p_amount, writes[0].p_expected_balance], [24.5, -24.5]);
  });

  test('changing the payer or tapping Full balance takes the balance shown at that moment', async () => {
    const { view, writes, props } = settlementView(debts, [{ user_id: 'me', net_balance: 24.5 }, { user_id: 'peer', net_balance: -24.5 }]);
    props.debts = [{ from: 'peer', to: 'me', amount: 30 }];
    props.balances = [{ user_id: 'me', net_balance: 30 }, { user_id: 'peer', net_balance: -30 }];
    find(view(), 'Chip', { label: 'Full balance 30' }).onPress();
    await find(view(), 'Button', { title: 'Record Settlement' }).onPress();
    assert.deepEqual([writes[0].p_amount, writes[0].p_expected_balance], [30, -30]);
    // Swapping twice picks the payer again, with the balance shown now.
    props.balances = [{ user_id: 'me', net_balance: 31 }, { user_id: 'peer', net_balance: -31 }];
    find(view(), 'Chip', { label: 'Swap direction' }).onPress();
    find(view(), 'Chip', { label: 'Swap direction' }).onPress();
    await find(view(), 'Button', { title: 'Record Settlement' }).onPress();
    assert.equal(writes[1].p_expected_balance, -31, 'choosing the payer again takes the balance shown now');
  });

  test('swapping direction drops the suggested amount, so nothing is recorded backwards by accident', async () => {
    const { view, writes } = settlementView(debts);
    find(view(), 'Chip', { label: 'Swap direction' }).onPress();
    const save = find(view(), 'Button', { title: 'Record Settlement' });
    assert.equal(save.disabled, true);
    await save.onPress();
    assert.deepEqual(writes, []);
  });
});

describe('a new category from the expense form', () => {
  test('an existing name is selected instead of created again', async () => {
    const { view, writes, created } = expenseWithCategories();
    find(view(), 'Input', { label: 'Title' }).onChangeText('Lunch');
    find(view(), 'CategorySelector').onAddCustomPress();
    await find(view(), 'NewCategory').onCreate(' fuel ', '⛽');
    assert.deepEqual(created, []);
    assert.equal(find(view(), 'CategorySelector').selectedId, 'fuel');
    assert.deepEqual(writes, []);
  });

  test('saving waits for the new category to arrive, then uses it and keeps the draft', async () => {
    const { view, writes, created, categories, setAmount } = expenseWithCategories();
    find(view(), 'Input', { label: 'Title' }).onChangeText('Lunch');
    setAmount(view(), 'Amount', '120');
    find(view(), 'CategorySelector').onAddCustomPress();
    assert.throws(() => find(view(), 'Button', { title: 'Save Expense' }), /Expected Button/);
    await find(view(), 'NewCategory').onCreate('Office Food', '🍱');
    assert.deepEqual(created, [['Office Food', '🍱']]);
    assert.equal(find(view(), 'Button', { title: 'Save Expense' }).disabled, true);
    categories.push({ id: 'office', name: 'Office Food', icon: '🍱' });
    view(); // the effect selects the category
    const save = find(view(), 'Button', { title: 'Save Expense' });
    assert.equal(save.disabled, false);
    await save.onPress();
    assert.deepEqual(writes.map(({ p_title, p_amount, p_category_id }) => [p_title, p_amount, p_category_id]), [['Lunch', 120, 'office']]);
  });
});

describe('an expense draft outlives the form (#46)', () => {
  test('a failed category save that hides the form, then Retry, brings the draft back', async () => {
    let draft;
    const failing = { spaceName: 'Home', create: async () => { throw new Error('Network request failed'); } };
    const mount = () => {
      const { ExpenseForm, AmountInput, render, setAmount, runEffects } = fixture('forms');
      runEffects();
      const props = { personalOwner: 'me', people: people.slice(0, 1), categories: [category], onSave: async () => {},
        newCategory: failing, draft, onDraftChange: (next) => { draft = next; } };
      return { setAmount, AmountInput, view: () => render(ExpenseForm, props) };
    };

    const first = mount();
    find(first.view(), 'Input', { label: 'Title' }).onChangeText('Lunch');
    first.setAmount(first.view(), 'Amount', '120');
    find(first.view(), 'Input', { label: 'Notes' }).onChangeText('Team');
    find(first.view(), 'CategorySelector').onAddCustomPress();
    await assert.rejects(find(first.view(), 'NewCategory').onCreate('Office Food', '🍱'), /Network request failed/);
    first.view();

    // The screen unmounted the form while the space couldn't be read; Retry mounts a new one.
    const second = mount();
    const view = second.view();
    assert.equal(find(view, 'Input', { label: 'Title' }).value, 'Lunch');
    assert.equal(find(view, second.AmountInput, { label: 'Amount' }).value, '120');
    assert.equal(find(view, 'Input', { label: 'Notes' }).value, 'Team');
    assert.equal(find(view, 'CategorySelector').selectedId, category.id);
  });
});

describe('category names across spaces', () => {
  test('adds the space only where two categories share a name', () => {
    const rows = [{ id: '1', name: 'Fuel', icon: 'a', space_id: 'home' }, { id: '2', name: 'fuel', icon: 'b', space_id: 'trip' },
      { id: '3', name: 'Food', icon: 'c', space_id: null }, { id: '4', name: 'Pets', icon: 'd', space_id: 'home' }];
    const names = categoryNames.distinctCategoryNames(rows, (id) => ({ home: 'Home', trip: 'Goa' })[id]).map(({ name }) => name);
    assert.deepEqual(names, ['Fuel · Home', 'fuel · Goa', 'Food', 'Pets']);
  });
});

describe('custom split amounts', () => {
  for (const raw of invalidAmounts.filter((value) => value !== '0' && value !== '0.00')) {
    test(`rejects share ${JSON.stringify(raw)} without invoking the write`, async () => {
      const { view, writes, setAmount, label, button } = fixture('split');
      setAmount(view(), label, '24.99');
      find(view(), 'Input', { label: 'Peer' }).onChangeText('0.00');
      find(view(), 'Input', { label: 'Me' }).onChangeText(raw);
      assert.equal(find(view(), 'Input', { label: 'Me' }).value, raw);
      assert.ok(find(view(), 'Input', { label: 'Me' }).error);
      const save = find(view(), 'Button', { title: button });
      assert.equal(save.disabled, true);
      await save.onPress();
      assert.deepEqual(writes, []);
    });
  }

  test('allows an explicit zero share and requires the exact total', async () => {
    const { view, writes, setAmount, label, button } = fixture('split');
    setAmount(view(), label, '24.99');
    find(view(), 'Input', { label: 'Me' }).onChangeText('25.00'); // one paisa over: Peer fills with 0.00
    assert.equal(find(view(), 'Input', { label: 'Peer' }).value, '0.00');
    let save = find(view(), 'Button', { title: button });
    assert.equal(save.disabled, true);
    await save.onPress();
    assert.deepEqual(writes, []);
    find(view(), 'Input', { label: 'Me' }).onChangeText('24.99');
    save = find(view(), 'Button', { title: button });
    assert.equal(save.disabled, false);
    await save.onPress();
    assert.deepEqual(writes, [24.99]);
  });
});

describe('filling in the rest of a custom split', () => {
  const { fillShares, typeShare, leaveShare } = splitFill;
  const start = (...ids) => ids.map((id) => ({ id, amount: '' }));
  const amounts = (total, shares, payer = 'a') => fillShares(total, shares, payer).map(({ amount }) => amount);

  test('two people: either amount fills the other, as often as they like', () => {
    let shares = start('a', 'b');
    assert.deepEqual(amounts('1000', shares), ['', ''], 'nothing until one is typed');
    shares = typeShare(shares, 'a', '300');
    assert.deepEqual(amounts('1000', shares), ['300', '700.00']);
    shares = typeShare(shares, 'b', '600');
    assert.deepEqual(amounts('1000', shares), ['400.00', '600']);
    assert.deepEqual(amounts('1200', shares), ['600.00', '600'], 'follows a changed total');
  });

  test('more people: typed amounts stay, and the others share what is left', () => {
    let shares = typeShare(start('a', 'b', 'c', 'd'), 'a', '400');
    assert.deepEqual(amounts('1000', shares), ['400', '200.00', '200.00', '200.00']);
    shares = typeShare(shares, 'b', '300');
    assert.deepEqual(amounts('1000', shares), ['400', '300', '150.00', '150.00']);
    shares = typeShare(typeShare(shares, 'c', '100'), 'd', '50');
    assert.deepEqual(amounts('1000', shares), ['400', '300', '100', '50'], 'never changes what was typed');
  });

  test('odd paise go to the payer if their share is filled, and the sum is always exact', () => {
    const shares = typeShare(start('a', 'b', 'c', 'd'), 'a', '0');
    assert.deepEqual(amounts('100', shares, 'c'), ['0', '33.33', '33.34', '33.33']);
    assert.deepEqual(amounts('100', shares, 'a'), ['0', '33.34', '33.33', '33.33']);
  });

  test('a cleared amount stays empty while retyping and fills again once left', () => {
    let shares = typeShare(typeShare(start('a', 'b', 'c'), 'a', '500'), 'b', '');
    assert.deepEqual(amounts('900', shares), ['500', '', '400.00']);
    shares = leaveShare(shares, 'b');
    assert.deepEqual(amounts('900', shares), ['500', '200.00', '200.00']);
    assert.deepEqual(leaveShare(shares, 'a'), shares, 'a typed amount is kept');
  });

  test('typing more than the total leaves zero for the rest; an unreadable amount fills nothing', () => {
    assert.deepEqual(amounts('100', typeShare(start('a', 'b'), 'a', '150')), ['150', '0.00']);
    assert.deepEqual(amounts('100', typeShare(start('a', 'b'), 'a', '-5')), ['-5', '']);
    assert.deepEqual(amounts('', typeShare(start('a', 'b'), 'a', '5')), ['5', '']);
  });

  test('the form shows and saves the filled amount', async () => {
    const { ExpenseForm, render, setAmount } = fixture('forms');
    const writes = [];
    const view = () => render(ExpenseForm, { people, categories: [category], onSave: async (fields) => { writes.push(fields.p_splits); } });
    find(view(), 'Input', { label: 'Title' }).onChangeText('Dinner');
    setAmount(view(), 'Amount', '1000');
    find(view(), 'Segmented').onChange('custom');
    assert.equal(find(view(), 'Button', { title: 'Save Expense' }).disabled, true);
    find(view(), 'Input', { label: 'Me' }).onChangeText('300');
    assert.equal(find(view(), 'Input', { label: 'Peer' }).value, '700.00');
    const save = find(view(), 'Button', { title: 'Save Expense' });
    assert.equal(save.disabled, false);
    await save.onPress();
    assert.deepEqual(writes, [[{ user_id: 'me', amount_owed: 300 }, { user_id: 'peer', amount_owed: 700 }]]);
  });

  test('editing: saved amounts count as typed', () => {
    const { ExpenseForm, render, setAmount } = fixture('forms');
    const three = [...people, { id: 'third', name: 'Third' }];
    const view = () => render(ExpenseForm, { people: three, categories: [category], onSave: async () => {}, baseline: { ...baseline, amount: 100,
      expense_splits: [['me', 50], ['peer', 30], ['third', 20]].map(([user_id, amount_owed]) => ({ user_id, amount_owed })) } });
    setAmount(view(), 'Amount', '120');
    assert.deepEqual(['Me', 'Peer', 'Third'].map((label) => find(view(), 'Input', { label }).value), ['50.00', '30.00', '20.00']);
    assert.equal(find(view(), 'Button', { title: 'Save Expense' }).disabled, true);
  });
});
