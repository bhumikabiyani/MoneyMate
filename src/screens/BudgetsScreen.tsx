import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { AmountInput } from '../components/AmountInput';
import { CategorySelector } from '../components/CategorySelector';
import { amountError, parsePaise } from '../services/financialInputs';
import { rupees } from '../services/money';
import { useSpaces } from './spaces/SpaceWorkspace';
import { SpaceLoadContent } from './spaces/SpaceControls';
import { spendByCategory } from '../services/spaceCalculations';
import { monthRange } from '../services/dateRanges';
import type { ScreenReads } from '../services/screenData';
import { useSpaceRead } from './spaces/useSpaceRead';

export const BudgetsScreen: React.FC = () => {
  const { accountId, adapter, index, canWrite, mutate, reads, financialRevision, canWriteFinancial, writeFinancial, writing } = useSpaces();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const fetchBudgets = useCallback((reader: ScreenReads, id: string) => reader.budgets(id, year, month), [year, month]);
  const request = useSpaceRead(`budgets:${year}:${month}`, fetchBudgets, financialRevision('budgets'));
  const canSave = reads ? canWriteFinancial && request.view?.kind === 'content' && !request.view.staleError : canWrite;
  const budgetsList = (reads ? request.data?.budgets : index?.data.budgets) ?? [];
  const categories = (reads ? request.data?.categories : index?.data.categories) ?? [];
  const fixtureSpend = useMemo(() => !reads && index ? spendByCategory(index, null, monthRange(year, month)) : new Map<string, number>(),
    [reads, index, year, month]);
  const categorySpendMap = reads ? request.data?.spend : fixtureSpend;

  const [modalVisible, setModalVisible] = useState(false);
  const [selectedCatId, setSelectedCatId] = useState('');
  const [limitAmount, setLimitAmount] = useState('');
  const [formError, setFormError] = useState('');
  const limitError = amountError(limitAmount);

  const handleSaveBudget = async () => {
    setFormError('');
    try {
      if (!index?.categories.has(selectedCatId)) throw new Error('Choose a category.');
      const limit = rupees(parsePaise(limitAmount));
      if (reads) await writeFinancial('budget', null, (writer) => writer.saveBudget(accountId, selectedCatId, limit));
      else await mutate(() => adapter.saveBudget(accountId, { category_id: selectedCatId, monthly_limit: limit }));
      setModalVisible(false);
      setLimitAmount('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save your budget. Please try again.');
    }
  };

  const categoryById = index?.categories;

  const getCategoryName = (catId: string) => {
    return categoryById?.get(catId)?.name || 'Custom Category';
  };

  const getCategoryIcon = (catId: string) => {
    return categoryById?.get(catId)?.icon || '🏷️';
  };

  return (
    <SafeAreaView edges={[]} className="flex-1 bg-slate-50">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 bg-white border-b border-slate-100 flex-row justify-between items-center">
        <View>
          <Text className="text-slate-500 text-xs font-semibold uppercase tracking-wider">Budgets 🎯</Text>
          <Text className="text-2xl font-black text-slate-800 tracking-tight">Monthly Limits</Text>
          <Text className="text-slate-500 text-xs">Across all my spaces</Text>
        </View>
        <TouchableOpacity
          accessibilityLabel="Add budget"
          accessibilityRole="button"
          disabled={!canSave}
          onPress={() => {
            setSelectedCatId(categories[0]?.id ?? '');
            setFormError('');
            setLimitAmount('');
            setModalVisible(true);
          }}
          className="w-10 h-10 items-center justify-center rounded-full bg-primary-100"
        >
          <Text className="text-primary-700 text-xl font-bold">＋</Text>
        </TouchableOpacity>
      </View>

      <SpaceLoadContent title="Couldn't load your budgets" readView={request.view} retryRead={() => void request.load(true)}>
        <ScrollView showsVerticalScrollIndicator={false} className="flex-grow px-5 pt-4">
          {budgetsList.length === 0 ? (
            <Card variant="outline" className="items-center justify-center py-12 bg-white border-slate-200 border-dashed">
              <Text className="text-4xl mb-2">🎯</Text>
              <Text className="text-slate-700 font-bold text-sm">No budgets set yet</Text>
              <Text className="text-slate-400 text-xs text-center mt-1 px-8">
                Set category-specific spending limits to track and limit your monthly expenses.
              </Text>
            </Card>
          ) : (
            budgetsList.map((budget) => {
              const spent = categorySpendMap?.get(budget.category_id) || 0;
              const limit = budget.monthly_limit;
              const pct = limit > 0 ? (spent / limit) * 100 : 0;
              
              // Styling parameters based on threshold
              let barColor = 'bg-brand-emerald';
              let textColor = 'text-brand-emerald';
              let warningMessage = '';

              if (pct >= 100) {
                barColor = 'bg-brand-rose';
                textColor = 'text-brand-rose';
                warningMessage = `🚨 Exceeded budget limit by ₹${(spent - limit).toFixed(0)}`;
              } else if (pct >= 80) {
                barColor = 'bg-brand-amber';
                textColor = 'text-brand-amber';
                warningMessage = `⚠️ You are close to your ${getCategoryName(budget.category_id).toLowerCase()} budget`;
              }

              return (
                <Card key={budget.id} variant="outline" className="bg-white border-slate-200/50 mb-4 p-5">
                  <View className="flex-row justify-between items-center mb-3">
                    <View className="flex-row items-center flex-1 mr-3">
                      <View className="w-9 h-9 rounded-full bg-slate-100 items-center justify-center mr-3">
                        <Text className="text-lg">{getCategoryIcon(budget.category_id)}</Text>
                      </View>
                      <Text className="text-slate-800 text-sm font-bold truncate flex-1">{getCategoryName(budget.category_id)}</Text>
                    </View>
                    <View className="items-end">
                      <Text className="text-[10px] text-slate-400 font-bold uppercase">Used</Text>
                      <Text className={`text-sm font-black mt-0.5 ${textColor}`}>{pct.toFixed(0)}%</Text>
                    </View>
                  </View>

                  {/* Progress Bar Container */}
                  <View className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden mb-2">
                    <View
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${Math.min(pct, 100)}%` }}
                    />
                  </View>

                  {/* Progress Details label */}
                  <View className="flex-row justify-between items-center">
                    <Text className="text-slate-400 text-[10px] font-bold">
                      Spent: ₹{spent.toLocaleString('en-IN')}
                    </Text>
                    <Text className="text-slate-400 text-[10px] font-bold">
                      Limit: ₹{limit.toLocaleString('en-IN')}
                    </Text>
                  </View>

                  {/* Warnings pill */}
                  {warningMessage !== '' && (
                    <View className="mt-3.5 bg-slate-50 border border-slate-100 rounded-xl p-2.5">
                      <Text className={`text-[10px] font-bold text-center ${textColor}`}>
                        {warningMessage}
                      </Text>
                    </View>
                  )}
                </Card>
              );
            })
          )}
          <View className="h-10" />
        </ScrollView>
      </SpaceLoadContent>

      {/* CONFIGURE BUDGET MODAL */}
      <Modal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        title="Configure Budget"
      >
        {formError !== '' && (
          <Text className="text-brand-rose text-xs mb-3 font-bold text-center">
            {formError}
          </Text>
        )}

        <AmountInput
          value={limitAmount}
          onChangeText={setLimitAmount}
          label="Monthly Limit"
          error={limitError}
        />

        <CategorySelector
          label="Category"
          categories={categories}
          selectedId={selectedCatId}
          onSelect={setSelectedCatId}
        />

        <Button
          title="Save Budget"
          loading={writing}
          disabled={!canSave || !!limitError}
          onPress={handleSaveBudget}
          variant="primary"
          className="mt-4"
        />
      </Modal>
    </SafeAreaView>
  );
};
