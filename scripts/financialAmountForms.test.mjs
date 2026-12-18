import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import React from 'react';
import ts from 'typescript';
import * as financialInputs from '../src/services/financialInputs.ts';
import * as money from '../src/services/money.ts';
import * as dateRanges from '../src/services/dateRanges.ts';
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
      return scan(node.props.children);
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
  const react = {
    ...React,
    useState(initial) {
      const index = hook++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next; }];
    },
    useEffect() {},
    useCallback: (callback) => callback,
    useMemo: (fn) => fn(),
  };
  const writer = {
    saveBudget(_account, _category, value) { writes.push(value); },
    addSaving(_account, saving) { writes.push(saving.amount_saved); },
  };
  const native = Object.fromEntries(['Text', 'View', 'TextInput', 'TouchableOpacity', 'ScrollView'].map((name) => [name, name]));
  const shared = { react, 'react-native': native, './ui/Text': { Text: 'Text' }, '../theme/tokens': tokens,
    '../theme/ThemeProvider': { useTheme: () => ({ scheme: 'light', colors: tokens.palettes.light }) } };
  const { AmountInput } = loadScreen('../src/components/AmountInput.tsx', shared);
  for (const [name, module] of Object.entries({ AmountInput, Card: 'Card', Button: 'Button', Input: 'Input',
    DatePicker: 'DatePicker', CategorySelector: 'CategorySelector', Modal: 'Modal' })) {
    for (const prefix of ['../../components/', '../components/']) {
      shared[prefix + name] = { [name]: module };
    }
  }
  shared['../../services/financialInputs'] = financialInputs;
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
      './spaces/SpaceControls': { SpaceLoadContent: 'SpaceLoadContent' },
      './spaces/useSpaceRead': { useSpaceRead: () => ({ view: { kind: 'content' }, data: { categories: [category], savings: [] } }) },
    };
    const component = kind === 'budget'
      ? loadScreen('../src/screens/BudgetsScreen.tsx', modules).BudgetsScreen
      : loadScreen('../src/screens/SavedInsteadScreen.tsx', modules).SavedInsteadScreen;
    const view = () => render(component);
    find(view(), 'TouchableOpacity', kind === 'budget' ? { accessibilityLabel: 'Add budget' } : {}).onPress();
    if (kind === 'saving') find(view(), 'Input', { label: 'What did you avoid buying?' }).onChangeText('Synthetic purchase');
    return { view, writes, AmountInput, setAmount, label: kind === 'budget' ? 'Monthly Limit' : 'Amount Saved',
      button: kind === 'budget' ? 'Save Budget' : 'Log Savings' };
  }

  const { ExpenseForm, SettlementForm } = loadScreen('../src/screens/spaces/FinancialForms.tsx', shared);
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
  if (kind === 'split') find(view(), 'Button', { title: 'Custom' }).onPress();
  return { view, writes, AmountInput, setAmount, label: 'Amount',
    button: kind === 'settlement' ? 'Record Settlement' : kind === 'inbox' ? 'Confirm Expense' : 'Save Expense' };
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
    find(view(), 'Input', { label: 'Me' }).onChangeText('24.98');
    find(view(), 'Input', { label: 'Peer' }).onChangeText('0.00');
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
