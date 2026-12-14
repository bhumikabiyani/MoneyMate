import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { Button } from '../../components/Button';
import { InvitationCodeEntry } from '../../components/invite/InvitationCodeEntry';
import { InvitationReview } from '../../components/invite/InvitationReview';
import { useInviteIntent } from '../../navigation/InviteIntentProvider';
import { authService } from '../../services/auth';
import { createSpaceFixture } from '../../services/spaceFixtures';
import type { SpacesTabParamList } from '../../navigation/types';
import { DashboardScreen } from '../DashboardScreen';
import { AnalyticsScreen } from '../AnalyticsScreen';
import { HistoryScreen } from '../HistoryScreen';
import { BudgetsScreen } from '../BudgetsScreen';
import { SpaceWorkspaceProvider, useSpaces } from './SpaceWorkspace';

const Tabs = createBottomTabNavigator<SpacesTabParamList>();

/** A signed-in development entry point until Issue #12 provides the v2 data adapter. */
export function SpacesPreview({ accountId, onExit }: { accountId: string; onExit(): void }) {
  const adapter = useMemo(() => createSpaceFixture(accountId), [accountId]);
  const isCurrentAccount = useCallback(() => {
    const state = authService?.getState();
    return state?.status === 'signedIn' && state.userId === accountId;
  }, [accountId]);
  const focused = useIsFocused();

  useEffect(() => {
    if (!focused) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onExit();
      return true;
    });
    return () => listener.remove();
  }, [focused, onExit]);

  return <SpaceWorkspaceProvider key={accountId} accountId={accountId} adapter={adapter} memberAdapter={adapter.members} isCurrentAccount={isCurrentAccount}>
    <SafeAreaView className="flex-1 bg-white" edges={['top']}>
      <PreviewHeader onExit={onExit} />
      <Tabs.Navigator screenOptions={{ headerShown: false, tabBarActiveTintColor: '#047857',
        tabBarInactiveTintColor: '#475569', tabBarStyle: { backgroundColor: '#fff', borderTopColor: '#e2e8f0' } }}>
        <Tabs.Screen name="Dashboard" component={DashboardScreen} />
        <Tabs.Screen name="History" component={HistoryScreen} />
        <Tabs.Screen name="Analytics" component={AnalyticsScreen} />
        <Tabs.Screen name="Budgets" component={BudgetsScreen} />
      </Tabs.Navigator>
    </SafeAreaView>
  </SpaceWorkspaceProvider>;
}

function PreviewHeader({ onExit }: { onExit(): void }) {
  const { accountId, memberAdapter, refresh } = useSpaces();
  const { pending, isCurrent, queue, dismiss } = useInviteIntent(accountId);
  const [showCode, setShowCode] = useState(false);
  const id = pending?.id;
  const canReview = useCallback(() => id !== undefined && isCurrent(id), [id, isCurrent]);

  useEffect(() => { if (id !== undefined) setShowCode(false); }, [id]);

  return <>
    <View className="flex-row flex-wrap justify-between items-center px-5 py-2 bg-emerald-50 border-b border-emerald-100">
      <Text className="text-emerald-900 text-xs font-semibold">Sample data</Text>
      <Button title="Enter invite code" size="sm" variant="ghost" onPress={() => setShowCode(true)} />
      <Button title="Back to account" size="sm" variant="ghost" onPress={onExit} />
    </View>
    {showCode && !pending && <InvitationCodeEntry onClose={() => setShowCode(false)} onSubmit={(credential) => {
      setShowCode(false);
      queue(credential);
    }} />}
    {pending && memberAdapter && <InvitationReview key={pending.id} accountId={accountId} intent={pending}
      adapter={memberAdapter} canContinue={canReview} onClose={() => dismiss(pending.id)}
      onResult={() => void refresh({ force: true })} />}
  </>;
}
