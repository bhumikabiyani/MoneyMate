import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { uuid } from 'expo-modules-core';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator, type NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ChartPie, House, Inbox, Plus, ReceiptText, type LucideIcon } from 'lucide-react-native';
import { PressableScale } from '../../components/ui/PressableScale';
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
import { useLaunchReady } from '../../navigation/LaunchScreen';
import { useInboxCount } from './useInboxCount';
import { AccountScreen } from '../AccountScreen';
import { createInboxSubmissions } from '../../services/inboxSubmissions';
import { createFinancialMutations } from '../../services/financialMutations';
import { createChunkedSecureStorage, createSecureStoreBackend } from '../../services/secureSessionStorage';
import { pinnedSupabase, supabase } from '../../services/supabase';
import type { SpacesStackParamList, SpacesTabParamList, SpaceShortcut } from '../../navigation/types';
import { DashboardScreen } from '../DashboardScreen';
import { HistoryScreen } from '../HistoryScreen';
import { InsightsScreen } from '../InsightsScreen';
import { useTheme } from '../../theme/ThemeProvider';
import { fontFamily, palettes } from '../../theme/tokens';
import type { Space } from '../../services/spaces';
import { SpacePicker } from './SpacePicker';
import { SpaceScreen } from './SpaceScreen';
import { SpaceWorkspaceProvider, useSpaces } from './SpaceWorkspace';
import { AddFlowContext, useAddFlow } from './addFlow';
import { addSpaceFor, createAddPreferences } from '../../services/addPreferences';
import { haptics } from '../../services/haptics';

const Stack = createNativeStackNavigator<SpacesStackParamList>();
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
  removeBudget: (id: string, budgetId: string) => writer.removeBudget(id, budgetId),
} : null;

export function SpacesApp({ accountId, target }: { accountId: string; target: PushTarget | null }) {
  const epoch = useMemo(() => generation(accountId), [accountId]);
  const isCurrentAccount = useCallback((id = accountId) => id === accountId && epoch !== null && generation(id) === epoch,
    [accountId, epoch]);
  const memberAdapter = useMemo(() => supabase ? createRemoteMembers(supabase, isCurrentAccount) : undefined, [isCurrentAccount]);
  const { colors, scheme } = useTheme();
  const reduced = useReducedMotion();
  const available = !!adapter && !!reads && !!writer && !!inbox;
  useLaunchReady(!available);
  const addPrefs = useMemo(() => createAddPreferences(storage, accountId), [accountId]);
  useEffect(() => { void addPrefs.load(); }, [addPrefs]);
  // Bumped by "Change" in an open Add expense form: the tabs open the space picker.
  const [pickRequest, setPickRequest] = useState(0);
  const addFlow = useMemo(() => ({ prefs: addPrefs, changeSpace: () => setPickRequest((n) => n + 1) }), [addPrefs]);
  if (!adapter || !reads || !writer || !inbox || !isCurrentAccount()) return <AccountScreen onClose={() => undefined} />;

  return <SpaceWorkspaceProvider key={accountId} accountId={accountId} adapter={adapter} reads={reads} writer={writer}
    memberAdapter={memberAdapter} isCurrentAccount={isCurrentAccount}>
    <AddFlowContext.Provider value={addFlow}>
    <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas },
      animation: reduced ? 'fade' : 'slide_from_right' }}>
      <Stack.Screen name="Tabs">
        {({ navigation }) => <SpacesTabs target={target} navigation={navigation} pickRequest={pickRequest} />}
      </Stack.Screen>
      <Stack.Screen name="Space">
        {({ navigation, route }) => <SpaceScreen spaceId={route.params.spaceId} shortcut={route.params.shortcut}
          onShortcut={() => navigation.setParams({ shortcut: undefined })}
          entry={route.params.entry} onEntry={() => navigation.setParams({ entry: undefined })}
          onBack={() => navigation.navigate('Tabs', undefined, { pop: true })} />}
      </Stack.Screen>
      <Stack.Screen name="Account" options={{ animation: reduced ? 'fade' : 'slide_from_bottom' }}>
        {({ navigation }) => <AccountScreen onClose={() => navigation.navigate('Tabs', undefined, { pop: true })} />}
      </Stack.Screen>
    </Stack.Navigator>
    </AddFlowContext.Provider>
  </SpaceWorkspaceProvider>;
}

