import React, { useCallback, useEffect, useRef } from 'react';
import { View, ActivityIndicator, Text, Platform, Linking } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { RootStackParamList, MainTabParamList } from './types';
import { useUser, UserProvider } from '../hooks/useUser';
import { DBService } from '../services/db';
import { addNotificationTapListener, getInitialNotificationData } from '../services/notification';
import { groupIdFromNotification, parseDeepLink, PendingNavigation } from './deepLinks';
import { InboxService } from '../services/inbox';

// Screens
import { WelcomeScreen } from '../screens/WelcomeScreen';
import { DashboardScreen } from '../screens/DashboardScreen';
import { AnalyticsScreen } from '../screens/AnalyticsScreen';
import { SavedInsteadScreen } from '../screens/SavedInsteadScreen';
import { BudgetsScreen } from '../screens/BudgetsScreen';
import { HistoryScreen } from '../screens/HistoryScreen';
import { GroupScreen } from '../screens/GroupScreen';
import { SettleScreen } from '../screens/SettleScreen';
import { InboxScreen } from '../screens/InboxScreen';

const RootStack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

const TabNavigator = () => {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        tabBarIcon: ({ focused }) => {
          let emoji = '❓';
          if (route.name === 'Dashboard') emoji = '🏠';
          else if (route.name === 'Analytics') emoji = '📊';
          else if (route.name === 'SavedInsteadTab') emoji = '💰';
          else if (route.name === 'Budgets') emoji = '🎯';
          else if (route.name === 'History') emoji = '🕒';

          return (
            <Text className={`text-xl ${focused ? 'opacity-100 scale-110' : 'opacity-60'}`} style={{ includeFontPadding: false }}>
              {emoji}
            </Text>
          );
        },
        tabBarActiveTintColor: '#22c55e', // primary-500
        tabBarInactiveTintColor: '#64748b', // slate-500
        tabBarStyle: {
          backgroundColor: '#ffffff',
          borderTopWidth: 1,
          borderTopColor: '#f1f5f9',
          paddingBottom: Platform.OS === 'ios' ? 24 : 12,
          paddingTop: 8,
          height: Platform.OS === 'ios' ? 84 : 68,
        },
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: '600',
        },
        headerShown: false,
      })}
    >
      <Tab.Screen 
        name="Dashboard" 
        component={DashboardScreen} 
        options={{ title: 'Home' }}
      />
      <Tab.Screen 
        name="Analytics" 
        component={AnalyticsScreen} 
        options={{ title: 'Analytics' }}
      />
      <Tab.Screen 
        name="SavedInsteadTab" 
        component={SavedInsteadScreen} 
        options={{ title: 'Saved' }}
      />
      <Tab.Screen 
        name="Budgets" 
        component={BudgetsScreen} 
        options={{ title: 'Budgets' }}
      />
      <Tab.Screen 
        name="History" 
        component={HistoryScreen} 
        options={{ title: 'History' }}
      />
    </Tab.Navigator>
  );
};

