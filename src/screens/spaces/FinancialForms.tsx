import React, { useEffect, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { ArrowLeftRight, ArrowRight } from 'lucide-react-native';
import { AmountInput } from '../../components/AmountInput';
import { AmountKeypad } from '../../components/AmountKeypad';
import { suggestCategory } from '../../services/fastEntry';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { CategorySelector } from '../../components/CategorySelector';
import { DatePicker } from '../../components/DatePicker';
import { Input } from '../../components/Input';
import { Modal } from '../../components/Modal';
import { NewCategory } from '../../components/NewCategory';
import { Chip } from '../../components/ui/Chip';
import { Icon } from '../../components/ui/Icon';
import { PressableScale } from '../../components/ui/PressableScale';
import { formatInr } from '../../components/ui/MoneyText';
import { Segmented } from '../../components/ui/Segmented';
import { Text } from '../../components/ui/Text';
import { amountError, expenseFields, parsePaise, settlementFields, splitTotalError, type EditableExpense, type ExpenseFields,
  type SettlementFields } from '../../services/financialInputs';
import { fillShares, leaveShare, typeShare, type SplitShare } from '../../services/splitFill';
import type { SpaceCategory } from '../../services/spaces';

type Person = { id: string; name: string; /** Profile emoji, shown in place of initials. */ avatar?: string | null };
type FormProps = { disabled: boolean; writing: boolean; onClose(): void };

function People({ label, people, selected, choose }: {
  label: string; people: Person[]; selected(id: string): boolean; choose(id: string): void;
}) {
  return <View className="mb-4">
    <Text variant="overline" tone="muted" className="mb-2">{label}</Text>
    <View className="flex-row flex-wrap gap-2">
      {people.map(({ id, name }) => <Chip key={id} label={name} selected={selected(id)} accessibilityLabel={`${label}: ${name}`}
        onPress={() => choose(id)} />)}
    </View>
  </View>;
}

const FormError = ({ message }: { message: string }) =>
  <Text variant="label" tone="owe" accessibilityRole="alert" className="mb-3">{message}</Text>;

/** "₹620 each", and who covers the paise that don't divide. */
function equalSplitHint(amount: string, count: number, payerName?: string): string {
  if (!count) return 'Choose who shares this.';
  if (amountError(amount)) return 'Everyone selected pays the same.';
  const paise = parsePaise(amount);
  const each = formatInr(Number(paise / BigInt(count)) / 100);
  const extra = Number(paise % BigInt(count));
  return count === 1 ? `${each} for one person` : `${each} each${extra ? ` · ${payerName ?? 'the payer'} covers ${extra} extra paise` : ''}`;
}

/** What has been typed into an expense form, kept by the screen so a remount doesn't lose it. */
export type ExpenseDraft = {
  title: string; amount: string; amountTouched: boolean; categoryId: string; payer: string; date: Date; notes: string;
  equal: boolean; shares: SplitShare[];
};

export function ExpenseForm({ disabled, writing, onClose, onSave, baseline, detected, personalOwner, categories, people, newCategory,
  draft, onDraftChange, initialCategoryId, onChangeSpace, recentExpenses = [] }: FormProps & {
  onSave(fields: ExpenseFields): Promise<void>; baseline?: EditableExpense; personalOwner?: string;
  detected?: { title: string; amount: number; date: Date; spaceName: string };
  categories: SpaceCategory[]; people: Person[];
  /** Lets the picker create a category in the expense's space without leaving the form. */
  newCategory?: { spaceName: string; create(name: string, icon: string): Promise<void> };
  /**
   * The screen hides the form while the space can't be read (offline after a write, for
   * example) and shows it again after Retry. The draft lets the new form start where the
   * old one stopped instead of blank.
   */
  draft?: ExpenseDraft; onDraftChange?(draft: ExpenseDraft): void;
  /** A new expense starts on this category (the last one used in the space) instead of the first. */
  initialCategoryId?: string;
  /** Shown as "Change" next to the space name: closes this form and asks for another space. */
  onChangeSpace?(): void;
  /** Expenses already listed in this space, newest first: quick amounts and category suggestions. */
  recentExpenses?: readonly { title: string; amount: number; category_id: string }[];
}) {
  const [title, setTitle] = useState(draft?.title ?? baseline?.title ?? detected?.title ?? '');
  const [amount, setAmount] = useState(draft?.amount ?? baseline?.amount.toFixed(2) ?? detected?.amount.toString() ?? '');
  const [amountTouched, setAmountTouched] = useState(draft?.amountTouched ?? false);
  const [categoryId, setCategory] = useState(draft?.categoryId ?? baseline?.category_id ?? initialCategoryId ?? categories[0]?.id ?? '');
  const [payer, setPayer] = useState(draft?.payer ?? baseline?.paid_by ?? people[0]?.id ?? '');
  const [date, setDate] = useState(draft?.date ?? (baseline ? new Date(baseline.date) : detected?.date ?? new Date()));
  const [notes, setNotes] = useState(draft?.notes ?? baseline?.notes ?? '');
  const [equal, setEqual] = useState(draft?.equal ?? !baseline);
  const [shares, setShares] = useState<SplitShare[]>(() => draft?.shares ?? (baseline
    ? baseline.expense_splits.map((row) => ({ id: row.user_id, amount: row.amount_owed.toFixed(2), manual: true }))
    : people.map(({ id }) => ({ id, amount: '' }))));
  useEffect(() => {
    onDraftChange?.({ title, amount, amountTouched, categoryId, payer, date, notes, equal, shares });
  }, [onDraftChange, title, amount, amountTouched, categoryId, payer, date, notes, equal, shares]);
  const [error, setError] = useState('');
  // The number keys show for a new expense straight away, and whenever the amount is tapped.
  const [keypad, setKeypad] = useState(!baseline && !detected);
  // A category the person chose is never replaced by a suggestion from the title.
  const [categoryChosen, setCategoryChosen] = useState(!!(baseline || draft));
  const [suggestedFrom, setSuggestedFrom] = useState<string | null>(null);
  const editTitle = (value: string) => {
    setTitle(value);
    if (categoryChosen) return;
    const suggestion = suggestCategory(value, recentExpenses, categories);
    if (suggestion) {
      setCategory(suggestion.categoryId);
      setSuggestedFrom(value.trim());
    } else setSuggestedFrom(null);
  };
  const chooseCategory = (id: string) => {
    setCategoryChosen(true);
    setSuggestedFrom(null);
    setCategory(id);
  };
  const [addingCategory, setAddingCategory] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const paymentError = amountError(amount);
  const filled = fillShares(amount, shares, payer);
  const customShares = !personalOwner && !equal ? filled : [];
  const hasInvalidShare = customShares.some(({ amount: share }) => amountError(share, true));
  const totalError = customShares.length && !paymentError && !hasInvalidShare
    ? splitTotalError(parsePaise(amount), customShares.map(({ amount: share }) => parsePaise(share, true)))
    : undefined;

  // A new category arrives with the space's next read; pick it as soon as it does.
  useEffect(() => {
    if (created === null) return;
    const match = categories.find((category) => sameName(category.name, created));
    if (!match) return;
    setCategory(match.id);
    setCreated(null);
  }, [categories, created]);

  async function createCategory(name: string, icon: string) {
    const existing = categories.find((category) => sameName(category.name, name));
    if (existing) setCategory(existing.id);
    else {
      await newCategory?.create(name, icon);
      setCreated(name);
    }
    setAddingCategory(false);
  }

  async function save() {
    setError('');
    try {
      await onSave(expenseFields({ title, amount, categoryId, payer, date, notes, equal, shares: filled }, {
        active: people.map(({ id }) => id), personalOwner, categories,
      }));
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the expense.'); }
  }

  return <Modal visible onClose={onClose} title={baseline ? 'Edit Expense' : detected ? 'Review Detected Expense' : 'Add Expense'}
    footer={addingCategory ? undefined : <Button title={detected ? 'Confirm Expense' : 'Save Expense'} size="lg" loading={writing}
      disabled={disabled || created !== null || !!paymentError || hasInvalidShare || !!totalError} onPress={() => void save()} />}>
    {(detected || newCategory) && <View className="flex-row items-center mb-3">
      <Text variant="label" tone="muted">In {detected?.spaceName ?? newCategory?.spaceName}</Text>
      {onChangeSpace && !baseline && !detected && <PressableScale accessibilityRole="button" accessibilityLabel="Change space"
        disabled={writing} onPress={onChangeSpace} hitSlop={12} className="ml-2">
        <Text variant="label" weight="bold" tone="primary">Change</Text>
      </PressableScale>}
    </View>}
    <AmountInput label="Amount" value={amount} error={amountTouched || amount !== '' ? paymentError : undefined}
      showSoftInputOnFocus={false} onFocus={() => { Keyboard.dismiss(); setKeypad(true); }}
      onChangeText={(value) => { setAmountTouched(true); setAmount(value); }} />
    {keypad && <AmountKeypad value={amount} recentAmounts={recentExpenses.map((row) => row.amount)}
      onChange={(value) => { setAmountTouched(true); setAmount(value); }} />}
    <Input label="Title" placeholder="What was it for?" value={title} maxLength={80} onChangeText={editTitle}
      onFocus={() => setKeypad(false)} />
    <CategorySelector label="Category" categories={categories} selectedId={created === null ? categoryId : ''} onSelect={chooseCategory}
      onAddCustomPress={newCategory && !addingCategory ? () => setAddingCategory(true) : undefined} />
    {created !== null && <Text variant="caption" tone="muted" className="mb-3">Adding {created}…</Text>}
    {suggestedFrom && created === null && <Text variant="caption" tone="muted" className="-mt-2 mb-3">
      Suggested from “{suggestedFrom}” · tap another to change</Text>}
    {newCategory && addingCategory && <NewCategory spaceName={newCategory.spaceName} action="Add & use" disabled={disabled}
      onCreate={createCategory} onCancel={() => setAddingCategory(false)} />}
    {!personalOwner && (people.length > 1 || baseline) && <>
      {baseline && (!people.some(({ id }) => id === payer) || shares.some(({ id }) => !people.some((person) => person.id === id))) &&
        <Text variant="label" tone="gold" className="bg-gold-soft rounded-control p-3 mb-3">This entry includes former members. Choose an active payer and remove any unavailable shares before saving.</Text>}
      <People label="Paid by" people={people} selected={(id) => id === payer} choose={setPayer} />
      <People label="Split between" people={people} selected={(id) => shares.some((share) => share.id === id)}
        choose={(id) => setShares((current) => current.some((share) => share.id === id)
          ? current.filter((share) => share.id !== id) : [...current, { id, amount: '' }])} />
      <Segmented options={[{ value: 'equal', label: 'Equally' }, { value: 'custom', label: 'By amount' }]} value={equal ? 'equal' : 'custom'}
        onChange={(value) => setEqual(value === 'equal')} className="mb-2" />
      {equal && <Text variant="caption" tone="muted" className="mb-4">
        {equalSplitHint(amount, shares.length, people.find(({ id }) => id === payer)?.name)}</Text>}
      {shares.filter(({ id }) => !people.some((person) => person.id === id)).map(({ id }, i) => <Button
        key={id} title={`Remove unavailable share ${i + 1}`} size="sm" variant="outline" className="mb-2"
        onPress={() => setShares((current) => current.filter((share) => share.id !== id))} />)}
      {!equal && shares.length > 1 && <Text variant="caption" tone="muted" className="mb-3">
        {shares.length === 2 ? 'Enter one amount and the other fills in.' : 'Enter the amounts you know. The rest is split equally.'}</Text>}
      {!equal && filled.filter(({ id }) => people.some((person) => person.id === id)).map(({ id, amount: share, manual }) =>
        <Input key={id} label={people.find((person) => person.id === id)?.name} placeholder="0.00" value={share} keyboardType="decimal-pad"
          error={manual || share !== '' ? amountError(share, true) : undefined} selectTextOnFocus={!manual}
          onFocus={() => setKeypad(false)} onBlur={() => setShares((current) => leaveShare(current, id))}
          onChangeText={(value) => setShares((current) => typeShare(current, id, value))} />)}
      {totalError && <FormError message={totalError} />}
    </>}
    <DatePicker label="Date" value={date} onChange={setDate} />
    <Input label="Notes" placeholder="Optional" value={notes} onChangeText={setNotes} />
    {error !== '' && <FormError message={error} />}
  </Modal>;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type Debt = { from: string; to: string; amount: number };

export function SettlementForm({ disabled, writing, onClose, onSave, accountId, people, debts = [], balances }: FormProps & {
  onSave(fields: SettlementFields): Promise<void>; accountId: string; people: Person[]; debts?: Debt[];
  /** Net balances on screen; the payer's is sent so the server can refuse a settlement of a debt that changed. */
  balances?: { user_id: string; net_balance: number }[];
}) {
  const owed = (payer: string, payee: string) => debts.find((debt) => debt.from === payer && debt.to === payee)?.amount;
  const balanceOf = (id: string) => balances?.find((row) => row.user_id === id)?.net_balance;
  const [start] = useState(() => {
    const active = debts.filter((debt) => [debt.from, debt.to].every((id) => people.some((person) => person.id === id)));
    const debt = active.find(({ from, to }) => from === accountId || to === accountId);
    return debt ?? { from: accountId, to: people.find((person) => person.id !== accountId)?.id ?? '', amount: undefined };
  });
  const [amount, setAmount] = useState(start.amount?.toFixed(2) ?? '');
  const [amountEdited, setAmountEdited] = useState(false);
  const [from, setFrom] = useState(start.from);
  const [to, setTo] = useState(start.to);
  // The payer's balance when the amount was filled in, not the latest one: if the space
  // refreshes while the form is open (someone else settled), the server must still see
  // the balance this amount was based on and refuse it (#41).
  const [payerBalance, setPayerBalance] = useState(() => balanceOf(start.from));
  // The amount starts filled in (the full balance); the number keys show once it is tapped.
  const [settleKeys, setSettleKeys] = useState(false);
  const [date, setDate] = useState(new Date());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const paymentError = amountError(amount);
  const name = (id: string) => people.find((person) => person.id === id)?.name ?? 'Member';
  const avatarOf = (id: string) => people.find((person) => person.id === id)?.avatar || undefined;
  const full = owed(from, to);
  const isFull = full !== undefined && !paymentError && parsePaise(amount) === parsePaise(full.toFixed(2));

  // Until an amount is typed it follows the pair: what one owes the other, or empty.
  function pair(payer: string, payee: string) {
    setFrom(payer);
    setTo(payee);
    setPayerBalance(balanceOf(payer));
    setError('');
    if (!amountEdited) setAmount(owed(payer, payee)?.toFixed(2) ?? '');
  }

  async function save() {
    setError('');
    try {
      await onSave(settlementFields({ amount, from, to, date, note }, people.map(({ id }) => id), payerBalance));
    }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not record the settlement.'); }
  }

  return <Modal visible onClose={onClose} title="Settle up" footer={<Button title="Record Settlement" size="lg" loading={writing}
    disabled={disabled || !!paymentError} onPress={() => void save()} />}>
    <View accessible accessibilityLabel={`${name(from)} pays ${name(to)}`} className="flex-row items-center justify-center py-3 mb-2">
      <View className="items-center w-24"><Avatar name={name(from)} emoji={avatarOf(from)} /><Text variant="label" weight="bold" numberOfLines={1} className="mt-1.5">{name(from)}</Text></View>
      <View className="items-center w-20"><Text variant="caption" tone="muted">{from === accountId ? 'pay' : 'pays'}</Text><Icon icon={ArrowRight} size={28} color="primary" /></View>
      <View className="items-center w-24"><Avatar name={name(to)} emoji={avatarOf(to)} /><Text variant="label" weight="bold" numberOfLines={1} className="mt-1.5">{name(to)}</Text></View>
    </View>
    <AmountInput label="Amount" value={amount} error={amountEdited || amount !== '' ? paymentError : undefined}
      showSoftInputOnFocus={false} onFocus={() => { Keyboard.dismiss(); setSettleKeys(true); }}
      onChangeText={(value) => { setAmountEdited(true); setAmount(value); }} />
    {settleKeys && <AmountKeypad value={amount} amounts={[]} onChange={(value) => { setAmountEdited(true); setAmount(value); }} />}
    <View className="flex-row flex-wrap justify-center gap-2 mb-5">
      {full !== undefined && <Chip label={`Full balance ${formatInr(full)}`} selected={isFull}
        onPress={() => { setAmountEdited(false); setAmount(full.toFixed(2)); setPayerBalance(balanceOf(from)); }} />}
      <Chip label="Swap direction" leading={<Icon icon={ArrowLeftRight} size={16} />} onPress={() => pair(to, from)} />
    </View>
    {people.length > 2 && <>
      <People label="Paid by" people={people} selected={(id) => id === from} choose={(id) => pair(id, id === to ? from : to)} />
      <People label="Paid to" people={people} selected={(id) => id === to} choose={(id) => pair(id === from ? to : from, id)} />
    </>}
    <DatePicker label="Date" value={date} onChange={setDate} />
    <Input label="Note" placeholder="Optional" value={note} onChangeText={setNote} />
    {isFull && <Text variant="label" tone="muted" className="text-center mb-3">This clears what {name(from)} {from === accountId ? 'owe' : 'owes'} {to === accountId ? 'you' : name(to)}.</Text>}
    {error !== '' && <FormError message={error} />}
  </Modal>;
}
