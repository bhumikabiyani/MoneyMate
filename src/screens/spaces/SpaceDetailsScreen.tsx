import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, Text, View } from 'react-native';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { emptyHistoryFilters, spaceHistory, spaceLedger } from '../../services/spaceCalculations';
import { spaceKindLabels, spacePermissions } from '../../services/spaces';
import { SpaceEditor, SpaceLoadContent, formatMoney, formatTransactionDate } from './SpaceControls';
import { useSpaces } from './SpaceWorkspace';
import { MembersScreen } from '../members/MembersScreen';
import { LeaveSpaceButton } from '../members/LeaveSpaceButton';
import { useHistoryPages, useSpaceRead } from './useSpaceRead';
import type { ScreenReads } from '../../services/screenData';
import { CategoryForm, ExpenseForm, SettlementForm } from './FinancialForms';
import { createExpenseEditorIntent } from './expenseEditorIntent';
import type { EditableExpense } from '../../services/financialInputs';
import type { FinancialMutations } from '../../services/financialMutations';
import type { HistoryCursor } from '../../services/db';

export function SpaceDetailsScreen({ spaceId, onBack, addShortcut, onShortcut }: {
  spaceId: string; onBack(): void; addShortcut?: boolean; onShortcut?(): void;
}) {
  const { accountId, adapter, index, memberAdapter, canWrite, reads, mutate, refresh, refreshing,
    writer, canWriteFinancial, writeFinancial, writing, financialRevision, isCurrentSnapshot, isCurrentAccount } = useSpaces();
  type Form = 'expense' | 'settlement' | 'category' | EditableExpense | null;
  const [form, setFormState] = useState<Form>(null);
  const editor = useMemo(createExpenseEditorIntent, []);
  const setForm = useCallback((next: Form) => {
    editor.cancel();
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
  const ledger = reads ? request.data : fixtureLedger;
  const pager = useHistoryPages(request.data?.history, request.key, (cursor: HistoryCursor) => {
    if (!reads) throw new Error('Activity reads are unavailable.');
    return reads.history(accountId, spaceId, emptyHistoryFilters, cursor);
  });
  const history = reads ? pager.rows ?? [] : fixtureHistory;
  const profiles = useMemo(() => new Map(request.data?.profiles.map((profile) => [profile.id, profile])), [request.data]);
  useEffect(() => {
    if (!addShortcut || !space || !pending || !request.data || !writer) return;
    if (!space.is_archived && !pending.includes('expense') && isCurrentSnapshot()) setForm('expense');
    onShortcut?.();
  }, [addShortcut, space, pending, request.data, writer, isCurrentSnapshot, onShortcut, setForm]);
  function goBack() {
    editor.cancel();
    onBack();
  }
  if (!space || !index) return <View className="p-5">
    <Text className="text-slate-600 mb-3">This space is unavailable.</Text><Button title="Back to spaces" onPress={goBack} />
  </View>;
  const members = request.data?.memberships ?? index.members.get(space.id) ?? [];
  const permissions = spacePermissions(space, members, accountId);
  const formerMembers = new Set(members.filter((member) => member.status !== 'active').map((member) => member.user_id));
  const memberName = (id: string) => {
    const profile = reads ? profiles.get(id) : index.profiles.get(id);
    return id === accountId ? 'You' : profile?.deleted_at ? 'Deleted user' : profile?.display_name ?? 'Unknown member';
  };
  const categories = request.data?.categories ?? [];
  const people = members.filter((member) => member.status === 'active' && profiles.get(member.user_id)?.deleted_at === null)
    .sort((a, b) => Number(b.user_id === accountId) - Number(a.user_id === accountId))
    .map((member) => ({ id: member.user_id, name: memberName(member.user_id) }));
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

  function openEdit(id: string) {
    setError('');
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
        if (table === 'categories') setForm(null);
        void apply(area, (transport) => transport.remove(destination, table, id)).catch(() => {});
      } },
    ]);
  }

  const run = (action: () => Promise<void>) => {
    setError('');
    void mutate(action).catch(() => setError('Could not apply the change. Check your access and try again.'));
  };

  return <SpaceLoadContent title="Couldn't load this space" readView={request.view} retryRead={() => void request.load(true)}>
    <FlatList data={history} keyExtractor={({ kind, row }) => `${kind}:${row.id}`}
      className="flex-1 px-5 pt-4" initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh({ force: true, refreshing: true })} />}
      ListHeaderComponent={<>
        <View className="flex-row justify-between items-center mb-3">
          <Text className="text-xl font-black text-slate-800 flex-1 mr-3">{space.name}</Text>
          <Button title="Back to spaces" size="sm" variant="outline" onPress={goBack} />
        </View>
        <Text className="text-slate-500 mb-3">{space.type === 'personal' ? 'Personal space'
          : `${space.kind ? spaceKindLabels[space.kind] : 'Shared space'} · ${permissions.role ?? ''}`}</Text>
        {space.is_archived && <Text className="text-amber-800 bg-amber-50 p-3 rounded-xl mb-3">Archived · Financial activity is read-only.</Text>}
        {error !== '' && <Text accessibilityRole="alert" className="text-brand-rose mb-3">{error}</Text>}
        {permissions.canManage && <View className="flex-row flex-wrap gap-2 mb-3">
          <Button title="Edit space" size="sm" variant="outline" disabled={!canWrite} onPress={() => { editor.cancel(); setEditing(true); }} />
          <Button title={space.is_archived ? 'Restore space' : 'Archive space'} size="sm" variant="outline" disabled={!canWrite}
            onPress={() => {
              if (space.is_archived) run(() => adapter.update(accountId, space.id, { archived_at: null }));
              else Alert.alert('Archive this space?', 'Members can still view existing activity.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Archive', onPress: () => run(() => adapter.update(accountId, space.id, { archived_at: new Date().toISOString() })) },
              ]);
            }} />
        </View>}
        {space.type === 'shared' && memberAdapter && <Button title="Members" size="sm" variant="outline"
          className="self-start mb-3" onPress={() => { editor.cancel(); setShowMembers(true); }} />}
        <LeaveSpaceButton space={space} {...permissions} onLeft={goBack} onError={setError} />
        {hasWriteAccess && <>
          <View className="flex-row flex-wrap gap-2 mb-3">
            <Button title="Add Expense" size="sm" disabled={!enabled || !pending || pending.includes('expense')}
              onPress={() => { setError(''); setForm('expense'); }} />
            {space.type === 'shared' && people.length > 1 && <Button title="Record Settlement" size="sm" variant="outline"
              disabled={!enabled || !pending || pending.includes('settlement')}
              onPress={() => { setError(''); setForm('settlement'); }} />}
            <Button title="Custom Categories" size="sm" variant="outline" disabled={!enabled}
              onPress={() => { setError(''); setForm('category'); }} />
          </View>
          {journalError && <Button title="Retry checking saved requests" size="sm" variant="outline"
            onPress={() => setRecheck((value) => value + 1)} />}
          {pending?.map((kind) => <Button key={kind}
            title={`Retry saved ${kind === 'edit' ? 'expense edit' : kind}`} size="sm" variant="outline" disabled={!enabled}
            onPress={() => { setError(''); void apply(kind === 'settlement' ? 'settlement' : 'expense',
              (transport) => transport.retry(destination, kind)).catch(() => {}); }} />)}
        </>}
        {space.type === 'shared' && <Card variant="outline" className="mb-3">
          <Text className="text-slate-800 font-bold mb-2">Balances</Text>
          {ledger?.balances.map((balance) => <View key={balance.user_id} className="flex-row items-center gap-2 mb-2">
            <Avatar name={memberName(balance.user_id)} emoji={balance.avatar} size="sm" />
            <Text className="text-slate-800 flex-1">{memberName(balance.user_id)}
              {formerMembers.has(balance.user_id) ? ' (Former member)' : ''}</Text>
            <Text className="text-slate-800 font-bold">{formatMoney(balance.net_balance)}</Text>
          </View>)}
          {ledger?.debts.map((debt) => <Text key={`${debt.from}:${debt.to}`} className="text-slate-600 text-xs mb-1">
            {memberName(debt.from)} → {memberName(debt.to)} · {formatMoney(debt.amount)}
          </Text>)}
        </Card>}
        <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider mb-3">Activity</Text>
      </>}
      renderItem={({ item }) => <Card variant="outline" className="mb-3">
        <Text className="text-slate-800 font-bold">{item.kind === 'expense' ? item.row.title : 'Settlement'} · {formatMoney(item.row.amount)}</Text>
        <Text className="text-slate-500 text-xs mt-1">{memberName(item.row.paid_by)}
          {item.kind === 'settlement' ? ` → ${memberName(item.row.paid_to)}` : ''} · {formatTransactionDate(item.row.date)}</Text>
        {hasWriteAccess && canManageEntry(item.row.created_by) && <View className="flex-row gap-2 mt-2">
          {item.kind === 'expense' && <Button title="Edit" accessibilityLabel={`Edit expense ${item.row.title}`} size="sm"
            variant="outline" disabled={!enabled || !pending || pending.includes('edit')} onPress={() => openEdit(item.row.id)} />}
          <Button title="Delete" size="sm" variant="outline" disabled={!enabled}
            onPress={() => confirmDelete(item.kind === 'expense' ? 'expenses' : 'settlements', item.row.id,
              item.kind === 'expense' ? 'this expense' : 'this settlement')} />
        </View>}
      </Card>}
      ListEmptyComponent={<Text className="text-slate-500 pb-4">No activity in this space yet.</Text>}
      onEndReached={pager.error ? undefined : pager.loadMore}
      ListFooterComponent={pager.hasMore ? <Button title={pager.error ? 'Retry loading activity' : 'Load more'}
        variant="outline" size="sm" loading={pager.pending} onPress={pager.loadMore} /> : <View className="h-10" />} />
    {hasWriteAccess && (form === 'expense' || (form !== null && typeof form === 'object')) &&
      <ExpenseForm key={typeof form === 'object' ? form.id : 'new'} disabled={!enabled} writing={writing} onClose={closeForm}
        baseline={typeof form === 'object' ? form : undefined} personalOwner={space.type === 'personal' ? accountId : undefined}
        categories={categories} people={people} onSave={(fields) => apply('expense', (transport) =>
          typeof form === 'object' ? transport.editExpense(destination, form, fields) : transport.createExpense(destination, fields))} />}
    {hasWriteAccess && form === 'settlement' && <SettlementForm disabled={!enabled} writing={writing} onClose={closeForm}
      people={people} accountId={accountId} onSave={(fields) => apply('settlement', (transport) =>
        transport.createSettlement(destination, fields))} />}
    {hasWriteAccess && form === 'category' && <CategoryForm disabled={!enabled} writing={writing} onClose={closeForm}
      removable={categories.filter((category) => category.space_id === spaceId && canManageEntry(category.created_by))}
      onSave={(name, icon) => apply('category', (transport) => transport.createCategory(destination, name, icon))}
      onRemove={(category) => confirmDelete('categories', category.id, 'this category')} />}
    {showMembers && <MembersScreen spaceId={space.id} onClose={() => setShowMembers(false)} onLeft={goBack} />}
    {editing && permissions.canManage && <SpaceEditor space={space} enabled={canWrite} onClose={() => setEditing(false)}
      onSave={(name, kind) => mutate(async () => {
        await adapter.update(accountId, space.id, { name, kind });
        setEditing(false);
      })} />}
  </SpaceLoadContent>;
}
