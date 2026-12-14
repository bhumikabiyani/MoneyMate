import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { uuid } from 'expo-modules-core';
import { Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Button } from '../../components/Button';
import { InvitationCodeEntry } from '../../components/invite/InvitationCodeEntry';
import { InvitationReview } from '../../components/invite/InvitationReview';
import { useInviteIntent } from '../../navigation/InviteIntentProvider';
import { appIntent } from '../../navigation/AppLinks';
import type { PushTarget } from '../../navigation/pushIntent';
import { createPushDelivery } from '../../services/pushDelivery';
import { authService } from '../../services/auth';
import { authenticatedScreenReads } from '../../services/screenData';
import { createRemoteSpaces } from '../../services/remoteSpaces';
import { createRemoteMembers } from '../../services/remoteMembers';
import { InboxScreen } from '../InboxScreen';
import { AccountScreen } from '../AccountScreen';
import { createInboxSubmissions } from '../../services/inboxSubmissions';
import { SavedInsteadScreen } from '../SavedInsteadScreen';
import { createFinancialMutations } from '../../services/financialMutations';
import { createChunkedSecureStorage, createSecureStoreBackend } from '../../services/secureSessionStorage';
import { pinnedSupabase, supabase } from '../../services/supabase';
import type { SpacesTabParamList } from '../../navigation/types';
import { DashboardScreen } from '../DashboardScreen';
import { AnalyticsScreen } from '../AnalyticsScreen';
import { HistoryScreen } from '../HistoryScreen';
import { BudgetsScreen } from '../BudgetsScreen';
import { SpaceWorkspaceProvider, useSpaces } from './SpaceWorkspace';

const Tabs = createBottomTabNavigator<SpacesTabParamList>();
const storage = createChunkedSecureStorage(createSecureStoreBackend(), { preserveUnreadable: true });
const reads = authenticatedScreenReads;
const generation = (id: string) => authService?.getReadGeneration(id) ?? null;
const writer = supabase && pinnedSupabase
  ? createFinancialMutations(supabase, generation, storage, uuid.v4, createPushDelivery(pinnedSupabase)) : null;
const inbox = writer && createInboxSubmissions(writer, storage, generation, uuid.v4);
const spaceWrites = supabase && createRemoteSpaces(supabase, generation);
const adapter = reads && writer && spaceWrites ? {
  ...spaceWrites,
  load: reads.workspace,
  saveBudget: (id: string, budget: { category_id: string; monthly_limit: number }) =>
    writer.saveBudget(id, budget.category_id, budget.monthly_limit),
} : null;

export function SpacesApp({ accountId, target }: { accountId: string; target: PushTarget | null }) {
  const epoch = useMemo(() => generation(accountId), [accountId]);
  const isCurrentAccount = useCallback((id = accountId) => id === accountId && epoch !== null && generation(id) === epoch,
    [accountId, epoch]);
  const memberAdapter = useMemo(() => supabase ? createRemoteMembers(supabase, isCurrentAccount) : undefined, [isCurrentAccount]);
  const [accountOpen, setAccountOpen] = useState(false);
  const closeAccount = useCallback(() => setAccountOpen(false), []);

  useEffect(() => { if (target) closeAccount(); }, [target, closeAccount]);
  if (!adapter || !reads || !writer || !inbox || !isCurrentAccount()) return <AccountScreen onClose={closeAccount} />;

  return <SpaceWorkspaceProvider key={accountId} accountId={accountId} adapter={adapter} reads={reads} writer={writer}
    memberAdapter={memberAdapter} isCurrentAccount={isCurrentAccount}>
    <SafeAreaView className="flex-1 bg-white" edges={['top']}>
      <SpacesHeader openAccount={() => setAccountOpen(true)} />
      <Tabs.Navigator screenOptions={{ headerShown: false, tabBarActiveTintColor: '#047857',
        tabBarInactiveTintColor: '#475569', tabBarStyle: { backgroundColor: '#fff', borderTopColor: '#e2e8f0' } }}>
        <Tabs.Screen name="Dashboard">
          {({ navigation }) => <DashboardScreen target={target ? {
            spaceId: target.spaceId,
            shortcut: target.shortcut,
            isCurrent: () => appIntent.isCurrent(target),
            dismiss: () => appIntent.dismiss(target),
            opened: () => {
              appIntent.dismiss(target);
              if (target.shortcut === 'saved') navigation.navigate('SavedInstead', { add: target.id });
              else navigation.navigate('Dashboard');
            },
          } : undefined} />}
        </Tabs.Screen>
        <Tabs.Screen name="History" component={HistoryScreen} />
        <Tabs.Screen name="Analytics" component={AnalyticsScreen} />
        <Tabs.Screen name="Budgets" component={BudgetsScreen} />
        <Tabs.Screen name="SavedInstead" options={{ title: 'Saved Instead' }}>
          {({ navigation, route }) => <SavedInsteadScreen addShortcut={route.params?.add}
            onShortcut={() => navigation.setParams({ add: undefined })} />}
        </Tabs.Screen>
        <Tabs.Screen name="Inbox">
          {({ navigation }) => <InboxScreen submissions={inbox} onBack={() => navigation.navigate('Dashboard')} />}
        </Tabs.Screen>
      </Tabs.Navigator>
      <Modal visible={accountOpen} onRequestClose={closeAccount} animationType="slide">
        <AccountScreen onClose={closeAccount} />
      </Modal>
    </SafeAreaView>
  </SpaceWorkspaceProvider>;
}

function SpacesHeader({ openAccount }: { openAccount(): void }) {
  const { accountId, memberAdapter, refreshAccess } = useSpaces();
  const { pending, isCurrent, queue, dismiss } = useInviteIntent(accountId);
  const [showCode, setShowCode] = useState(false);
  const id = pending?.id;
  const canReview = useCallback(() => id !== undefined && isCurrent(id), [id, isCurrent]);
  useEffect(() => { if (id !== undefined) setShowCode(false); }, [id]);

  return <>
    <View className="flex-row justify-between items-center px-5 py-2 bg-emerald-50 border-b border-emerald-100">
      <Button title="Enter invite code" size="sm" variant="ghost" onPress={() => setShowCode(true)} />
      <Button title="Account" size="sm" variant="ghost" onPress={openAccount} />
    </View>
    {showCode && !pending && <InvitationCodeEntry onClose={() => setShowCode(false)} onSubmit={(credential) => {
      setShowCode(false);
      queue(credential);
    }} />}
    {pending && memberAdapter && <InvitationReview key={pending.id} accountId={accountId} intent={pending}
      adapter={memberAdapter} canContinue={canReview} onClose={() => dismiss(pending.id)}
      onResult={() => void refreshAccess()} />}
  </>;
}
