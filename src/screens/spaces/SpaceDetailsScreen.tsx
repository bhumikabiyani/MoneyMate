import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Archive, ArchiveRestore, ChevronLeft, Ellipsis, Pencil, Plus, ReceiptText, Trash2 } from 'lucide-react-native';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { NewCategory } from '../../components/NewCategory';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { CategoryTile, ListRow, Tile } from '../../components/ui/ListRow';
import { MoneyText } from '../../components/ui/MoneyText';
import { PressableScale } from '../../components/ui/PressableScale';
import { SavedToast } from '../../components/ui/SavedToast';
import { SwipeRow } from '../../components/ui/SwipeRow';
import { SettledCelebration } from '../../components/ui/SettledCelebration';
import { settledOutcome, type Settled } from '../../services/settleUp';
import { Segmented } from '../../components/ui/Segmented';
import { Text } from '../../components/ui/Text';
import { useTheme } from '../../theme/ThemeProvider';
import { emptyHistoryFilters, spaceHistory, spaceLedger, type SpaceTransaction } from '../../services/spaceCalculations';
import { spacePermissions } from '../../services/spaces';
import { spaceSubtitle } from './spaceDisplay';
import { SpaceEditor, SpaceLoadContent, formatMoney } from './SpaceControls';
import { useSpaces } from './SpaceWorkspace';
import { useAddFlow } from './addFlow';
import { startingCategory } from '../../services/addPreferences';
import Animated, { FadeIn, FadeOut, LinearTransition, useReducedMotion } from 'react-native-reanimated';
import { motion } from '../../theme/tokens';
import { useStaggerIn } from '../../components/ui/stagger';
import { haptics } from '../../services/haptics';
import { MembersScreen } from '../members/MembersScreen';
import { LeaveSpaceButton } from '../members/LeaveSpaceButton';
import { useHistoryPages, useSpaceRead } from './useSpaceRead';
import type { ScreenReads } from '../../services/screenData';
import { ExpenseForm, SettlementForm, type ExpenseDraft } from './FinancialForms';
import { ActivityRow, DayHeader, Fact, TransactionSheet } from './activity';
import { dayTotals } from '../../services/dayTotals';
import { createExpenseEditorIntent } from './expenseEditorIntent';
import type { EditableExpense } from '../../services/financialInputs';
import { FinancialMutationError, type FinancialMutations } from '../../services/financialMutations';
import type { HistoryCursor } from '../../services/db';
import type { SpaceEntryAction, SpaceShortcut } from '../../navigation/types';

