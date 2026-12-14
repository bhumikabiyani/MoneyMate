import React, { useCallback, useEffect, useMemo } from 'react';
import { BackHandler, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { Button } from '../../components/Button';
import { authService } from '../../services/auth';
import { createSpaceFixture } from '../../services/spaceFixtures';
import type { SpacesTabParamList } from '../../navigation/types';
import { DashboardScreen } from '../DashboardScreen';
import { AnalyticsScreen } from '../AnalyticsScreen';
import { HistoryScreen } from '../HistoryScreen';
import { BudgetsScreen } from '../BudgetsScreen';
import { SpaceWorkspaceProvider } from './SpaceWorkspace';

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

  return <SpaceWorkspaceProvider key={accountId} accountId={accountId} adapter={adapter} isCurrentAccount={isCurrentAccount}>
    <SafeAreaView className="flex-1 bg-white" edges={['top']}>
      <View className="flex-row justify-between items-center px-5 py-2 bg-emerald-50 border-b border-emerald-100">
        <Text className="text-emerald-900 text-xs font-semibold">Sample data</Text>
        <Button title="Back to account" size="sm" variant="ghost" onPress={onExit} />
      </View>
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
