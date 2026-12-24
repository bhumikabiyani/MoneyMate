import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, RefreshControl, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Pencil, ReceiptText, Search, SearchX, Share2, SlidersHorizontal, Trash2 } from 'lucide-react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { Chip } from '../components/ui/Chip';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { PressableScale } from '../components/ui/PressableScale';
import { Text } from '../components/ui/Text';
import { useTheme } from '../theme/ThemeProvider';
import { distinctCategoryNames } from '../utils/categoryNames';
import { buildSpaceHistoryCsv, emptyHistoryFilters, spaceHistory, type SpaceHistoryFilters, type SpaceTransaction } from '../services/spaceCalculations';
import { SpaceLoadContent, SpaceSwitcher } from './spaces/SpaceControls';
import { ActivityRow, DayHeader, TransactionSheet } from './spaces/activity';
import { dayTotals } from '../services/dayTotals';
import { CategoryGlyph } from '../components/ui/CategoryGlyph';
import { SwipeRow } from '../components/ui/SwipeRow';
import type { SpaceEntryAction } from '../navigation/types';
import Animated from 'react-native-reanimated';
import { useStaggerIn } from '../components/ui/stagger';
import { useSpaces } from './spaces/SpaceWorkspace';
import { useHistoryPages, useSpaceRead } from './spaces/useSpaceRead';
import type { ScreenReads } from '../services/screenData';
import { SpaceAccessError } from '../services/spaces';

