import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { dashboardSummary } from '../services/spaceCalculations';
import { spaceKindLabels, type Space } from '../services/spaces';
import { SpaceEditor, SpaceLoadContent, SpaceSwitcher, formatMoney } from './spaces/SpaceControls';
import { SpaceDetailsScreen } from './spaces/SpaceDetailsScreen';
import { useSpaces } from './spaces/SpaceWorkspace';
import { useSpaceRead } from './spaces/useSpaceRead';
import type { ScreenReads } from '../services/screenData';

export function DashboardScreen({ target }: {
  target?: { spaceId: string | null; shortcut?: 'add-expense' | 'saved'; isCurrent(): boolean; dismiss(): void; opened(): void };
} = {}) {
  const { accountId, adapter, index, canWrite, refresh, refreshing, scope, select, mutate, reads, financialRevision, pending, isCurrentSnapshot } = useSpaces();
  const [creating, setCreating] = useState(false);
  const [details, setDetails] = useState(false);
  const [addShortcut, setAddShortcut] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const now = new Date();
  const month = now.getMonth();
  const year = now.getFullYear();
  const showingDetails = details && scope !== null;
  const fetchDashboard = useCallback((reader: ScreenReads, id: string) => reader.dashboard(id, year, month), [year, month]);
  const request = useSpaceRead(showingDetails ? null : `dashboard:${year}:${month}`, fetchDashboard, financialRevision('dashboard'));
  const fixtureSummary = useMemo(() => !reads && index ? dashboardSummary(index, new Date(year, month, 1)) : null, [index, month, reads, year]);
  const summary = reads ? request.data : fixtureSummary;
  const spaces = useMemo(() => ({
    active: index?.data.spaces.filter((space) => !space.is_archived) ?? [],
    archived: index?.data.spaces.filter((space) => space.is_archived) ?? [],
  }), [index]);

  useEffect(() => {
    if (!target || !target.isCurrent() || !index || pending || !isCurrentSnapshot()) return;
    if (target.shortcut === 'saved') {
      target.opened();
      return;
    }
    const id = target.spaceId ?? index.data.spaces.find((space) => space.type === 'personal')?.id;
    if (!id || !index.spaces.has(id)) {
      target.dismiss();
      return;
    }
    select(id);
    setDetails(true);
    setAddShortcut(target.shortcut === 'add-expense' ? id : null);
    target.opened();
  }, [target, index, pending, isCurrentSnapshot, select]);

  function openSpace(space: Space) {
    setAddShortcut(null);
    select(space.id);
    setDetails(true);
  }

  return <View className="flex-1 bg-slate-50">
    <View className="pt-4 pb-3 bg-white border-b border-slate-100">
      <View className="px-6 mb-3">
        <Text className="text-slate-500 text-xs font-semibold uppercase tracking-wider">
          {now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
        </Text>
        <Text className="text-2xl font-black text-slate-800 tracking-tight">MoneyMate</Text>
      </View>
      <SpaceSwitcher onSwitch={(id) => { setDetails(id !== null); setAddShortcut(null); }} />
    </View>
    <SpaceLoadContent title="Couldn't load your spaces" readView={request.view} retryRead={() => void request.load(true)}>
      {details && scope !== null ? <SpaceDetailsScreen key={scope} spaceId={scope} addShortcut={addShortcut === scope}
          onShortcut={() => setAddShortcut(null)} onBack={() => { setDetails(false); setAddShortcut(null); }} /> :
        <ScrollView className="flex-1 px-5 pt-4" refreshControl={<RefreshControl refreshing={refreshing}
          onRefresh={() => void refresh({ force: true, refreshing: true })} colors={['#22c55e']} />}>
          {summary && <>
            <View className="bg-emerald-600 mb-4 rounded-3xl p-6">
              <Text className="text-emerald-100 text-xs font-bold uppercase tracking-wider">Monthly spending · All my spaces</Text>
              <Text className="text-white text-4xl font-black mt-1">{formatMoney(summary.spend)}</Text>
            </View>
            {summary.saved > 0 && <Card className="bg-emerald-950 mb-4">
              <Text className="text-emerald-100 text-xs font-bold">Saved Instead this month</Text>
              <Text className="text-white text-base font-extrabold mt-1">{formatMoney(summary.saved)}</Text>
            </Card>}
            <View className="flex-row justify-between mb-6">
              <Card variant="outline" className="w-[48%] p-4">
                <Text className="text-slate-500 text-xs font-bold">You are owed</Text>
                <Text className="text-brand-emerald text-lg font-black">{formatMoney(summary.owed)}</Text>
              </Card>
              <Card variant="outline" className="w-[48%] p-4">
                <Text className="text-slate-500 text-xs font-bold">You owe</Text>
                <Text className="text-brand-rose text-lg font-black">{formatMoney(summary.owe)}</Text>
              </Card>
            </View>
          </>}
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-slate-800 text-base font-extrabold">Active spaces ({spaces.active.length})</Text>
            <Button title="Create shared space" size="sm" disabled={!canWrite} onPress={() => setCreating(true)} />
          </View>
          {spaces.active.map((space) => <SpaceCard key={space.id} space={space} net={summary?.balances.get(space.id)} onPress={() => openSpace(space)} />)}
          {spaces.archived.length > 0 && <View className="mt-4 mb-2">
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: showArchived }}
              onPress={() => setShowArchived(!showArchived)} className="flex-row justify-between items-center py-2 px-1">
              <Text className="text-slate-600 text-xs font-bold uppercase tracking-wider">Archived spaces ({spaces.archived.length})</Text>
              <Text className="text-slate-500 text-xs font-bold">{showArchived ? 'Hide' : 'Show'}</Text>
            </TouchableOpacity>
            {showArchived && spaces.archived.map((space) => <SpaceCard key={space.id} space={space} onPress={() => openSpace(space)} />)}
          </View>}
          <View className="h-10" />
        </ScrollView>}
    </SpaceLoadContent>
    {creating && <SpaceEditor enabled={canWrite} onClose={() => setCreating(false)}
      onSave={(name, kind) => mutate(async () => {
        await adapter.create(accountId, { p_name: name, p_kind: kind });
        setCreating(false);
      })} />}
  </View>;
}

function SpaceCard({ space, net, onPress }: { space: Space; net?: number; onPress(): void }) {
  return <Card variant="outline" className={`mb-3 ${space.is_archived ? 'bg-slate-100' : ''}`} onPress={onPress}>
    <View className="flex-row justify-between items-center">
      <View className="flex-1 mr-4">
        <Text className="text-slate-800 text-base font-bold">{space.name}</Text>
        <Text className="text-slate-500 text-xs mt-1">{space.type === 'personal' ? 'Personal'
          : space.kind ? `${spaceKindLabels[space.kind]} · Shared` : 'Shared'}{space.is_archived ? ' · Archived' : ''}</Text>
      </View>
      {net !== undefined && <View className="items-end">
        <Text className="text-slate-500 text-xs">{net > 0 ? 'You are owed' : net < 0 ? 'You owe' : 'Settled'}</Text>
        {net !== 0 && <Text className={net > 0 ? 'text-brand-emerald font-bold' : 'text-brand-rose font-bold'}>
          {formatMoney(Math.abs(net))}
        </Text>}
      </View>}
    </View>
  </Card>;
}
