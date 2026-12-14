import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl, Text, TouchableOpacity, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { buildSpaceHistoryCsv, emptyHistoryFilters, spaceHistory, type SpaceHistoryFilters } from '../services/spaceCalculations';
import { SpaceLoadContent, SpaceSwitcher, formatMoney, formatTransactionDate } from './spaces/SpaceControls';
import { useSpaces } from './spaces/SpaceWorkspace';
import { useHistoryPages, useSpaceRead } from './spaces/useSpaceRead';
import type { ScreenReads } from '../services/screenData';
import { SpaceAccessError } from '../services/spaces';

export function HistoryScreen() {
  const { accountId, index, scope, reads, canExport, isCurrentSnapshot, refresh, refreshing, invalidateAccess, financialRevision } = useSpaces();
  const [modalVisible, setModalVisible] = useState(false);
  const [filters, setFilters] = useState(emptyHistoryFilters);
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const update = (key: keyof SpaceHistoryFilters, value: string) => setFilters((previous) => ({ ...previous, [key]: value }));
  const choices = useMemo(() => {
    if (!index) return { categories: [], profiles: [] };
    if (scope === null) return { categories: index.data.categories, profiles: index.data.profiles };
    const memberIds = new Set((index.members.get(scope) ?? []).map((member) => member.user_id));
    return {
      categories: index.data.categories.filter((category) => category.space_id === null || category.space_id === scope),
      profiles: index.data.profiles.filter((profile) => memberIds.has(profile.id)),
    };
  }, [index, scope]);
  const applied = useMemo(() => ({
    ...filters,
    categoryId: choices.categories.some((category) => category.id === filters.categoryId) ? filters.categoryId : '',
    payerId: choices.profiles.some((profile) => profile.id === filters.payerId) ? filters.payerId : '',
  }), [filters, choices]);
  const hasFilters = Object.values(applied).some((value) => value.trim() !== '');
  const fetchHistory = useCallback((reader: ScreenReads, id: string) => reader.history(id, scope, applied), [scope, applied]);
  const filterKey = JSON.stringify(['history', scope, applied]);
  const currentFilter = useRef(filterKey);
  currentFilter.current = filterKey;
  const request = useSpaceRead(filterKey, fetchHistory, financialRevision('history', scope));
  const pager = useHistoryPages(request.data ?? undefined, request.key, (cursor) => {
    if (!reads) throw new Error('History reads are unavailable.');
    return reads.history(accountId, scope, applied, cursor);
  });
  const fixtureRows = useMemo(() => !reads && index ? spaceHistory(index, scope, applied) : [], [reads, index, scope, applied]);
  const rows = reads ? pager.rows ?? [] : fixtureRows;
  const memberName = (id: string) => {
    const profile = index?.profiles.get(id);
    return id === accountId ? 'You' : profile?.deleted_at ? 'Deleted user' : profile?.display_name ?? 'Unknown member';
  };
  const hasSavings = reads ? !!request.data?.hasSavings : scope === null && !hasFilters && !!index?.data.savings.length;
  const canShare = canExport && (!reads || (request.view?.kind === 'content' && !request.view.staleError));

  async function exportCsv(includeSavings: boolean) {
    const isCurrentExport = () => isCurrentSnapshot() && currentFilter.current === filterKey;
    if (!index || !canShare || exportLock.current || !isCurrentExport()) return;
    if (!rows.length && !(includeSavings && hasSavings)) {
      Alert.alert('No data', 'There are no matching transactions to export.');
      return;
    }
    exportLock.current = true;
    setExporting(true);
    let uri: string | undefined;
    try {
      const supported = await Sharing.isAvailableAsync();
      if (!isCurrentExport()) return;
      if (!supported || !FileSystem.cacheDirectory) {
        Alert.alert('Sharing unavailable', 'This device cannot share a CSV file.');
        return;
      }
      const full = reads ? await reads.historyExport(accountId, scope, applied, includeSavings && hasSavings) : null;
      if (!isCurrentExport()) return;
      uri = `${FileSystem.cacheDirectory}MoneyMate_Export_${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(uri, buildSpaceHistoryCsv(full?.index ?? index, scope, full?.transactions ?? rows, includeSavings && hasSavings), {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (isCurrentExport()) await Sharing.shareAsync(uri, {
        mimeType: 'text/csv', dialogTitle: 'Export MoneyMate data', UTI: 'public.comma-separated-values-text',
      });
    } catch (error) {
      if (isCurrentExport()) {
        if (error instanceof SpaceAccessError) invalidateAccess();
        Alert.alert('Export failed', 'Could not generate the CSV. Please try again.');
      }
    } finally {
      if (uri) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      exportLock.current = false;
      setExporting(false);
    }
  }

  function chooseExport() {
    if (!canShare || exportLock.current || !isCurrentSnapshot()) return;
    if (!hasSavings) {
      void exportCsv(false);
      return;
    }
    Alert.alert('Export CSV', 'Choose whether to include your private Saved Instead entries in this file.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Transactions only', onPress: () => void exportCsv(false) },
      { text: 'Include savings', onPress: () => void exportCsv(true) },
    ]);
  }

  return <View className="flex-1 bg-slate-50">
    <View className="pt-4 pb-3 bg-white border-b border-slate-100">
      <View className="px-6 mb-3 flex-row justify-between items-center">
        <View>
          <Text className="text-slate-500 text-xs font-semibold uppercase tracking-wider">Transactions</Text>
          <Text className="text-2xl font-black text-slate-800 tracking-tight">Search &amp; Export</Text>
        </View>
        <Button title="Export CSV" size="sm" variant="secondary" disabled={!canShare} loading={exporting} onPress={chooseExport} />
      </View>
      <SpaceSwitcher onSwitch={() => setFilters((previous) => ({ ...previous, categoryId: '', payerId: '' }))} />
    </View>
    <View className="bg-white border-b border-slate-200/50 px-5 py-3 flex-row items-center">
      <Input placeholder="Search transactions" value={filters.search} onChangeText={(value) => update('search', value)}
        containerClassName="mb-0 flex-1 mr-3" className="bg-slate-50 border border-slate-200 py-2.5 rounded-xl text-xs" />
      <Button title="Filter" variant="outline" size="sm" onPress={() => setModalVisible(true)} />
    </View>
    <SpaceLoadContent title="Couldn't load your transactions" readView={request.view} retryRead={() => void request.load(true)}>
      <FlatList data={rows} keyExtractor={({ kind, row }) => `${kind}:${row.id}`} className="px-5 pt-4"
        initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh({ force: true, refreshing: true })} />}
        ListHeaderComponent={hasFilters ? <View className="flex-row justify-between items-center bg-slate-200/50 p-3 rounded-2xl mb-4">
          <Text className="text-slate-600 text-xs font-bold">Active filters</Text>
          <Button title="Clear filters" variant="ghost" size="sm" onPress={() => setFilters(emptyHistoryFilters)} />
        </View> : null}
        renderItem={({ item }) => (
          <Card variant="outline" className="bg-white border-slate-200/50 mb-3 p-4">
            <View className="flex-row items-center">
              <View className="w-10 h-10 rounded-full bg-slate-100 items-center justify-center mr-3.5">
                <Text className="text-lg">{item.kind === 'expense' ? index?.categories.get(item.row.category_id)?.icon ?? '🏷️' : '↔'}</Text>
              </View>
              <View className="flex-1 mr-2">
                <Text className="text-slate-800 text-sm font-bold">{item.kind === 'expense' ? item.row.title : 'Settlement'}</Text>
                <Text className="text-slate-500 text-xs">{index?.spaces.get(item.row.space_id)?.name}</Text>
                <Text className="text-slate-500 text-xs">
                  {item.kind === 'expense' ? `Paid by ${memberName(item.row.paid_by)}` : `${memberName(item.row.paid_by)} → ${memberName(item.row.paid_to)}`}
                  {' · '}{formatTransactionDate(item.row.date)}
                </Text>
                {(item.kind === 'expense' ? item.row.notes : item.row.note) ? <Text numberOfLines={1} className="text-slate-500 text-xs italic">
                  {item.kind === 'expense' ? item.row.notes : item.row.note}
                </Text> : null}
              </View>
              <Text className="text-slate-800 text-sm font-black">{formatMoney(item.row.amount)}</Text>
            </View>
          </Card>
        )}
        ListEmptyComponent={<Card variant="outline" className="items-center py-12"><Text className="text-slate-600">No transactions found</Text></Card>}
        onEndReached={pager.error ? undefined : pager.loadMore}
        ListFooterComponent={pager.hasMore ? <Button title={pager.error ? 'Retry loading transactions' : 'Load more'}
          variant="outline" size="sm" loading={pager.pending} onPress={pager.loadMore} /> : <View className="h-10" />} />
    </SpaceLoadContent>
    <Modal visible={modalVisible} onClose={() => setModalVisible(false)} title="Filter transactions">
      <FilterChoices title="Category" selected={applied.categoryId} onSelect={(value) => update('categoryId', value)}
        options={[{ id: '', label: 'All categories' }, ...choices.categories.map((category) => ({ id: category.id, label: `${category.icon} ${category.name}` }))]} />
      <FilterChoices title="Paid by" selected={applied.payerId} onSelect={(value) => update('payerId', value)}
        options={[{ id: '', label: 'Everyone' }, ...choices.profiles.map((profile) => ({
          id: profile.id, label: memberName(profile.id),
        }))]} />
      <View className="flex-row justify-between mb-4">
        <Input label="Min amount" value={filters.min} onChangeText={(value) => update('min', value)} keyboardType="decimal-pad" containerClassName="w-[47%]" />
        <Input label="Max amount" value={filters.max} onChangeText={(value) => update('max', value)} keyboardType="decimal-pad" containerClassName="w-[47%]" />
      </View>
      <Button title="Apply filters" onPress={() => setModalVisible(false)} />
    </Modal>
  </View>;
}

function FilterChoices({ title, options, selected, onSelect }: {
  title: string; options: { id: string; label: string }[]; selected: string; onSelect(id: string): void;
}) {
  return <>
    <Text className="text-slate-600 text-xs font-semibold mb-2 uppercase tracking-wider">{title}</Text>
    <View className="flex-row flex-wrap mb-4">
      {options.map(({ id, label }) => <TouchableOpacity key={id} accessibilityRole="button" accessibilityState={{ selected: selected === id }}
        className={`px-3 py-2 rounded-xl mr-2 mb-2 ${selected === id ? 'bg-primary-100 border border-primary-500' : 'bg-slate-100'}`}
        onPress={() => onSelect(id)}><Text className="text-xs font-semibold text-slate-700">{label}</Text></TouchableOpacity>)}
    </View>
  </>;
}
