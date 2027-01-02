import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Keyboard, ScrollView, View } from 'react-native';
import { Target, Trash2 } from 'lucide-react-native';
import { AmountInput } from '../components/AmountInput';
import { AmountKeypad } from '../components/AmountKeypad';
import { Button } from '../components/Button';
import { CategorySelector } from '../components/CategorySelector';
import { Modal } from '../components/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { MoneyText, formatInr } from '../components/ui/MoneyText';
import { CategoryTile } from '../components/ui/ListRow';
import { PressableScale } from '../components/ui/PressableScale';
import { ProgressBar, ProgressRing } from '../components/ui/Progress';
import Animated from 'react-native-reanimated';
import { staggerEntering } from '../components/ui/stagger';
import { Text } from '../components/ui/Text';
import { amountError, parsePaise } from '../services/financialInputs';
import { paise, rupees } from '../services/money';
import { monthRange } from '../services/dateRanges';
import { spendByCategory } from '../services/spaceCalculations';
import type { ScreenReads } from '../services/screenData';
import { distinctCategoryNames } from '../utils/categoryNames';
import { useSpaces } from './spaces/SpaceWorkspace';
import { SpaceLoadContent } from './spaces/SpaceControls';
import { useSpaceRead } from './spaces/useSpaceRead';