export function HistoryScreen({ openEntry }: {
  /** Opens the entry's space and starts its edit or delete there, with that space's checks. */
  openEntry?(spaceId: string, entry: SpaceEntryAction): void;
} = {}) {
  const { accountId, index, scope, reads, canExport, isCurrentSnapshot, refresh, refreshing, invalidateAccess, financialRevision } = useSpaces();
  // Who may change an entry: its author, or an owner or admin of its (active, not archived) space.
  const canChange = (spaceId: string, createdBy: string | null | undefined) => {
    const space = index?.spaces.get(spaceId);
    const me = index?.members.get(spaceId)?.find((member) => member.user_id === accountId && member.status === 'active');
    return !!space && !space.is_archived && !!me && !!createdBy && (createdBy === accountId || me.role === 'owner' || me.role === 'admin');
  };
  const { colors } = useTheme();
  const [opened, setOpened] = useState<SpaceTransaction | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [filters, setFilters] = useState(emptyHistoryFilters);
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const update = (key: keyof SpaceHistoryFilters, value: string) => setFilters((previous) => ({ ...previous, [key]: value }));
  const choices = useMemo(() => {
    if (!index) return { categories: [], profiles: [] };
    if (scope === null) return { categories: distinctCategoryNames(index.data.categories, (id) => index.spaces.get(id)?.name), profiles: index.data.profiles };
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
  const filterCount = [applied.categoryId, applied.payerId, applied.min.trim() || applied.max.trim()].filter(Boolean).length;
  const fetchHistory = useCallback((reader: ScreenReads, id: string) => reader.history(id, scope, applied), [scope, applied]);
  const filterKey = JSON.stringify(['history', scope, applied]);
  const currentFilter = useRef(filterKey);
  currentFilter.current = filterKey;
  // Opening a space changes the scope under this tab too. Don't load that until the tab is on screen.
  const visible = useIsFocused();
  const request = useSpaceRead(visible || scope === null ? filterKey : null, fetchHistory, financialRevision('history', scope));
  const pager = useHistoryPages(request.data ?? undefined, request.key, (cursor) => {
    if (!reads) throw new Error('History reads are unavailable.');
    return reads.history(accountId, scope, applied, cursor);
  });
  const fixtureRows = useMemo(() => !reads && index ? spaceHistory(index, scope, applied) : [], [reads, index, scope, applied]);
  const rows = reads ? pager.rows ?? request.held?.rows ?? [] : fixtureRows;
  // Each day's expenses as listed (rows show full amounts here; settlements left out).
  // Rows rise in when the list first shows, or for another space or search; never while scrolling or paging.
  const enterRow = useStaggerIn(rows.length ? JSON.stringify([scope, applied]) : null);
  const totals = useMemo(() => dayTotals(rows, (item) => item.row.amount, reads ? pager.hasMore : false), [rows, reads, pager.hasMore]);
  const memberName = (id: string) => {
    const profile = index?.profiles.get(id);
    return id === accountId ? 'You' : profile?.deleted_at ? 'Deleted user' : profile?.display_name ?? 'Unknown member';
  };
  const hasSavings = reads ? !!(request.data ?? request.held)?.hasSavings : scope === null && !hasFilters && !!index?.data.savings.length;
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

  return <View className="flex-1 bg-canvas">
    <View className="px-5 pt-3 pb-3 flex-row justify-between items-center">
      <Text variant="title" accessibilityRole="header">Activity</Text>
      <PressableScale accessibilityRole="button" accessibilityLabel="Export CSV" accessibilityState={{ disabled: !canShare, busy: exporting }}
        disabled={!canShare || exporting} onPress={chooseExport}
        className={`h-11 px-4 rounded-full bg-surface border border-line flex-row items-center ${canShare ? '' : 'opacity-50'}`}>
        {exporting ? <ActivityIndicator size="small" color={colors.primary} /> : <Icon icon={Share2} size={18} />}
        <Text variant="label" weight="bold" className="ml-2">Export</Text>
      </PressableScale>
    </View>
    <View className="px-5 pb-2 flex-row items-center">
      <Input placeholder="Search titles and notes" accessibilityLabel="Search activity" value={filters.search} returnKeyType="search"
        onChangeText={(value) => update('search', value)} containerClassName="mb-0 flex-1 mr-2" icon={<Icon icon={Search} size={18} color="muted" />} />
      <PressableScale accessibilityRole="button" accessibilityLabel={filterCount ? `Filters, ${filterCount} on` : 'Filters'} onPress={() => setModalVisible(true)}
        className={`w-12 h-12 rounded-control border items-center justify-center ${filterCount ? 'bg-primary-soft border-primary' : 'bg-surface border-line'}`}>
        <Icon icon={SlidersHorizontal} size={20} color={filterCount ? 'primary' : 'ink'} />
      </PressableScale>
    </View>
    <SpaceSwitcher onSwitch={() => setFilters((previous) => ({ ...previous, categoryId: '', payerId: '' }))} />
    <SpaceLoadContent title="Couldn't load your activity" readView={request.view} held={request.held} retryRead={() => void request.load(true)}>
      <FlatList data={rows} keyExtractor={({ kind, row }) => `${kind}:${row.id}`} className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40 }} showsVerticalScrollIndicator={false}
        initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} colors={[colors.primary]} tintColor={colors.primary}
          onRefresh={() => void refresh({ force: true, refreshing: true })} />}
        renderItem={({ item, index: position }) => {
          const space = index?.spaces.get(item.row.space_id);
          return <Animated.View entering={enterRow(position)}>
            <DayHeader date={item.row.date} previous={rows[position - 1]?.row.date} totals={totals} />
            <SwipeRow background={colors.canvas} actions={openEntry && canChange(item.row.space_id, item.row.created_by) ? [
              ...(item.kind === 'expense' ? [{ label: 'Edit', icon: Pencil, tone: 'primary' as const,
                onPress: () => openEntry(item.row.space_id, { kind: 'expense', id: item.row.id, action: 'edit' }) }] : []),
              { label: 'Delete', icon: Trash2, tone: 'owe' as const,
                onPress: () => openEntry(item.row.space_id, { kind: item.kind, id: item.row.id, action: 'delete' }) },
            ] : []}>
              <ActivityRow item={item} accountId={accountId} memberName={memberName} shared={space?.type === 'shared'} share={null}
                category={item.kind === 'expense' ? index?.categories.get(item.row.category_id) : undefined}
                spaceName={scope === null ? space?.name : undefined} onPress={() => setOpened(item)} />
            </SwipeRow>
          </Animated.View>;
        }}
        ListEmptyComponent={hasFilters
          ? <EmptyState icon={<Icon icon={SearchX} size={28} color="primary" />} title="No matches" hint="Try a different search or fewer filters."
            action={<Button title="Clear search and filters" variant="outline" size="sm" onPress={() => setFilters(emptyHistoryFilters)} />} />
          : <EmptyState icon={<Icon icon={ReceiptText} size={28} color="primary" />} title="Nothing here yet" hint="Expenses and settlements show up here." />}
        onEndReached={pager.error ? undefined : pager.loadMore}
        ListFooterComponent={pager.hasMore ? <Button title={pager.error ? 'Retry loading activity' : 'Load more'}
          variant="outline" size="sm" className="mt-3" loading={pager.pending} onPress={pager.loadMore} /> : null} />
    </SpaceLoadContent>
    {opened && <TransactionSheet item={opened} memberName={memberName} share={null} onClose={() => setOpened(null)}
      spaceName={index?.spaces.get(opened.row.space_id)?.name}
      category={opened.kind === 'expense' ? index?.categories.get(opened.row.category_id) : undefined} />}
    <Modal visible={modalVisible} onClose={() => setModalVisible(false)} title="Filters" footer={<View className="flex-row gap-3">
      <Button title="Clear" variant="outline" className="flex-1" disabled={!filterCount}
        onPress={() => setFilters((previous) => ({ ...emptyHistoryFilters, search: previous.search }))} />
      <Button title="Show results" className="flex-1" onPress={() => setModalVisible(false)} />
    </View>}>
      <FilterChoices title="Paid by" selected={applied.payerId} onSelect={(value) => update('payerId', value)}
        options={[{ id: '', label: 'Everyone' }, ...choices.profiles.map((profile) => ({ id: profile.id, label: memberName(profile.id) }))]} />
      <FilterChoices title="Category" selected={applied.categoryId} onSelect={(value) => update('categoryId', value)}
        options={[{ id: '', label: 'All categories' }, ...choices.categories.map((category) => ({ id: category.id, label: category.name, icon: category.icon }))]} />
      <View className="flex-row gap-3">
        <Input label="From ₹" placeholder="Any" value={filters.min} onChangeText={(value) => update('min', value)} keyboardType="decimal-pad" containerClassName="flex-1" />
        <Input label="Up to ₹" placeholder="Any" value={filters.max} onChangeText={(value) => update('max', value)} keyboardType="decimal-pad" containerClassName="flex-1" />
      </View>
    </Modal>
  </View>;
}

function FilterChoices({ title, options, selected, onSelect }: {
  title: string; options: { id: string; label: string; icon?: string }[]; selected: string; onSelect(id: string): void;
}) {
  const { colors } = useTheme();
  return <View className="mb-5">
    <Text variant="overline" tone="muted" className="mb-2">{title}</Text>
    <View className="flex-row flex-wrap gap-2">
      {options.map(({ id, label, icon }) => <Chip key={id} label={label} selected={selected === id} onPress={() => onSelect(id)}
        leading={icon === undefined ? undefined
          : <CategoryGlyph categoryId={id} icon={icon} size={16} color={selected === id ? colors.onPrimary : undefined} />} />)}
    </View>
  </View>;
}
