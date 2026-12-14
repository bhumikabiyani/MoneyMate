import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { AmountInput } from '../components/AmountInput';
import { CategorySelector } from '../components/CategorySelector';
import { DatePicker } from '../components/DatePicker';
import { amountError, financialDate, financialText, parsePaise, validateCategory } from '../services/financialInputs';
import { paise, rupees } from '../services/money';
import { monthRange } from '../services/dateRanges';
import type { ScreenReads } from '../services/screenData';
import { useSpaces } from './spaces/SpaceWorkspace';
import { SpaceLoadContent } from './spaces/SpaceControls';
import { useSpaceRead } from './spaces/useSpaceRead';

export function SavedInsteadScreen({ addShortcut, onShortcut }: { addShortcut?: number; onShortcut?(): void } = {}) {
  const { accountId, canWriteFinancial, writeFinancial, writing, financialRevision } = useSpaces();
  const fetchSavings = useCallback((reads: ScreenReads, id: string) => reads.savings(id), []);
  const request = useSpaceRead('savings', fetchSavings, financialRevision('savings'));
  const { savings: savingsList, categories } = request.data ?? { savings: [], categories: [] };
  const canSave = canWriteFinancial && request.view?.kind === 'content' && !request.view.staleError;
  const monthTotal = useMemo(() => {
    const now = new Date();
    const range = monthRange(now.getFullYear(), now.getMonth());
    return rupees(savingsList.reduce((sum, row) => {
      const date = Date.parse(row.date);
      return date >= range.start.getTime() && date <= range.end.getTime() ? sum + paise(row.amount_saved) : sum;
    }, 0n));
  }, [savingsList]);
  const [modalVisible, setModalVisible] = useState(false);
  const [avoidedItem, setAvoidedItem] = useState('');
  const [savedAmount, setSavedAmount] = useState('');
  const [selectedCatId, setSelectedCatId] = useState('');
  const [savedDate, setSavedDate] = useState(new Date());
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');
  const savingError = amountError(savedAmount);

  const initialCategory = categories.find((category) => category.id === 'shopping')?.id ?? categories[0]?.id ?? '';
  const openSaving = useCallback(() => {
    setSelectedCatId(initialCategory);
    setSavedDate(new Date());
    setFormError('');
    setAvoidedItem('');
    setSavedAmount('');
    setNote('');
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

  const categoryIconById = useMemo(() => new Map(categories.map((c) => [c.id, c.icon])), [categories]);
  const getCategoryIcon = (catId: string) => {
    return categoryIconById.get(catId) || '🛍️';
  };

  const getMotivationalMessage = (total: number) => {
    if (total === 0) return "You haven't logged any avoided impulse purchases yet. Start exercising your self-control! 💪";
    if (total < 1000) return 'Nice start! Small savings compound into massive assets. Keep it up! 🌱';
    if (total < 5000) return 'Amazing self-control! You are actively building a wealthier future! 🚀';
    return 'Absolute MoneyMaster! Your self-control has saved you a fortune this month! 👑';
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 bg-white border-b border-slate-100 flex-row justify-between items-center">
        <View>
          <Text className="text-slate-500 text-xs font-semibold uppercase tracking-wider">Saved Instead 💰</Text>
          <Text className="text-2xl font-black text-slate-800 tracking-tight">Self-Control Log</Text>
        </View>
        <TouchableOpacity
          disabled={!canSave}
          onPress={openSaving}
          className="w-10 h-10 items-center justify-center rounded-full bg-primary-100"
        >
          <Text className="text-primary-700 text-xl font-bold">＋</Text>
        </TouchableOpacity>
      </View>

      <SpaceLoadContent title="Couldn't load your savings" readView={request.view} retryRead={() => void request.load(true)}>
        <ScrollView showsVerticalScrollIndicator={false} className="flex-grow px-5 pt-4">
          <View className="bg-emerald-600 mb-6 rounded-3xl p-6 shadow-md shadow-emerald-600/20">
            <Text className="text-emerald-100 text-[10px] font-bold uppercase tracking-wider">Saved This Month</Text>
            <Text className="text-white text-3xl font-black mt-0.5">₹{monthTotal.toLocaleString('en-IN')}</Text>
            
            <View className="bg-emerald-500/20 border border-emerald-400/30 rounded-2xl p-3.5 mt-4">
              <Text className="text-emerald-50 text-xs font-bold leading-relaxed">
                {getMotivationalMessage(monthTotal)}
              </Text>
            </View>
          </View>

          {/* History header */}
          <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider mb-3">Savings History</Text>

          {savingsList.length === 0 ? (
            <Card variant="outline" className="items-center justify-center py-12 bg-white border-slate-200 border-dashed">
              <Text className="text-4xl mb-2">🎯</Text>
              <Text className="text-slate-700 font-bold text-sm">No impulse purchases avoided yet</Text>
              <Text className="text-slate-400 text-xs text-center mt-1 px-8">
                Whenever you feel like buying something unnecessary but decide against it, log it here to see how much money you save!
              </Text>
            </Card>
          ) : (
            savingsList.map((item) => {
              const dateString = new Date(item.date).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
              });

              return (
                <Card key={item.id} variant="outline" className="bg-white border-slate-200/50 mb-3 p-4">
                  <View className="flex-row items-center">
                    <View className="w-10 h-10 rounded-full bg-slate-100 items-center justify-center mr-3.5">
                      <Text className="text-lg">{getCategoryIcon(item.category_id)}</Text>
                    </View>
                    <View className="flex-1 mr-2">
                      <Text className="text-slate-800 text-sm font-bold">Avoided: {item.title}</Text>
                      {item.note ? (
                        <Text className="text-slate-500 text-[11px] font-semibold mt-0.5 italic">
                          "{item.note}"
                        </Text>
                      ) : null}
                      <Text className="text-slate-400 text-[10px] mt-1 font-medium">{dateString}</Text>
                    </View>
                    <View className="items-end">
                      <Text className="text-brand-emerald text-sm font-black">₹{item.amount_saved.toLocaleString('en-IN')}</Text>
                      <Text className="text-[9px] text-slate-400 font-bold uppercase mt-0.5">Saved</Text>
                    </View>
                  </View>
                </Card>
              );
            })
          )}
          <View className="h-10" />
        </ScrollView>
      </SpaceLoadContent>

      {/* LOG SAVED INSTEAD ENTRY MODAL */}
      <Modal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        title="Log Avoided Purchase"
      >
        {formError !== '' && (
          <Text className="text-brand-rose text-xs mb-3 font-bold text-center">
            {formError}
          </Text>
        )}

        <AmountInput
          value={savedAmount}
          onChangeText={setSavedAmount}
          label="Amount Saved"
          error={savingError}
        />

        <Input
          label="What did you avoid buying?"
          value={avoidedItem}
          onChangeText={setAvoidedItem}
          placeholder="e.g. Shoes, Fancy Coffee, Subscription"
          error={formError && !avoidedItem ? formError : undefined}
          className="bg-slate-50 border border-slate-200"
        />

        <CategorySelector
          label="Category"
          categories={categories}
          selectedId={selectedCatId}
          onSelect={setSelectedCatId}
        />

        <DatePicker
          label="Date Avoided"
          value={savedDate}
          onChange={setSavedDate}
        />

        <Input
          label="Self-control Note"
          value={note}
          onChangeText={setNote}
          placeholder="e.g. Already had similar shoes"
          className="bg-slate-50 border border-slate-200"
        />

        <Button
          title="Log Savings"
          disabled={!canSave || !!savingError}
          loading={writing}
          onPress={handleSave}
          variant="primary"
          className="mt-4"
        />
      </Modal>
    </SafeAreaView>
  );
};