/** Monthly limits per category, across every space. */
export const BudgetsScreen: React.FC = () => {
  const { accountId, adapter, index, canWrite, mutate, reads, financialRevision, canWriteFinancial, writeFinancial, writing } = useSpaces();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const fetchBudgets = useCallback((reader: ScreenReads, id: string) => reader.budgets(id, year, month), [year, month]);
  const request = useSpaceRead(`budgets:${year}:${month}`, fetchBudgets, financialRevision('budgets'));
  const canSave = reads ? canWriteFinancial && request.view?.kind === 'content' && !request.view.staleError : canWrite;
  const shown = request.data ?? request.held;
  const budgetsList = (reads ? shown?.budgets : index?.data.budgets) ?? [];
  const categories = (reads ? shown?.categories : index?.data.categories) ?? [];
  const fixtureSpend = useMemo(() => !reads && index ? spendByCategory(index, null, monthRange(year, month)) : new Map<string, number>(),
    [reads, index, year, month]);
  const categorySpendMap = reads ? shown?.spend : fixtureSpend;

  const [modalVisible, setModalVisible] = useState(false);
  const [selectedCatId, setSelectedCatId] = useState('');
  const [limitAmount, setLimitAmount] = useState('');
  const [keys, setKeys] = useState(false);
  const [formError, setFormError] = useState('');
  const [limitTouched, setLimitTouched] = useState(false);
  const limitError = amountError(limitAmount);
  const choices = useMemo(() => distinctCategoryNames(categories, (id) => index?.spaces.get(id)?.name), [categories, index]);

  const handleSaveBudget = async () => {
    setFormError('');
    try {
      if (!index?.categories.has(selectedCatId)) throw new Error('Choose a category.');
      const limit = rupees(parsePaise(limitAmount));
      if (reads) await writeFinancial('budget', null, (writer) => writer.saveBudget(accountId, selectedCatId, limit));
      else await mutate(() => adapter.saveBudget(accountId, { category_id: selectedCatId, monthly_limit: limit }));
      setModalVisible(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save your budget. Please try again.');
    }
  };

  const existing = budgetsList.find((budget) => budget.category_id === selectedCatId);

  function confirmDelete(id: string) {
    const name = choices.find((category) => category.id === selectedCatId)?.name ?? index?.categories.get(selectedCatId)?.name;
    Alert.alert(name ? `Delete the ${name} budget?` : 'Delete this budget?', 'Only the limit is removed. Your expenses stay.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void deleteBudget(id) },
    ]);
  }

  async function deleteBudget(id: string) {
    setFormError('');
    try {
      if (reads) await writeFinancial('budget', null, (writer) => writer.removeBudget(accountId, id));
      else await mutate(() => adapter.removeBudget(accountId, id));
      setModalVisible(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not delete your budget. Please try again.');
    }
  }

  function openBudget(categoryId: string, limit?: number) {
    setSelectedCatId(categoryId);
    setLimitAmount(limit === undefined ? '' : String(limit));
    setKeys(limit === undefined); // a new limit starts on the number keys
    setLimitTouched(false);
    setFormError('');
    setModalVisible(true);
  }

  const rows = budgetsList.map((budget) => {
    const category = choices.find(({ id }) => id === budget.category_id) ?? index?.categories.get(budget.category_id);
    const spent = categorySpendMap?.get(budget.category_id) ?? 0;
    const left = rupees(paise(budget.monthly_limit) - paise(spent));
    return { ...budget, name: category?.name ?? 'Custom category', icon: category?.icon ?? '🏷️', spent, left,
      used: budget.monthly_limit > 0 ? spent / budget.monthly_limit : 0 };
  }).sort((a, b) => b.used - a.used);
  const spentTotal = rupees(rows.reduce((sum, row) => sum + paise(row.spent), 0n));
  const limitTotal = rupees(rows.reduce((sum, row) => sum + paise(row.monthly_limit), 0n));
  const leftTotal = rupees(paise(limitTotal) - paise(spentTotal));
  const over = rows.filter((row) => row.left < 0);
  const daysLeft = new Date(year, month + 1, 0).getDate() - now.getDate() + 1;
  const firstUnbudgeted = choices.find((category) => !budgetsList.some((budget) => budget.category_id === category.id));

  return <View className="flex-1 bg-canvas">
    <SpaceLoadContent skeleton="budgets" title="Couldn't load your budgets" readView={request.view} held={request.held} retryRead={() => void request.load(true)}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40 }}>
        {rows.length === 0
          ? <EmptyState icon={<Icon icon={Target} size={28} color="primary" />} title="Set your first budget"
            hint="Pick a category and a monthly limit. It counts your spending in every space." />
          : <>
            <View className="rounded-card bg-surface border border-line p-4 mb-4 flex-row items-center">
              <ProgressRing value={limitTotal > 0 ? spentTotal / limitTotal : 0} color={leftTotal < 0 ? 'owe' : 'primary'}
                label={`${limitTotal > 0 ? Math.round(spentTotal / limitTotal * 100) : 0}% of your budgets used`} />
              <View className="flex-1 ml-4">
                <Text variant="label" tone="muted" numeric>{formatInr(spentTotal)} of {formatInr(limitTotal)}</Text>
                <Text variant="heading" weight="extrabold" numeric className="mt-0.5">
                  <MoneyText amount={Math.abs(leftTotal)} variant="heading" weight="extrabold" tone="ink" />
                  {leftTotal < 0 ? ' over' : ' left'} · {daysLeft} {daysLeft === 1 ? 'day' : 'days'} to go</Text>
                {over.length > 0 && <Text variant="caption" weight="semibold" tone="owe" className="mt-1">
                  {over.length === 1 ? `${over[0].name} is over by ${formatInr(-over[0].left)}` : `${over.length} categories are over`}</Text>}
              </View>
            </View>
            <View className="rounded-card bg-surface border border-line px-4 py-1 mb-4">
              {rows.map((row, position) => <Animated.View key={row.id} entering={staggerEntering(position)}><PressableScale accessibilityRole="button" disabled={!canSave} scaleTo={0.985}
                accessibilityLabel={`${row.name}, ${formatInr(row.spent)} of ${formatInr(row.monthly_limit)}. Change limit`}
                onPress={() => openBudget(row.category_id, row.monthly_limit)} className={`py-3 ${position ? 'border-t border-line' : ''}`}>
                <View className="flex-row items-baseline mb-2">
                  <View className="flex-1 mr-3 flex-row items-center">
                    <CategoryTile size={28} categoryId={row.category_id} icon={row.icon} />
                    <Text variant="bodyStrong" numberOfLines={1} className="flex-1 ml-2">{row.name}</Text>
                  </View>
                  <Text variant="bodyStrong" weight="extrabold" numeric tone={row.left < 0 ? 'owe' : 'ink'}>{formatInr(row.spent)}</Text>
                  <Text variant="label" tone="muted" numeric> / {formatInr(row.monthly_limit)}</Text>
                </View>
                <ProgressBar value={row.used} overflow color={row.left < 0 ? 'owe' : row.used >= 0.8 ? 'gold' : 'primary'} />
                <Text variant="caption" tone={row.left < 0 ? 'owe' : 'muted'} className="mt-1.5">
                  {row.left < 0 ? `Over by ${formatInr(-row.left)}` : row.used >= 0.8 ? `Close to the limit · ${formatInr(row.left)} left` : `${formatInr(row.left)} left`}</Text>
              </PressableScale></Animated.View>)}
            </View>
          </>}
        <Button title="New budget" variant={rows.length ? 'outline' : 'primary'} disabled={!canSave}
          onPress={() => openBudget(firstUnbudgeted?.id ?? categories[0]?.id ?? '')} />
      </ScrollView>
    </SpaceLoadContent>

    <Modal visible={modalVisible} onClose={() => setModalVisible(false)} title="Monthly budget"
      footer={<View className="flex-row gap-2">
        {existing && <Button title="Delete" accessibilityLabel="Delete this budget" variant="outline" size="lg" disabled={!canSave || writing}
          icon={<Icon icon={Trash2} size={18} color="owe" />} onPress={() => confirmDelete(existing.id)} />}
        <Button title="Save Budget" size="lg" className="flex-1" loading={writing} disabled={!canSave || !!limitError} onPress={handleSaveBudget} />
      </View>}>
      <AmountInput value={limitAmount} onChangeText={(value) => { setLimitTouched(true); setLimitAmount(value); }} label="Monthly Limit"
        showSoftInputOnFocus={false} onFocus={() => { Keyboard.dismiss(); setKeys(true); }}
        error={limitTouched ? limitError : undefined} />
      {keys && <AmountKeypad value={limitAmount} amounts={[1000, 2000, 5000, 10000]}
        onChange={(value) => { setLimitTouched(true); setLimitAmount(value); }} />}
      <CategorySelector label="Category" categories={choices} selectedId={selectedCatId} onSelect={setSelectedCatId} />
      {existing &&
        <Text variant="caption" tone="muted" className="mb-3">This replaces the current limit for this category.</Text>}
      {formError !== '' && <Text variant="label" tone="owe" accessibilityRole="alert" className="mb-3">{formError}</Text>}
    </Modal>
  </View>;
};
