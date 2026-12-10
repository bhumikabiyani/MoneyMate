import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useUser } from '../hooks/useUser';
import { DBService } from '../services/db';
import { Expense } from '../types';
import { Card } from '../components/Card';
import { Input } from '../components/Input';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { useIsFocused } from '@react-navigation/native';
import { LoadErrorCard, StaleDataBanner } from '../components/LoadError';
import { useLatestLoad } from '../hooks/useLatestLoad';
import { deriveLoadView } from '../utils/latestLoad';
import { buildHistoryCsv, filterHistoryExpenses, hasActiveHistoryFilters } from '../services/screenCalculations';
import { EMPTY_HISTORY, fetchHistoryData, HistoryData } from '../services/screenData';

// Created once: constructing Intl formatters per row is expensive on Hermes.
const ROW_DATE_FMT = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const CSV_DATE_FMT = new Intl.DateTimeFormat('en-IN');
const formatCsvDate = (d: Date) => CSV_DATE_FMT.format(d);

export const HistoryScreen: React.FC = () => {
  const { user } = useUser();
  const isFocused = useIsFocused();

  // Data
  const { state: loadState, run } = useLatestLoad<HistoryData>();
  const userId = user?.id;
  const loadKey = `history:${userId ?? ''}`;
  const view = deriveLoadView(loadState, loadKey);
  const data = view.kind === 'content' ? view.data : EMPTY_HISTORY;
  const { expenses, settlements, savings, groups, categories, members } = data;

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  
  // Active filters
  const [selectedGroupId, setSelectedGroupId] = useState('all');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [selectedPayerId, setSelectedPayerId] = useState('all');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');

  const loadHistoryData = useCallback(
    (force = false) => {
      if (!userId) return Promise.resolve();
      return run(`history:${userId}`, () => fetchHistoryData(userId), { force });
    },
    [userId, run]
  );

  useEffect(() => {
    if (userId && isFocused) {
      loadHistoryData();
    }
  }, [userId, isFocused, loadHistoryData]);

  const filters = { searchQuery, groupId: selectedGroupId, categoryId: selectedCategoryId, payerId: selectedPayerId, minAmount, maxAmount };
  const filtersActive = hasActiveHistoryFilters(filters);

  const filteredExpenses = useMemo(
    () => filterHistoryExpenses(expenses, filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expenses, searchQuery, selectedGroupId, selectedCategoryId, selectedPayerId, minAmount, maxAmount]
  );

  // O(1) lookups instead of Array.find per rendered row
  const groupNameById = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);
  const categoryIconById = useMemo(() => new Map(categories.map((c) => [c.id, c.icon])), [categories]);
  const memberNameById = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);

  const resetFilters = () => {
    setSelectedGroupId('all');
    setSelectedCategoryId('all');
    setSelectedPayerId('all');
    setMinAmount('');
    setMaxAmount('');
    setSearchQuery('');
  };

  // ==========================================
  // EXPORT TO CSV ENGINE (MILESTONE 13)
  // ==========================================
  const handleExportCSV = async () => {
    if (view.kind !== 'content') {
      // Never export an empty/partial file because the data failed to load
      Alert.alert('Not Loaded Yet', 'Your transactions have not loaded. Please try again in a moment.');
      return;
    }
    if (expenses.length === 0 && settlements.length === 0 && savings.length === 0) {
      Alert.alert('No Data', 'There is no tracking data to export.');
      return;
    }

    try {
      const csvContent = buildHistoryCsv({
        expenses,
        settlements,
        savings,
        groups,
        members,
        categories,
        formatDate: formatCsvDate,
      });

      // Write file locally
      const fileUri = `${FileSystem.cacheDirectory}MoneyMate_Export.csv`;
      await FileSystem.writeAsStringAsync(fileUri, csvContent, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      // Check if sharing is available
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'text/csv',
          dialogTitle: 'Export MoneyMate Data',
          UTI: 'public.comma-separated-values-text',
        });
      } else {
        Alert.alert('Sharing Unavailable', 'No sharing support found on this device.');
      }

    } catch (error) {
      console.error(error);
      Alert.alert('Error', 'Failed to generate CSV export.');
    }
  };

  const renderExpense = useCallback(
    ({ item: exp }: { item: Expense }) => {
      const dateString = ROW_DATE_FMT.format(new Date(exp.date));
      const gpName = groupNameById.get(exp.group_id) || 'Unknown';
      const payerName = exp.paid_by === userId ? 'You' : memberNameById.get(exp.paid_by) || 'Unknown';

      return (
        <Card variant="outline" className="bg-white border-slate-200/50 mb-3 p-4">
          <View className="flex-row items-center">
            <View className="w-10 h-10 rounded-full bg-slate-100 items-center justify-center mr-3.5">
              <Text className="text-lg">{categoryIconById.get(exp.category_id) || '🏷️'}</Text>
            </View>
            <View className="flex-1 mr-2">
              <Text className="text-slate-800 text-sm font-bold">{exp.title}</Text>
              <Text className="text-slate-400 text-[10px] mt-0.5 font-semibold">
                Group: {gpName}
              </Text>
              <Text className="text-slate-400 text-[10px] mt-0.5 font-medium">
                Paid by {payerName} • {dateString}
              </Text>
              {exp.notes ? (
                <Text
                  className="text-slate-500 text-[10px] mt-1 font-normal italic bg-slate-50 px-1.5 py-0.5 rounded border border-slate-100 self-start"
                  numberOfLines={1}
                >
                  {exp.notes.length > 50 ? `${exp.notes.substring(0, 50)}...` : exp.notes}
                </Text>
              ) : null}
            </View>
            <View className="items-end">
              <Text className="text-slate-800 text-sm font-black">₹{exp.amount.toLocaleString('en-IN')}</Text>
            </View>
          </View>
        </Card>
      );
    },
    [groupNameById, categoryIconById, memberNameById, userId]
  );

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 bg-white border-b border-slate-100 flex-row justify-between items-center">
        <View>
          <Text className="text-slate-500 text-xs font-semibold uppercase tracking-wider">Transactions</Text>
          <Text className="text-2xl font-black text-slate-800 tracking-tight">Search & Export</Text>
        </View>
        <TouchableOpacity
          onPress={handleExportCSV}
          className="bg-primary-100 px-4 py-2 rounded-xl"
        >
          <Text className="text-primary-700 text-xs font-bold uppercase">Export CSV</Text>
        </TouchableOpacity>
      </View>

      {/* Search Input Bar */}
      <View className="bg-white border-b border-slate-200/50 px-5 py-3 flex-row items-center">
        <Input
          placeholder="Search by description (e.g. pizza)..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          containerClassName="mb-0 flex-1 mr-3"
          className="bg-slate-50 border border-slate-200 py-2.5 rounded-xl text-xs"
        />
        <TouchableOpacity
          onPress={() => setFilterModalVisible(true)}
          className={`h-11 px-3.5 rounded-xl border items-center justify-center flex-row ${
            filtersActive
              ? 'bg-primary-50 border-primary-500'
              : 'bg-slate-50 border-slate-200'
          }`}
        >
          <Text className="text-base mr-1">⚙️</Text>
          <Text className="text-xs text-slate-600 font-bold">Filter</Text>
        </TouchableOpacity>
      </View>

      {view.kind === 'loading' ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#22c55e" />
        </View>
      ) : view.kind === 'error' ? (
        <View className="flex-grow px-5 pt-4">
          <LoadErrorCard
            title="Couldn't load your transactions"
            error={view.error}
            onRetry={() => loadHistoryData(true)}
          />
        </View>
      ) : (
        <FlatList
          data={filteredExpenses}
          keyExtractor={(item) => item.id}
          renderItem={renderExpense}
          showsVerticalScrollIndicator={false}
          className="flex-grow px-5 pt-4"
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              {view.staleError != null && <StaleDataBanner onRetry={() => loadHistoryData(true)} />}

              {/* Active Filter Indicators Pill Box */}
              {filtersActive && (
                <View className="flex-row justify-between items-center bg-slate-200/50 border border-slate-200 p-3 rounded-2xl mb-4">
                  <Text className="text-slate-600 text-[10px] font-bold uppercase">Active Filters</Text>
                  <TouchableOpacity onPress={resetFilters}>
                    <Text className="text-primary-600 text-[10px] font-bold uppercase">Clear All</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          }
          ListEmptyComponent={
            <Card variant="outline" className="items-center justify-center py-12 bg-white border-slate-200 border-dashed">
              <Text className="text-4xl mb-2">🔍</Text>
              <Text className="text-slate-700 font-bold text-sm">No transactions found</Text>
              <Text className="text-slate-400 text-xs text-center mt-1 px-8">
                Try expanding your search query or removing active filters.
              </Text>
            </Card>
          }
          ListFooterComponent={<View className="h-10" />}
        />
      )}

      {/* FILTER BUILDER MODAL */}
      <Modal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        title="Filter Transactions"
      >
        {/* Group Selector dropdown list */}
        <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Group</Text>
        <View className="flex-row flex-wrap mb-4">
          <TouchableOpacity
            onPress={() => setSelectedGroupId('all')}
            className={`px-3 py-2 rounded-xl mr-2 mb-2 ${
              selectedGroupId === 'all' ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'
            }`}
          >
            <Text className="text-xs font-semibold text-slate-700">All Groups</Text>
          </TouchableOpacity>
          {groups.map((g) => (
            <TouchableOpacity
              key={g.id}
              onPress={() => setSelectedGroupId(g.id)}
              className={`px-3 py-2 rounded-xl mr-2 mb-2 ${
                selectedGroupId === g.id ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'
              }`}
            >
              <Text className="text-xs font-semibold text-slate-700" numberOfLines={1}>
                {g.name}{g.is_archived ? ' (Archived)' : ''}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Category Selector list */}
        <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Category</Text>
        <View className="flex-row flex-wrap mb-4">
          <TouchableOpacity
            onPress={() => setSelectedCategoryId('all')}
            className={`px-3 py-2 rounded-xl mr-2 mb-2 ${
              selectedCategoryId === 'all' ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'
            }`}
          >
            <Text className="text-xs font-semibold text-slate-700">All Categories</Text>
          </TouchableOpacity>
          {categories.map((c) => (
            <TouchableOpacity
              key={c.id}
              onPress={() => setSelectedCategoryId(c.id)}
              className={`px-3 py-2 rounded-xl mr-2 mb-2 ${
                selectedCategoryId === c.id ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'
              }`}
            >
              <Text className="text-xs font-semibold text-slate-700">
                {c.icon} {c.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Paid By selector list */}
        <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">Paid By</Text>
        <View className="flex-row flex-wrap mb-4">
          <TouchableOpacity
            onPress={() => setSelectedPayerId('all')}
            className={`px-3 py-2 rounded-xl mr-2 mb-2 ${
              selectedPayerId === 'all' ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'
            }`}
          >
            <Text className="text-xs font-semibold text-slate-700">Everyone</Text>
          </TouchableOpacity>
          {members.map((m) => (
            <TouchableOpacity
              key={m.id}
              onPress={() => setSelectedPayerId(m.id)}
              className={`px-3 py-2 rounded-xl mr-2 mb-2 ${
                selectedPayerId === m.id ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'
              }`}
            >
              <Text className="text-xs font-semibold text-slate-700">
                {m.id === user?.id ? 'You' : m.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Amount range picker input */}
        <Text className="text-slate-600 text-xs font-semibold mb-2.5 uppercase tracking-wider">Amount Range (₹)</Text>
        <View className="flex-row justify-between mb-6">
          <Input
            placeholder="Min amount"
            value={minAmount}
            onChangeText={setMinAmount}
            keyboardType="numeric"
            containerClassName="w-[47%] mb-0"
            className="bg-slate-50 border border-slate-200 rounded-xl"
          />
          <Input
            placeholder="Max amount"
            value={maxAmount}
            onChangeText={setMaxAmount}
            keyboardType="numeric"
            containerClassName="w-[47%] mb-0"
            className="bg-slate-50 border border-slate-200 rounded-xl"
          />
        </View>

        <Button
          title="Apply Filters"
          onPress={() => setFilterModalVisible(false)}
          variant="primary"
        />
      </Modal>
    </SafeAreaView>
  );
};
