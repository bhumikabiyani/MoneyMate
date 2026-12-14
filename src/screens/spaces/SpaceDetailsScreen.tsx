import React, { useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, Text, View } from 'react-native';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { spaceHistory, spaceLedger } from '../../services/spaceCalculations';
import { spaceKindLabels, spacePermissions } from '../../services/spaces';
import { SpaceEditor, formatMoney, formatTransactionDate } from './SpaceControls';
import { useSpaces } from './SpaceWorkspace';
import { MembersScreen } from '../members/MembersScreen';
import { LeaveSpaceButton } from '../members/LeaveSpaceButton';

export function SpaceDetailsScreen({ spaceId, onBack }: { spaceId: string; onBack(): void }) {
  const { accountId, adapter, index, memberAdapter, canWrite, mutate, refresh, refreshing } = useSpaces();
  const [editing, setEditing] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [error, setError] = useState('');
  const space = index?.spaces.get(spaceId);
  const ledger = useMemo(() => index && space ? spaceLedger(index, space.id) : null, [index, space]);
  const history = useMemo(() => index && space ? spaceHistory(index, space.id) : [], [index, space]);

  if (!space || !index || !ledger) return <View className="p-5">
    <Text className="text-slate-600 mb-3">This space is unavailable.</Text><Button title="Back to spaces" onPress={onBack} />
  </View>;
  const members = index.members.get(space.id) ?? [];
  const permissions = spacePermissions(space, members, accountId);
  const formerMembers = new Set(members.filter((member) => member.status !== 'active').map((member) => member.user_id));
  const memberName = (id: string) => id === accountId ? 'You' : index.profiles.get(id)?.display_name ?? 'Unknown member';
  const run = (action: () => Promise<void>) => {
    setError('');
    void mutate(action).catch(() => setError('Could not apply the change. Check your access and try again.'));
  };

  return <>
    <FlatList data={history} keyExtractor={({ kind, row }) => `${kind}:${row.id}`}
      className="flex-1 px-5 pt-4" initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh({ force: true, refreshing: true })} />}
      ListHeaderComponent={<>
        <View className="flex-row justify-between items-center mb-3">
          <Text className="text-xl font-black text-slate-800 flex-1 mr-3">{space.name}</Text>
          <Button title="Back to spaces" size="sm" variant="outline" onPress={onBack} />
        </View>
        <Text className="text-slate-500 mb-3">{space.type === 'personal' ? 'Personal space'
          : `${space.kind ? spaceKindLabels[space.kind] : 'Shared space'} · ${permissions.role ?? ''}`}</Text>
        {space.is_archived && <Text className="text-amber-800 bg-amber-50 p-3 rounded-xl mb-3">Archived · Financial activity is read-only.</Text>}
        {error !== '' && <Text accessibilityRole="alert" className="text-brand-rose mb-3">{error}</Text>}
        {permissions.canManage && <View className="flex-row flex-wrap gap-2 mb-3">
          <Button title="Edit space" size="sm" variant="outline" disabled={!canWrite} onPress={() => setEditing(true)} />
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
          className="self-start mb-3" onPress={() => setShowMembers(true)} />}
        <LeaveSpaceButton space={space} {...permissions} onLeft={onBack} onError={setError} />
        {space.type === 'shared' && <Card variant="outline" className="mb-3">
          <Text className="text-slate-800 font-bold mb-2">Balances</Text>
          {ledger.balances.map((balance) => <View key={balance.user_id} className="flex-row items-center gap-2 mb-2">
            <Avatar name={memberName(balance.user_id)} emoji={balance.avatar} size="sm" />
            <Text className="text-slate-800 flex-1">{memberName(balance.user_id)}
              {formerMembers.has(balance.user_id) ? ' (Former member)' : ''}</Text>
            <Text className="text-slate-800 font-bold">{formatMoney(balance.net_balance)}</Text>
          </View>)}
          {ledger.debts.map((debt) => <Text key={`${debt.from}:${debt.to}`} className="text-slate-600 text-xs mb-1">
            {memberName(debt.from)} → {memberName(debt.to)} · {formatMoney(debt.amount)}
          </Text>)}
        </Card>}
        <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider mb-3">Activity</Text>
      </>}
      renderItem={({ item }) => <Card variant="outline" className="mb-3">
        <Text className="text-slate-800 font-bold">{item.kind === 'expense' ? item.row.title : 'Settlement'} · {formatMoney(item.row.amount)}</Text>
        <Text className="text-slate-500 text-xs mt-1">{memberName(item.row.paid_by)}
          {item.kind === 'settlement' ? ` → ${memberName(item.row.paid_to)}` : ''} · {formatTransactionDate(item.row.date)}</Text>
      </Card>}
      ListEmptyComponent={<Text className="text-slate-500 pb-4">No activity in this space yet.</Text>}
      ListFooterComponent={<View className="h-10" />} />
    {showMembers && <MembersScreen spaceId={space.id} onClose={() => setShowMembers(false)} onLeft={onBack} />}
    {editing && permissions.canManage && <SpaceEditor space={space} enabled={canWrite} onClose={() => setEditing(false)}
      onSave={(name, kind) => mutate(async () => {
        await adapter.update(accountId, space.id, { name, kind });
        setEditing(false);
      })} />}
  </>;
}