const NavigationContent = () => {
  const { user, loading } = useUser();
  const userId = user?.id;
  // Bind the device inbox to the signed-in user before any screen syncs it.
  // Idempotent; switching users abandons inbox work still running for the old one.
  InboxService.setActiveUser(userId ?? null);

  // The cold-start link / notification must be acted on once per app session,
  // not again whenever the user object changes (e.g. after push-token sync).
  const initialUrlHandledRef = useRef(false);
  const initialNotificationHandledRef = useRef(false);

  // Navigation requested before the container is ready is queued, not dropped.
  // Queued entries are tied to the user they were requested for.
  const pendingNavigationRef = useRef(new PendingNavigation());
  const currentUserIdRef = useRef<string | undefined>(userId);
  currentUserIdRef.current = userId;
  const handleNavigationReady = useCallback(() => {
    pendingNavigationRef.current.flush(currentUserIdRef.current);
  }, []);

  // Subscribed once per signed-in user id; removed on sign-out/switch/unmount.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const pending = pendingNavigationRef.current;
    const runWhenReady = (action: () => void) =>
      pending.request(userId, () => {
        // Re-check at run time: the user may have changed since this was requested
        if (!cancelled && currentUserIdRef.current === userId) action();
      }, navigationRef.isReady());

    const navigateWithUrl = async (url: string) => {
      const target = parseDeepLink(url);
      if (!target || cancelled) return;

      if (target.type === 'add-expense') {
        const groups = await DBService.getGroups(userId);
        if (cancelled) return;
        const activeGroups = groups.filter((g) => !g.is_archived);
        const targetGroup = activeGroups.length > 0 ? activeGroups[0] : groups[0];
        runWhenReady(() => {
          if (targetGroup) {
            navigationRef.navigate('GroupDetails', {
              groupId: targetGroup.id,
              openExpenseModal: !targetGroup.is_archived,
            } as any);
          } else {
            navigationRef.navigate('MainTabs', { screen: 'Dashboard' } as any);
          }
        });
      } else if (target.type === 'group') {
        // GroupScreen checks membership before loading or opening anything
        runWhenReady(() =>
          navigationRef.navigate('GroupDetails', { groupId: target.groupId, openExpenseModal: true } as any)
        );
      } else if (target.type === 'saved') {
        runWhenReady(() =>
          navigationRef.navigate('MainTabs', {
            screen: 'SavedInsteadTab',
            params: { openSavedModal: true },
          } as any)
        );
      }
    };

    // Tapping a push notification carrying { groupId } opens that group.
    const navigateFromNotification = (data: Record<string, any>) => {
      const groupId = groupIdFromNotification(data);
      if (!groupId || cancelled) return;
      runWhenReady(() => navigationRef.navigate('GroupDetails', { groupId } as any));
    };

    if (!initialUrlHandledRef.current) {
      Linking.getInitialURL()
        .then((url) => {
          // Mark as handled only when actually consumed (survives StrictMode re-runs)
          if (cancelled || initialUrlHandledRef.current) return;
          initialUrlHandledRef.current = true;
          if (url) navigateWithUrl(url);
        })
        .catch(() => {});
    }

    // Handles the app being cold-started by tapping a notification.
    if (!initialNotificationHandledRef.current) {
      getInitialNotificationData()
        .then((data) => {
          if (cancelled || initialNotificationHandledRef.current) return;
          initialNotificationHandledRef.current = true;
          if (data) navigateFromNotification(data);
        })
        .catch(() => {});
    }

    const subscription = Linking.addEventListener('url', (event: { url: string }) => {
      navigateWithUrl(event.url);
    });
    const notifSubscription = addNotificationTapListener(navigateFromNotification);
    return () => {
      cancelled = true;
      // Sign-out / user switch / unmount: nothing queued for this user may run later
      pending.clear();
      subscription.remove();
      notifSubscription.remove();
    };
  }, [userId]);

  if (loading) {
    return (
      <View className="flex-1 bg-white justify-center items-center">
        <ActivityIndicator size="large" color="#22c55e" />
        <Text className="text-slate-500 mt-4 font-semibold text-sm">Loading MoneyMate...</Text>
      </View>
    );
  }

  return (
    <NavigationContainer ref={navigationRef} onReady={handleNavigationReady}>
      <RootStack.Navigator screenOptions={{ headerShown: false }}>
        {user === null ? (
          <RootStack.Screen name="Welcome" component={WelcomeScreen} />
        ) : (
          <>
            <RootStack.Screen name="MainTabs" component={TabNavigator} />
            <RootStack.Screen 
              name="GroupDetails" 
              component={GroupScreen} 
              options={{ headerShown: false }} 
            />
            <RootStack.Screen 
              name="Settle" 
              component={SettleScreen} 
              options={{ headerShown: false }} 
            />
            <RootStack.Screen 
              name="Inbox" 
              component={InboxScreen} 
              options={{ headerShown: false }} 
            />
          </>
        )}
      </RootStack.Navigator>
    </NavigationContainer>
  );
};

export const AppNavigator = () => {
  return (
    <UserProvider>
      <NavigationContent />
    </UserProvider>
  );
};