const tabIcon = (Glyph: LucideIcon) => ({ color, focused }: { color: string; focused: boolean }) =>
  <Glyph size={24} color={color} strokeWidth={focused ? 2.25 : 1.75} />;
const icons = { Home: tabIcon(House), Activity: tabIcon(ReceiptText), Insights: tabIcon(ChartPie), Inbox: tabIcon(Inbox) };

/** Keeps a tab's content below the status bar. */
function TabScene({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>{children}</View>;
}

function SpacesTabs({ target, navigation, pickRequest }: {
  target: PushTarget | null; navigation: NativeStackNavigationProp<SpacesStackParamList, 'Tabs'>; pickRequest: number;
}) {
  const addFlow = useAddFlow();
  const { accountId, index, select } = useSpaces();
  const [inboxCount, setInboxCount] = useInboxCount(accountId);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [picking, setPicking] = useState<{ shortcut: SpaceShortcut; spaces: Space[] } | null>(null);
  const [joining, setJoining] = useState(false);

  // A tapped notification or widget replaces whatever was open over the tabs.
  useEffect(() => {
    if (!target) return;
    setPicking(null);
    setJoining(false);
    if (navigation.getState().routes.at(-1)?.name === 'Account') navigation.navigate('Tabs', undefined, { pop: true });
  }, [target, navigation]);

  // Anything the person does here drops a tap still waiting for its access check, so a
  // late answer can't pull them into a space afterwards. The tap's own opening happens
  // after the check, so it isn't affected.
  const moved = () => appIntent.userNavigated();
  const openSpace = (spaceId: string, shortcut?: SpaceShortcut) => {
    moved();
    select(spaceId);
    navigation.navigate('Space', { spaceId, shortcut }, { pop: true });
  };
  // Settling needs someone to settle with.
  const canSettle = (id: string) => (index?.members.get(id)?.filter((member) => member.status === 'active').length ?? 0) > 1;
  // A new expense opens straight into the space last added to (or the only one);
  // `ask` (a long press, or Change in the form) always shows the picker.
  const start = (shortcut: SpaceShortcut, ask = false) => {
    moved();
    const spaces = index?.data.spaces.filter((space) => !space.is_archived && (shortcut === 'expense' || canSettle(space.id))) ?? [];
    const direct = spaces.length === 1 ? spaces[0].id
      : shortcut === 'expense' && !ask && addFlow ? addSpaceFor(addFlow.prefs.get(), spaces) : null;
    if (direct) openSpace(direct, shortcut);
    else if (spaces.length > 1) setPicking({ shortcut, spaces });
  };
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (pickRequest > 0) startRef.current('expense', true);
  }, [pickRequest]);

  return <>
    <Tabs.Navigator screenListeners={{ tabPress: moved }} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.canvas },
      tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontFamily: fontFamily.bold, fontSize: 11 }, tabBarAllowFontScaling: false,
      tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line, height: 64 + insets.bottom, paddingTop: 6 } }}>
      <Tabs.Screen name="Home" options={{ tabBarIcon: icons.Home }}>
        {({ navigation: tabs }) => <TabScene><DashboardScreen openSpace={openSpace} openAccount={() => { moved(); navigation.navigate('Account'); }}
          openActivity={() => { moved(); tabs.navigate('Activity'); }}
          joinSpace={() => { moved(); setJoining(true); }} settleUp={index?.data.spaces.some((space) => !space.is_archived && canSettle(space.id)) ? () => start('settlement') : undefined}
          logSaving={() => { moved(); tabs.navigate('Insights', { view: 'saved', add: Date.now() }); }}
          target={target ? {
            spaceId: target.spaceId,
            shortcut: target.shortcut,
            isCurrent: () => appIntent.isCurrent(target),
            dismiss: () => appIntent.dismiss(target),
            opened: () => {
              appIntent.dismiss(target);
              if (target.shortcut === 'saved') {
                navigation.navigate('Tabs', { screen: 'Insights', params: { view: 'saved', add: target.id } }, { pop: true });
              } else if (target.shortcut === 'inbox') {
                navigation.navigate('Tabs', { screen: 'Inbox', params: { open: { ...target.inbox, id: target.id } } }, { pop: true });
              }
            },
          } : undefined} /></TabScene>}
      </Tabs.Screen>
      <Tabs.Screen name="Activity" options={{ tabBarIcon: icons.Activity }}>
        {() => <TabScene><HistoryScreen openEntry={(spaceId, entry) => {
          moved();
          select(spaceId);
          navigation.navigate('Space', { spaceId, entry }, { pop: true });
        }} /></TabScene>}
      </Tabs.Screen>
      <Tabs.Screen name="Add" options={{ tabBarButton: () => <View className="flex-1 items-center">
        <PressableScale accessibilityRole="button" accessibilityLabel="Add expense" accessibilityState={{ disabled: !index }}
          accessibilityHint="Hold to choose a space" disabled={!index}
          onPress={() => { haptics.tap(); start('expense'); }}
          onLongPress={() => { haptics.hold(); start('expense', true); }}
          style={{ width: 56, height: 56, borderRadius: 20, marginTop: -20, backgroundColor: colors.primary,
            alignItems: 'center', justifyContent: 'center', elevation: 6 }}>
          <Plus size={26} color={colors.onPrimary} strokeWidth={2.4} />
        </PressableScale>
      </View> }}>{() => null}</Tabs.Screen>
      <Tabs.Screen name="Insights" options={{ tabBarIcon: icons.Insights }}>
        {({ navigation: tabs, route }) => <TabScene><InsightsScreen view={route.params?.view ?? 'spending'}
          onChange={(view) => tabs.setParams({ view, add: undefined })} addSaving={route.params?.add}
          onAddSaving={() => tabs.setParams({ add: undefined })} /></TabScene>}
      </Tabs.Screen>
      <Tabs.Screen name="Inbox" listeners={({ navigation: tabs }) => ({ blur: () => tabs.setParams({ open: undefined }) })} options={{ tabBarIcon: icons.Inbox, tabBarBadge: inboxCount > 0 ? (inboxCount > 99 ? '99+' : inboxCount) : undefined,
        tabBarBadgeStyle: { backgroundColor: colors.gold, color: palettes.light.ink, fontFamily: fontFamily.extrabold, fontSize: 11 },
        tabBarAccessibilityLabel: inboxCount > 0 ? `Inbox, ${inboxCount} to review` : 'Inbox' }}>
        {({ navigation: tabs, route }) => <TabScene><InboxScreen submissions={inbox!} onCount={setInboxCount}
          open={route.params?.open} onOpened={() => tabs.setParams({ open: undefined })} /></TabScene>}
      </Tabs.Screen>
    </Tabs.Navigator>
    {picking && <SpacePicker title={picking.shortcut === 'expense' ? 'Add expense to' : 'Settle up in'} spaces={picking.spaces}
      onClose={() => setPicking(null)} onPick={(space) => { setPicking(null); openSpace(space.id, picking.shortcut); }} />}
    <InvitationFlow entering={joining} onClose={() => setJoining(false)} />
  </>;
}

/** Joining a space: the code entry opened from Home, and the review of any pending invitation link. */
function InvitationFlow({ entering, onClose }: { entering: boolean; onClose(): void }) {
  const { accountId, memberAdapter, refreshAccess } = useSpaces();
  const { pending, isCurrent, queue, dismiss } = useInviteIntent(accountId);
  const id = pending?.id;
  const canReview = useCallback(() => id !== undefined && isCurrent(id), [id, isCurrent]);

  return <>
    {entering && !pending && <InvitationCodeEntry onClose={onClose} onSubmit={(credential) => {
      onClose();
      queue(credential);
    }} />}
    {pending && memberAdapter && <InvitationReview key={pending.id} accountId={accountId} intent={pending}
      adapter={memberAdapter} canContinue={canReview} onClose={() => { onClose(); dismiss(pending.id); }}
      onResult={() => void refreshAccess()} />}
  </>;
}
