import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { AmountInput } from '../../components/AmountInput';
import { Button } from '../../components/Button';
import { CategorySelector } from '../../components/CategorySelector';
import { DatePicker } from '../../components/DatePicker';
import { Input } from '../../components/Input';
import { Modal } from '../../components/Modal';
import { amountError, expenseFields, financialText, parsePaise, settlementFields, splitTotalError, type EditableExpense, type ExpenseFields,
  type SettlementFields } from '../../services/financialInputs';
import type { SpaceCategory } from '../../services/spaces';

type Person = { id: string; name: string };
type FormProps = { disabled: boolean; writing: boolean; onClose(): void };

function People({ label, people, selected, choose }: {
  label: string; people: Person[]; selected(id: string): boolean; choose(id: string): void;
}) {
  return <View className="mb-4">
    <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase">{label}</Text>
    <View className="flex-row flex-wrap gap-2">
      {people.map(({ id, name }) => <Button key={id} title={name} size="sm"
        variant={selected(id) ? 'primary' : 'outline'} onPress={() => choose(id)} />)}
    </View>
  </View>;
}

export function ExpenseForm({ disabled, writing, onClose, onSave, baseline, detected, personalOwner, categories, people }: FormProps & {
  onSave(fields: ExpenseFields): Promise<void>; baseline?: EditableExpense; personalOwner?: string;
  detected?: { title: string; amount: number; date: Date; spaceName: string };
  categories: SpaceCategory[]; people: Person[];
}) {
  const [title, setTitle] = useState(baseline?.title ?? detected?.title ?? '');
  const [amount, setAmount] = useState(baseline?.amount.toFixed(2) ?? detected?.amount.toString() ?? '');
  const [categoryId, setCategory] = useState(baseline?.category_id ?? categories[0]?.id ?? '');
  const [payer, setPayer] = useState(baseline?.paid_by ?? people[0]?.id ?? '');
  const [date, setDate] = useState(baseline ? new Date(baseline.date) : detected?.date ?? new Date());
  const [notes, setNotes] = useState(baseline?.notes ?? '');
  const [equal, setEqual] = useState(!baseline);
  const [shares, setShares] = useState(() => baseline
    ? baseline.expense_splits.map((row) => ({ id: row.user_id, amount: row.amount_owed.toFixed(2) }))
    : people.map(({ id }) => ({ id, amount: '' })));
  const [error, setError] = useState('');
  const paymentError = amountError(amount);
  const customShares = !personalOwner && !equal ? shares : [];
  const hasInvalidShare = customShares.some(({ amount: share }) => amountError(share, true));
  const totalError = customShares.length && !paymentError && !hasInvalidShare
    ? splitTotalError(parsePaise(amount), customShares.map(({ amount: share }) => parsePaise(share, true)))
    : undefined;

  async function save() {
    setError('');
    try {
      await onSave(expenseFields({ title, amount, categoryId, payer, date, notes, equal, shares }, {
        active: people.map(({ id }) => id), personalOwner, categories,
      }));
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the expense.'); }
  }

  return <Modal visible onClose={onClose} title={baseline ? 'Edit Expense' : detected ? 'Review Detected Expense' : 'Add Expense'}>
    {detected && <Text className="mb-3 text-slate-600">Save to {detected.spaceName}</Text>}
    <AmountInput label="Amount" value={amount} error={paymentError} onChangeText={setAmount} />
    <Input label="Title" value={title} onChangeText={setTitle} />
    <CategorySelector label="Category" categories={categories} selectedId={categoryId} onSelect={setCategory} />
    {!personalOwner && <>
      {baseline && (!people.some(({ id }) => id === payer) || shares.some(({ id }) => !people.some((person) => person.id === id))) &&
        <Text className="text-amber-800 mb-3">This entry includes former members. Choose an active payer and remove any unavailable shares before saving.</Text>}
      <People label="Paid by" people={people} selected={(id) => id === payer} choose={setPayer} />
      <View className="flex-row gap-2 mb-3">
        <Button title="Equal" size="sm" variant={equal ? 'primary' : 'outline'} onPress={() => setEqual(true)} />
        <Button title="Custom" size="sm" variant={equal ? 'outline' : 'primary'} onPress={() => setEqual(false)} />
      </View>
      <People label="Split between" people={people} selected={(id) => shares.some((share) => share.id === id)}
        choose={(id) => setShares((current) => current.some((share) => share.id === id)
          ? current.filter((share) => share.id !== id) : [...current, { id, amount: '' }])} />
      {shares.filter(({ id }) => !people.some((person) => person.id === id)).map(({ id }, i) => <Button
        key={id} title={`Remove unavailable share ${i + 1}`} size="sm" variant="outline"
        onPress={() => setShares((current) => current.filter((share) => share.id !== id))} />)}
      {!equal && shares.filter(({ id }) => people.some((person) => person.id === id)).map(({ id, amount: share }) =>
        <Input key={id} label={people.find((person) => person.id === id)?.name} value={share} keyboardType="decimal-pad" error={amountError(share, true)}
          onChangeText={(value) => setShares((current) => current.map((entry) => entry.id === id ? { id, amount: value } : entry))} />)}
      {totalError && <Text accessibilityRole="alert" className="text-brand-rose mb-3">{totalError}</Text>}
    </>}
    <DatePicker label="Date" value={date} onChange={setDate} />
    <Input label="Notes" value={notes} onChangeText={setNotes} />
    {error !== '' && <Text accessibilityRole="alert" className="text-brand-rose my-2">{error}</Text>}
    <Button title={detected ? "Confirm Expense" : "Save Expense"} loading={writing}
      disabled={disabled || !!paymentError || hasInvalidShare || !!totalError} onPress={() => void save()} />
  </Modal>;
}

export function SettlementForm({ disabled, writing, onClose, onSave, accountId, people }: FormProps & {
  onSave(fields: SettlementFields): Promise<void>; accountId: string; people: Person[];
}) {
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(accountId);
  const [to, setTo] = useState(people.find((person) => person.id !== accountId)?.id ?? '');
  const [date, setDate] = useState(new Date());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const paymentError = amountError(amount);

  async function save() {
    setError('');
    try { await onSave(settlementFields({ amount, from, to, date, note }, people.map(({ id }) => id))); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not record the settlement.'); }
  }

  return <Modal visible onClose={onClose} title="Record Settlement">
    <AmountInput label="Amount" value={amount} error={paymentError} onChangeText={setAmount} />
    <People label="Paid by" people={people} selected={(id) => id === from} choose={setFrom} />
    <People label="Paid to" people={people} selected={(id) => id === to} choose={setTo} />
    <DatePicker label="Date" value={date} onChange={setDate} />
    <Input label="Note" value={note} onChangeText={setNote} />
    {error !== '' && <Text accessibilityRole="alert" className="text-brand-rose my-2">{error}</Text>}
    <Button title="Record Settlement" loading={writing} disabled={disabled || !!paymentError} onPress={() => void save()} />
  </Modal>;
}

export function CategoryForm({ disabled, writing, onClose, onSave, removable, onRemove }: FormProps & {
  onSave(name: string, icon: string): Promise<void>; removable: SpaceCategory[]; onRemove(category: SpaceCategory): void;
}) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🏷️');
  const [error, setError] = useState('');

  async function save() {
    setError('');
    try { await onSave(financialText(name, 30, 'Name'), financialText(icon, 16, 'Icon')); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not create the category.'); }
  }

  return <Modal visible onClose={onClose} title="Custom Categories">
    <Input label="Category Name" value={name} onChangeText={setName} />
    <Input label="Icon" value={icon} onChangeText={setIcon} />
    {error !== '' && <Text accessibilityRole="alert" className="text-brand-rose my-2">{error}</Text>}
    <Button title="Add Category" loading={writing} disabled={disabled} onPress={() => void save()} />
    {removable.map((category) => <View key={category.id} className="flex-row justify-between items-center mt-3">
      <Text className="text-slate-800 flex-1">{category.icon} {category.name}</Text>
      <Button title="Delete" accessibilityLabel={`Delete category ${category.name}`} disabled={disabled}
        size="sm" variant="outline" onPress={() => onRemove(category)} />
    </View>)}
  </Modal>;
}