export function SpaceDetailsScreen({ spaceId, onBack, shortcut, onShortcut, entry, onEntry }: {
  spaceId: string; onBack(): void; shortcut?: SpaceShortcut; onShortcut?(): void;
  /** Edit or delete one entry as soon as the space is ready (from the all-spaces Activity tab). */
  entry?: SpaceEntryAction; onEntry?(): void;
}) {
  const { accountId, adapter, index, memberAdapter, canWrite, reads, mutate, refresh, refreshing,
    writer, canWriteFinancial, writeFinancial, writing, financialRevision, isCurrentSnapshot, isCurrentAccount } = useSpaces();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const addFlow = useAddFlow();
  // The Add expense button shrinks to "+" while the list scrolls down, so it never sits over amounts.
  const [compactAdd, setCompactAdd] = useState(false);
  const lastScrollY = useRef(0);
  type Tab = 'activity' | 'balances' | 'categories';
  const [tab, setTab] = useState<Tab>('activity');
  const [opened, setOpened] = useState<SpaceTransaction | null>(null);
  const [options, setOptions] = useState(false);
  const [saved, setSaved] = useState<{ id: number; message: string } | null>(null);
  const [celebration, setCelebration] = useState<(Settled & { id: number }) | null>(null);
  type Form = 'expense' | 'settlement' | EditableExpense | null;
  const [form, setFormState] = useState<Form>(null);
  const editor = useMemo(createExpenseEditorIntent, []);
  // The expense being written. It outlives the form, which unmounts while the space
  // can't be read and mounts again after Retry. Opening or closing a form drops it.
  const expenseDraft = useRef<ExpenseDraft | undefined>(undefined);
  const keepExpenseDraft = useCallback((draft: ExpenseDraft) => { expenseDraft.current = draft; }, []);
  const setForm = useCallback((next: Form) => {
    editor.cancel();
    expenseDraft.current = undefined;
    setFormState(next);
  }, [editor]);
  useEffect(() => () => editor.cancel(), [accountId, spaceId, editor]);
  const [pending, setPending] = useState<Awaited<ReturnType<FinancialMutations['pending']>> | null>(null);
  const [journalError, setJournalError] = useState(false);
  const [recheck, setRecheck] = useState(0);
  const destination = useMemo(() => ({ accountId, spaceId }), [accountId, spaceId]);
  const readRevision = financialRevision('details', spaceId);
  useEffect(() => {
    if (!writer) return;
    let current = true;
    setJournalError(false);
    void writer.pending(destination).then((entries) => {
      if (current && isCurrentAccount()) setPending(entries);
    }).catch(() => {
      if (current && isCurrentAccount()) {
        setPending(null);
        setJournalError(true);
      }
    });
    return () => { current = false; };
  }, [destination, isCurrentAccount, recheck, writer]);
  const [editing, setEditing] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [error, setError] = useState('');
  const space = index?.spaces.get(spaceId);
  const fetchDetails = useCallback((reader: ScreenReads, id: string) => reader.details(id, spaceId), [spaceId]);
  const request = useSpaceRead(space ? `details:${spaceId}` : null, fetchDetails, readRevision);
  const fixtureLedger = useMemo(() => !reads && index && space ? spaceLedger(index, space.id) : null, [reads, index, space]);
  const fixtureHistory = useMemo(() => !reads && index && space ? spaceHistory(index, space.id) : [], [reads, index, space]);
  // A write reloads the space. Keep the open form's people and categories meanwhile,
  // so creating a category never throws away a half-written expense. Only a reload
  // counts: after a failed or denied read there is nothing to fall back on.
  const held = useRef(request.data);
  if (request.view?.kind !== 'loading') held.current = request.data;
  const details = request.data ?? (request.view?.kind === 'loading' ? held.current : null);
  const ledger = reads ? details : fixtureLedger;
  const pager = useHistoryPages(request.data?.history, request.key, (cursor: HistoryCursor) => {
    if (!reads) throw new Error('Activity reads are unavailable.');
    return reads.history(accountId, spaceId, emptyHistoryFilters, cursor);
  });
  const history = reads ? pager.rows ?? request.held?.history.rows ?? [] : fixtureHistory;
  const profiles = useMemo(() => new Map(details?.profiles.map((profile) => [profile.id, profile])), [details]);
  const myShares = useMemo(() => new Map(details?.splits.filter((split) => split.user_id === accountId)
    .map((split) => [split.expense_id, split.amount_owed])), [details, accountId]);
  // What's already listed here, newest first: quick amounts and title → category suggestions in Add expense.
  const recentExpenses = useMemo(() => history.flatMap((item) => item.kind === 'expense'
    ? [{ title: item.row.title, amount: item.row.amount, category_id: item.row.category_id }] : []), [history]);
  // Rows rise in when this space's activity first shows; never while scrolling or paging.
  const enterRow = useStaggerIn(history.length ? spaceId : null);
  // Each day's spending here: your share in a shared space, the full amount in a personal one.
  const sharedSpace = space?.type === 'shared';
  const dayTotalsShown = useMemo(() => dayTotals(history, (item) => sharedSpace ? myShares.get(item.row.id) ?? null : item.row.amount,
    reads ? pager.hasMore : false), [history, sharedSpace, myShares, reads, pager.hasMore]);
  // An entry handed over by the all-spaces Activity tab: acted on once, when this space is ready.
  // The action is set further down (after the loading return), so it only exists once it can run.
  // It answers whether it ran: until writes are ready it waits, and this effect tries again on the next render.
  const runEntry = useRef<((entry: SpaceEntryAction) => boolean) | null>(null);
  const handledEntry = useRef<SpaceEntryAction | null>(null);
  useEffect(() => {
    if (!entry || handledEntry.current === entry || !space || !pending || !request.data || !writer || !runEntry.current) return;
    if (!runEntry.current(entry)) return;
    handledEntry.current = entry; // once, even if this runs again before the cleared param arrives
    onEntry?.();
  });
  useEffect(() => {
    if (!shortcut || !space || !pending || !request.data || !writer) return;
    const possible = !space.is_archived && !pending.includes(shortcut) &&
      (shortcut === 'expense' || (space.type === 'shared' && request.data.memberships.filter((member) => member.status === 'active').length > 1));
    if (possible && isCurrentSnapshot()) setForm(shortcut);
    onShortcut?.();
  }, [shortcut, space, pending, request.data, writer, isCurrentSnapshot, onShortcut, setForm]);
  function goBack() {
    editor.cancel();
    onBack();
  }
  const back = <RoundButton label="Back" onPress={goBack}><Icon icon={ChevronLeft} size={22} strokeWidth={2} /></RoundButton>;
  if (!space || !index) return <View className="flex-1 px-5 pt-2">
    {back}
    <EmptyState title="This space is unavailable" hint="It may have been removed, or you may no longer be a member." />
  </View>;
  const members = details?.memberships ?? index.members.get(space.id) ?? [];
  const permissions = spacePermissions(space, members, accountId);
  const formerMembers = new Set(members.filter((member) => member.status !== 'active').map((member) => member.user_id));
  const memberName = (id: string) => {
    const profile = reads ? profiles.get(id) : index.profiles.get(id);
    return id === accountId ? 'You' : profile?.deleted_at ? 'Deleted user' : profile?.display_name ?? 'Unknown member';
  };
  const categories = details?.categories ?? [];
  const people = members.filter((member) => member.status === 'active' && profiles.get(member.user_id)?.deleted_at === null)
    .sort((a, b) => Number(b.user_id === accountId) - Number(a.user_id === accountId))
    .map((member) => ({ id: member.user_id, name: memberName(member.user_id),
      avatar: (reads ? profiles.get(member.user_id) : index.profiles.get(member.user_id))?.avatar }));
  const hasWriteAccess = !!writer && !permissions.readOnly;
  const enabled = hasWriteAccess && canWriteFinancial && request.view?.kind === 'content' && !request.view.staleError;
  const canManageEntry = (createdBy: string | null | undefined) => !!createdBy &&
    (createdBy === accountId || permissions.role === 'owner' || permissions.role === 'admin');
  const closeForm = () => { if (!writing) setForm(null); };

  async function apply(area: 'expense' | 'settlement' | 'category', action: (transport: FinancialMutations) => Promise<void>) {
    editor.cancel();
    try {
      await writeFinancial(area, spaceId, action);
      if (isCurrentAccount()) setForm(null);
    } catch (err) {
      if (isCurrentAccount()) {
        setError(err instanceof Error ? err.message : 'Could not apply the change.');
        // Someone settled first (#41), or the expense changed under the edit (#42): show
        // the message over the refreshed space instead of a form that can only fail again.
        if (err instanceof FinancialMutationError && (err.code === 'MM017' || staleEdit.has(err.code))) setForm(null);
        // A staged request is recovered through its immutable Retry action.
        const staged = await writer?.pending(destination).catch(() => null);
        if (staged) {
          setPending(staged);
          const slot = area === 'expense' && typeof form === 'object' && form !== null ? 'edit' : area;
          if (slot !== 'category' && staged.includes(slot)) setForm(null);
        }
      }
      throw err;
    } finally {
      if (isCurrentAccount()) setRecheck((value) => value + 1);
    }
  }

  const confirmSaved = (message: string) => {
    if (isCurrentAccount()) setSaved((previous) => ({ id: (previous?.id ?? 0) + 1, message }));
  };

  // Unlike apply(), this leaves the expense form open and lets it show the error.
  const createCategory = (name: string, icon: string) =>
    writeFinancial('category', spaceId, (transport) => transport.createCategory(destination, name, icon));

  function openEdit(id: string) {
    setError('');
    setOpened(null);
    if (!enabled || !writer || !isCurrentSnapshot()) return;
    void editor.open(id, {
      read: () => writer.expense(destination, id),
      isCurrent: isCurrentSnapshot,
      show: (baseline) => { if (canManageEntry(baseline.created_by)) setForm(baseline); },
      fail: (err) => setError(err instanceof Error ? err.message : 'Could not load this expense.'),
    });
  }

  function confirmDelete(table: 'expenses' | 'settlements' | 'categories', id: string, title: string) {
    editor.cancel();
    const area = table === 'expenses' ? 'expense' : table === 'settlements' ? 'settlement' : 'category';
    Alert.alert(`Delete ${title}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        setError('');
        setOpened(null);
        void apply(area, (transport) => transport.remove(destination, table, id)).catch(() => {});
      } },
    ]);
  }

  const run = (action: () => Promise<void>) => {
    setError('');
    void mutate(action).catch(() => setError('Could not apply the change. Check your access and try again.'));
  };

  const activeMembers = members.filter((member) => member.status === 'active');
  const shared = space.type === 'shared';
  const canSettle = shared && people.length > 1;
  const hasOptions = permissions.canManage || permissions.canLeave || permissions.ownerMustTransfer;
  const tabs: { value: Tab; label: string }[] = [{ value: 'activity', label: 'Activity' },
    ...(shared ? [{ value: 'balances' as const, label: 'Balances' }] : []), { value: 'categories', label: 'Categories' }];
  const categoryOf = (id: string) => categories.find((category) => category.id === id);
  const custom = categories.filter((category) => category.space_id === spaceId);
  const openExpense = opened?.kind === 'expense' ? opened.row : null;

  runEntry.current = ({ kind, id, action }) => {
    if (!hasWriteAccess || space.is_archived) {
      setError('This space can\'t be changed right now.');
      return true;
    }
    if (!enabled || !pending || (action === 'edit' && pending.includes('edit'))) return false;
    if (action === 'edit' && kind === 'expense') openEdit(id);
    else if (action === 'delete') confirmDelete(kind === 'expense' ? 'expenses' : 'settlements', id, kind === 'expense' ? 'this expense' : 'this settlement');
    return true;
  };

  return <View className="flex-1 bg-canvas">
    <View className="flex-row items-center justify-between px-5 py-2">
      {back}
      <View className="flex-row gap-2">
        {shared && memberAdapter && <PressableScale accessibilityRole="button" accessibilityLabel={`Members, ${activeMembers.length}`}
          onPress={() => { editor.cancel(); setShowMembers(true); }}
          className="h-11 pl-1.5 pr-3.5 rounded-full bg-surface border border-line flex-row items-center">
          {activeMembers.slice(0, 3).map((member, i) => <View key={member.user_id} style={{ marginLeft: i ? -12 : 0 }}>
            <MemberDot name={memberName(member.user_id)} emoji={(profiles.get(member.user_id) ?? index.profiles.get(member.user_id))?.avatar} />
          </View>)}
          <Text variant="label" weight="bold" className="ml-2">Members</Text>
        </PressableScale>}
        {hasOptions && <RoundButton label="Space options" onPress={() => { editor.cancel(); setOptions(true); }}>
          <Icon icon={Ellipsis} size={20} strokeWidth={2} /></RoundButton>}
      </View>
    </View>

    <SpaceLoadContent title="Couldn't load this space" readView={request.view} held={request.held} retryRead={() => void request.load(true)}>
      <FlatList data={tab === 'activity' ? history : []} keyExtractor={({ kind, row }) => `${kind}:${row.id}`}
        className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 110 + insets.bottom }}
        initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} showsVerticalScrollIndicator={false}
        scrollEventThrottle={32} onScroll={({ nativeEvent }) => {
          const y = nativeEvent.contentOffset.y;
          const moved = y - lastScrollY.current;
          lastScrollY.current = y;
          if (y < 40) setCompactAdd(false);
          else if (moved > 6) setCompactAdd(true);
          else if (moved < -6) setCompactAdd(false);
        }}
        refreshControl={<RefreshControl refreshing={refreshing} colors={[colors.primary]} tintColor={colors.primary}
          onRefresh={() => void refresh({ force: true, refreshing: true })} />}
        ListHeaderComponent={<>
          <Text variant="overline" tone="muted">{spaceSubtitle(space, shared ? activeMembers.length : undefined)}</Text>
          <Text variant="title" accessibilityRole="header" className="mb-3">{space.name}</Text>
          {space.is_archived && <Text variant="label" tone="gold" className="bg-gold-soft p-3 rounded-control mb-3">Archived · You can look back, but not add or change anything.</Text>}
          {error !== '' && <Text variant="label" tone="owe" accessibilityRole="alert" className="bg-owe-soft p-3 rounded-control mb-3">{error}</Text>}
          {shared && ledger && <BalanceHero accountId={accountId} net={ledger.balances.find((row) => row.user_id === accountId)?.net_balance ?? 0}
            debts={ledger.debts} memberName={memberName} onSettle={hasWriteAccess && canSettle ? () => { setError(''); setForm('settlement'); } : undefined}
            disabled={!enabled || !pending || pending.includes('settlement')} />}
          {hasWriteAccess && <>
            {journalError && <Button title="Retry checking saved requests" size="sm" variant="outline" className="mb-3"
              onPress={() => setRecheck((value) => value + 1)} />}
            {pending?.map((kind) => <Button key={kind} className="mb-3"
              title={`Retry saved ${kind === 'edit' ? 'expense edit' : kind}`} size="sm" variant="outline" disabled={!enabled}
              onPress={() => { setError(''); void apply(kind === 'settlement' ? 'settlement' : 'expense',
                (transport) => transport.retry(destination, kind)).catch(() => {}); }} />)}
          </>}
          <Segmented<Tab> options={tabs} value={tab} onChange={setTab} className="mb-2" />
          {tab === 'balances' && ledger && <Balances ledger={ledger} accountId={accountId} memberName={memberName}
            isFormer={(id) => formerMembers.has(id)} />}
          {tab === 'categories' && <View className="mt-2">
            {hasWriteAccess && <NewCategory spaceName={space.name} action="Add" disabled={!enabled} onCreate={createCategory} />}
            <Text variant="overline" tone="muted" className="mb-2">Added in this space</Text>
            {custom.length ? <View className="rounded-card bg-surface border border-line overflow-hidden">
              {custom.map((category, i) => <ListRow key={category.id} divider={i > 0} leading={<CategoryTile categoryId={category.id} icon={category.icon} />} title={category.name}
                trailing={hasWriteAccess && canManageEntry(category.created_by) ? <PressableScale accessibilityRole="button"
                  accessibilityLabel={`Delete category ${category.name}`} disabled={!enabled}
                  onPress={() => confirmDelete('categories', category.id, 'this category')} className="w-11 h-11 items-center justify-center">
                  <Icon icon={Trash2} size={20} color="muted" /></PressableScale> : undefined} />)}
            </View> : <Text tone="muted">None yet. The built-in categories are always available.</Text>}
          </View>}
        </>}
        renderItem={({ item, index: position }) => {
          return <Animated.View entering={enterRow(position)}>
            <DayHeader date={item.row.date} previous={history[position - 1]?.row.date} totals={dayTotalsShown}
              totalLabel={shared ? 'your share' : undefined} />
            <SwipeRow background={colors.canvas} disabled={!enabled}
              actions={hasWriteAccess && canManageEntry(item.row.created_by) ? [
                ...(item.kind === 'expense' && pending && !pending.includes('edit')
                  ? [{ label: 'Edit', icon: Pencil, tone: 'primary' as const, onPress: () => openEdit(item.row.id) }] : []),
                { label: 'Delete', icon: Trash2, tone: 'owe' as const, onPress: () => item.kind === 'expense'
                  ? confirmDelete('expenses', item.row.id, 'this expense') : confirmDelete('settlements', item.row.id, 'this settlement') },
              ] : []}>
              <ActivityRow item={item} accountId={accountId} memberName={memberName} shared={shared} share={shared ? myShares.get(item.row.id) ?? 0 : null}
                category={item.kind === 'expense' ? categoryOf(item.row.category_id) : undefined} onPress={() => setOpened(item)} />
            </SwipeRow>
          </Animated.View>;
        }}
        ListEmptyComponent={tab === 'activity' ? <EmptyState icon={<Icon icon={ReceiptText} size={28} color="primary" />} title="Nothing here yet"
          hint={hasWriteAccess ? 'Add the first expense and it shows up here.' : undefined} /> : null}
        onEndReached={tab !== 'activity' || pager.error ? undefined : pager.loadMore}
        ListFooterComponent={tab === 'activity' && pager.hasMore ? <Button title={pager.error ? 'Retry loading activity' : 'Load more'}
          variant="outline" size="sm" className="mt-3" loading={pager.pending} onPress={pager.loadMore} /> : null} />
      {showMembers && <MembersScreen spaceId={space.id} onClose={() => setShowMembers(false)} onLeft={goBack} />}
      {editing && permissions.canManage && <SpaceEditor space={space} enabled={canWrite} onClose={() => setEditing(false)}
        onSave={(name, kind) => mutate(async () => {
          await adapter.update(accountId, space.id, { name, kind });
          setEditing(false);
        })} />}
    </SpaceLoadContent>

    {hasWriteAccess && details && <AddButton bottom={insets.bottom + 16} compact={compactAdd} disabled={!enabled || !pending || pending.includes('expense')}
      onPress={() => { setError(''); setForm('expense'); }} />}

    {options && <Modal visible title={space.name} onClose={() => setOptions(false)}>
      {permissions.canManage && <View className="rounded-card bg-surface border border-line overflow-hidden mb-4">
        <ListRow leading={<Tile><Icon icon={Pencil} size={20} /></Tile>} title="Edit space" subtitle="Name and kind"
          onPress={canWrite ? () => { setOptions(false); setEditing(true); } : undefined} />
        <ListRow divider leading={<Tile><Icon icon={space.is_archived ? ArchiveRestore : Archive} size={20} /></Tile>}
          title={space.is_archived ? 'Restore space' : 'Archive space'} subtitle={space.is_archived ? 'Add and change activity again' : 'Keep its history, stop new activity'}
          onPress={canWrite ? () => {
            setOptions(false);
            if (space.is_archived) run(() => adapter.update(accountId, space.id, { archived_at: null }));
            else Alert.alert('Archive this space?', 'Members can still view existing activity.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Archive', onPress: () => run(() => adapter.update(accountId, space.id, { archived_at: new Date().toISOString() })) },
            ]);
          } : undefined} />
      </View>}
      <LeaveSpaceButton space={space} {...permissions} onLeft={goBack}
        onError={(message) => { setError(message); if (message) setOptions(false); }} />
    </Modal>}

    {opened && <TransactionSheet item={opened} memberName={memberName} onClose={() => setOpened(null)}
      category={openExpense ? categoryOf(openExpense.category_id) : undefined} share={shared && openExpense ? myShares.get(openExpense.id) ?? 0 : null}
      footer={hasWriteAccess && canManageEntry(opened.row.created_by) ? <View className="flex-row gap-3">
        <Button title="Delete" variant="outline" className="flex-1" disabled={!enabled}
          onPress={() => confirmDelete(openExpense ? 'expenses' : 'settlements', opened.row.id, openExpense ? 'this expense' : 'this settlement')} />
        {openExpense && <Button title="Edit" accessibilityLabel={`Edit expense ${openExpense.title}`} className="flex-1"
          disabled={!enabled || !pending || pending.includes('edit')} onPress={() => openEdit(openExpense.id)} />}
      </View> : undefined} />}

    {hasWriteAccess && details && (form === 'expense' || (form !== null && typeof form === 'object')) &&
      <ExpenseForm key={typeof form === 'object' ? form.id : 'new'} disabled={!enabled} writing={writing} onClose={closeForm}
        baseline={typeof form === 'object' ? form : undefined} personalOwner={space.type === 'personal' ? accountId : undefined}
        categories={categories} people={people} newCategory={{ spaceName: space.name, create: createCategory }}
        draft={expenseDraft.current} onDraftChange={keepExpenseDraft}
        initialCategoryId={addFlow ? startingCategory(addFlow.prefs.get(), space.id, categories) : undefined}
        recentExpenses={recentExpenses}
        onChangeSpace={addFlow && form === 'expense' ? () => { closeForm(); addFlow.changeSpace(); } : undefined}
        onSave={(fields) => apply('expense', (transport) =>
          typeof form === 'object' ? transport.editExpense(destination, form, fields) : transport.createExpense(destination, fields))
          .then(() => { if (typeof form !== 'object') void addFlow?.prefs.remember(space.id, fields.p_category_id); })
          .then(() => confirmSaved(typeof form === 'object' ? 'Changes saved' : `${formatMoney(fields.p_amount)} added to ${space.name}`))} />}
    {hasWriteAccess && details && form === 'settlement' && <SettlementForm disabled={!enabled} writing={writing} onClose={closeForm}
      people={people} accountId={accountId} debts={ledger?.debts} balances={ledger?.balances} onSave={(fields) => {
        // Judged on the debts as they were when saving; the ledger refreshes after the write.
        const outcome = settledOutcome(ledger?.debts ?? [], fields, accountId, space.name, memberName);
        return apply('settlement', (transport) => transport.createSettlement(destination, fields)).then(() => {
          if (outcome && isCurrentAccount()) setCelebration((previous) => ({ id: (previous?.id ?? 0) + 1, ...outcome }));
          else confirmSaved(`${formatMoney(fields.p_amount)} settled`);
        });
      }} />}
    {saved && <SavedToast key={saved.id} message={saved.message} bottom={insets.bottom + 88} onDone={() => setSaved(null)} />}
    {celebration && <SettledCelebration key={celebration.id} title={celebration.title} subtitle={celebration.subtitle}
      onDone={() => setCelebration(null)} />}
  </View>;
}

/** Answers after which the open edit can't be saved: the expense changed or is gone. */
const staleEdit = new Set(['MM018', 'edit_conflict', 'edit_removed']);

function RoundButton({ label, onPress, children }: { label: string; onPress(): void; children: React.ReactNode }) {
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4}
    className="w-11 h-11 rounded-full bg-surface border border-line items-center justify-center self-start">{children}</PressableScale>;
}

function MemberDot({ name, emoji }: { name: string; emoji?: string | null }) {
  return <View className="w-8 h-8 rounded-full bg-primary-soft border-2 border-surface items-center justify-center">
    <Text variant="caption" tone="primary" weight="extrabold">{emoji || name.charAt(0).toUpperCase()}</Text>
  </View>;
}

function AddButton({ bottom, disabled, compact, onPress }: { bottom: number; disabled: boolean; compact: boolean; onPress(): void }) {
  const reduced = useReducedMotion();
  return <Animated.View layout={reduced ? undefined : LinearTransition.duration(motion.expand)}
    style={{ position: 'absolute', right: 20, bottom, elevation: 6, borderRadius: 20 }}>
    <PressableScale accessibilityRole="button" accessibilityLabel="Add expense" accessibilityState={{ disabled }} disabled={disabled}
      onPress={() => { haptics.tap(); onPress(); }}
      className={`h-14 rounded-card flex-row items-center bg-primary ${compact ? 'w-14 justify-center' : 'pl-4 pr-5'} ${disabled ? 'opacity-50' : ''}`}>
      <Icon icon={Plus} size={22} color="onPrimary" strokeWidth={2.4} />
      {!compact && <Animated.View entering={reduced ? undefined : FadeIn.duration(motion.fade)} exiting={reduced ? undefined : FadeOut.duration(120)}>
        <Text variant="bodyStrong" weight="extrabold" tone="onPrimary" className="ml-2">Add expense</Text>
      </Animated.View>}
    </PressableScale>
  </Animated.View>;
}

type Ledger = { balances: { user_id: string; net_balance: number; avatar?: string }[]; debts: { from: string; to: string; amount: number }[] };

/** Where you stand in this space, naming the person when there is only one. */
function BalanceHero({ accountId, net, debts, memberName, onSettle, disabled }: {
  accountId: string; net: number; debts: Ledger['debts']; memberName(id: string): string; onSettle?: () => void; disabled: boolean;
}) {
  const mine = debts.filter((debt) => debt.from === accountId || debt.to === accountId);
  const only = mine.length === 1 ? mine[0] : null;
  const label = net === 0 ? 'You’re all settled up' : only ? (only.to === accountId ? `${memberName(only.from)} owes you` : `You owe ${memberName(only.to)}`)
    : net > 0 ? 'You get back' : 'You owe';
  return <View className="rounded-[22px] bg-primary-soft p-4 mb-4 flex-row items-center">
    <View className="flex-1 mr-3">
      <Text variant="label" className="text-primary-soft-ink">{label}</Text>
      {net !== 0 && <MoneyText amount={Math.abs(net)} variant="title" numberOfLines={1} tone={net > 0 ? 'owed' : 'owe'} className="mt-0.5" />}
    </View>
    {onSettle && <Button title="Settle up" disabled={disabled} onPress={onSettle} />}
  </View>;
}

function Balances({ ledger, accountId, memberName, isFormer }: {
  ledger: Ledger; accountId: string; memberName(id: string): string; isFormer(id: string): boolean;
}) {
  return <View className="mt-2">
    <View className="rounded-card bg-surface border border-line overflow-hidden mb-4">
      {ledger.balances.map((row, i) => <ListRow key={row.user_id} divider={i > 0}
        leading={<Avatar name={memberName(row.user_id)} emoji={row.avatar} size="sm" />}
        title={`${memberName(row.user_id)}${isFormer(row.user_id) ? ' (Former member)' : ''}`}
        subtitle={row.net_balance === 0 ? 'Settled up' : row.net_balance > 0 ? `get${row.user_id === accountId ? '' : 's'} back` : `owe${row.user_id === accountId ? '' : 's'}`}
        trailing={<Text variant="bodyStrong" weight="extrabold" numeric tone={row.net_balance === 0 ? 'muted' : row.net_balance > 0 ? 'owed' : 'owe'}>
          {formatMoney(Math.abs(row.net_balance))}</Text>} />)}
    </View>
    {ledger.debts.length > 0 && <>
      <Text variant="overline" tone="muted" className="mb-2">Simplest way to settle</Text>
      <View className="rounded-card bg-surface border border-line px-4 py-1">
        {ledger.debts.map((debt) => <Fact key={`${debt.from}:${debt.to}`} label={`${memberName(debt.from)} → ${memberName(debt.to)}`} value={formatMoney(debt.amount)} />)}
      </View>
    </>}
  </View>;
}
