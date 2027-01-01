import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';
import { PiggyBank } from 'lucide-react-native';
import { AmountInput } from '../components/AmountInput';
import { AmountKeypad } from '../components/AmountKeypad';
import { Button } from '../components/Button';
import { CategorySelector } from '../components/CategorySelector';
import { DatePicker } from '../components/DatePicker';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { CategoryTile, ListRow, Tile } from '../components/ui/ListRow';
import Animated from 'react-native-reanimated';
import { staggerEntering } from '../components/ui/stagger';
import { MoneyText, formatInr } from '../components/ui/MoneyText';
import { Text } from '../components/ui/Text';
import { amountError, financialDate, financialText, parsePaise, validateCategory } from '../services/financialInputs';
import { paise, rupees } from '../services/money';
import { monthRange } from '../services/dateRanges';
import type { ScreenReads } from '../services/screenData';
import { distinctCategoryNames } from '../utils/categoryNames';
import { useSpaces } from './spaces/SpaceWorkspace';
import { SpaceLoadContent, formatTransactionDate } from './spaces/SpaceControls';
import { useSpaceRead } from './spaces/useSpaceRead';

/** Purchases you skipped, and what that kept in your pocket. Private to you. */
export function SavedInsteadScreen({ addShortcut, onShortcut }: { addShortcut?: number; onShortcut?(): void } = {}) {
  const { accountId, index, canWriteFinancial, writeFinancial, writing, financialRevision } = useSpaces();
  const fetchSavings = useCallback((reads: ScreenReads, id: string) => reads.savings(id), []);
  const request = useSpaceRead('savings', fetchSavings, financialRevision('savings'));
  const { savings: savingsList, categories } = request.data ?? request.held ?? { savings: [], categories: [] };
  const canSave = canWriteFinancial && request.view?.kind === 'content' && !request.view.staleError;
  const month = useMemo(() => {
    const now = new Date();
    const range = monthRange(now.getFullYear(), now.getMonth());
    const rows = savingsList.filter((row) => {
      const date = Date.parse(row.date);
      return date >= range.start.getTime() && date <= range.end.getTime();
    });
    return { count: rows.length, total: rupees(rows.reduce((sum, row) => sum + paise(row.amount_saved), 0n)) };
  }, [savingsList]);
  const [modalVisible, setModalVisible] = useState(false);
  const [avoidedItem, setAvoidedItem] = useState('');
  const [savedAmount, setSavedAmount] = useState('');
  const [keys, setKeys] = useState(true);
  const [selectedCatId, setSelectedCatId] = useState('');
  const [savedDate, setSavedDate] = useState(new Date());
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const savingError = amountError(savedAmount);
  const choices = useMemo(() => distinctCategoryNames(categories, (id) => index?.spaces.get(id)?.name), [categories, index]);

  const initialCategory = categories.find((category) => category.id === 'shopping')?.id ?? categories[0]?.id ?? '';
  const openSaving = useCallback(() => {
    setSelectedCatId(initialCategory);
    setSavedDate(new Date());
    setFormError('');
    setAvoidedItem('');
    setSavedAmount('');
    setAmountTouched(false);
    setNote('');
    setKeys(true); // a new saving starts on the number keys
    setModalVisible(true);
  }, [initialCategory]);

  useEffect(() => {
    if (addShortcut === undefined || !canSave) return;
    openSaving();
    onShortcut?.();
  }, [addShortcut, canSave, openSaving, onShortcut]);

  async function handleSave() {
    setFormError('');
    try {
      const saving = {
        title: financialText(avoidedItem, 80, 'Purchase'), amount_saved: rupees(parsePaise(savedAmount)),
        category_id: validateCategory(selectedCatId, categories), date: financialDate(savedDate),
        note: financialText(note, 500, 'Note', true) || null,
      };
      await writeFinancial('saving', null, (writer) => writer.addSaving(accountId, saving));
      setModalVisible(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not log your savings.');
    }
  }

  const iconOf = (id: string) => categories.find((category) => category.id === id)?.icon ?? '🛍️';

  return <View className="flex-1 bg-canvas">
    <SpaceLoadContent title="Couldn't load your savings" readView={request.view} held={request.held} retryRead={() => void request.load(true)}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40 }}>
        <View className="rounded-card bg-gold-soft p-5 mb-5">
          <Text variant="label" tone="gold">Saved instead this month</Text>
          <MoneyText amount={month.total} variant="amount" tone="gold" numberOfLines={1} />
          <Text variant="label" tone="gold" className="mb-4">{month.count === 0 ? 'Skipped something you didn’t need? Log it.'
            : `${month.count} ${month.count === 1 ? 'purchase' : 'purchases'} skipped. Nice going.`}</Text>
          <Button title="Log a skipped purchase" disabled={!canSave} onPress={openSaving} />
        </View>
        {savingsList.length === 0
          ? <EmptyState icon={<Icon icon={PiggyBank} size={28} color="primary" />} title="No skips yet"
            hint="When you decide not to buy something, add it here and watch the total grow. Only you can see this." />
          : <>
            <Text variant="overline" tone="muted" className="mb-2">Your skips</Text>
            <View className="rounded-card bg-surface border border-line overflow-hidden">
              {savingsList.map((item, position) => <Animated.View key={item.id} entering={staggerEntering(position)}>
                <ListRow divider={position > 0} leading={<CategoryTile categoryId={item.category_id} icon={iconOf(item.category_id)} />}
                  title={item.title} subtitle={[formatTransactionDate(item.date), item.note].filter(Boolean).join(' · ')}
                  trailing={<Text variant="bodyStrong" weight="extrabold" tone="owed" numeric>{formatInr(item.amount_saved)}</Text>} />
              </Animated.View>)}
            </View>
          </>}
      </ScrollView>
    </SpaceLoadContent>

    <Modal visible={modalVisible} onClose={() => setModalVisible(false)} title="Skipped a purchase"
      footer={<Button title="Log Savings" size="lg" disabled={!canSave || !!savingError} loading={writing} onPress={handleSave} />}>
      <AmountInput value={savedAmount} onChangeText={(value) => { setAmountTouched(true); setSavedAmount(value); }} label="Amount Saved"
        showSoftInputOnFocus={false} onFocus={() => { Keyboard.dismiss(); setKeys(true); }}
        error={amountTouched ? savingError : undefined} />
      {keys && <AmountKeypad value={savedAmount} onChange={(value) => { setAmountTouched(true); setSavedAmount(value); }} />}
      <Input label="What did you avoid buying?" value={avoidedItem} onChangeText={setAvoidedItem} maxLength={80} placeholder="e.g. Shoes, fancy coffee"
        onFocus={() => setKeys(false)} />
      <CategorySelector label="Category" categories={choices} selectedId={selectedCatId} onSelect={setSelectedCatId} />
      <DatePicker label="Date" value={savedDate} onChange={setSavedDate} />
      <Input label="Note" value={note} onChangeText={setNote} placeholder="Optional, e.g. I already have a pair" />
      {formError !== '' && <Text variant="label" tone="owe" accessibilityRole="alert" className="mb-3">{formError}</Text>}
    </Modal>
  </View>;
}
