import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  FlexWidget, TextWidget, type WidgetConfigurationScreenProps, type WidgetTaskHandlerProps, requestWidgetUpdate,
} from 'react-native-android-widget';
import { appLink } from '../navigation/deepLinks';
import { createReadDatabase } from '../services/db';
import { createScreenReads } from '../services/screenData';
import { AUTH_STORAGE_KEY, createChunkedSecureStorage, createSecureStoreBackend, secureSessionStorage } from '../services/secureSessionStorage';
import { supabase } from '../services/supabase';
import { createWidgetController, widgetAccess, type WidgetBalance } from '../services/widgetAccess';

const LEGACY_KEY = /^widget_(group|user)_/;

export async function purgeWidgetCache(): Promise<void> {
  try {
    const stale = (await AsyncStorage.getAllKeys()).filter((key) => LEGACY_KEY.test(key));
    if (stale.length) await AsyncStorage.multiRemove(stale);
  } catch { /* retry on the next launch */ }
}

const client = supabase;
const controller = client ? createWidgetController(
  widgetAccess, createChunkedSecureStorage(createSecureStoreBackend(), { preserveUnreadable: true }),
  async (ticket) => {
    if (await secureSessionStorage.getItem(`${AUTH_STORAGE_KEY}-signout-pending`) || !widgetAccess.current(ticket)) return null;
    const { data, error } = await client.auth.getSession();
    const session = data.session;
    if (error || !session || !widgetAccess.current(ticket) ||
        (ticket.accountId && session.user.id !== ticket.accountId)) return null;
    const { data: profile, error: profileError } = await client.rpc('get_my_profile')
      .setHeader('Authorization', `Bearer ${session.access_token}`);
    if (profileError || profile?.id !== session.user.id || !profile.onboarding_completed_at) return null;
    return session.user.id;
  },
  (id, ticket) => createScreenReads(createReadDatabase(client, (actor) =>
    actor === id && widgetAccess.current(ticket) ? ticket.revision : null)).widgetSpaces(id),
  (id, space, ticket) => createScreenReads(createReadDatabase(client, (actor) =>
    actor === id && widgetAccess.current(ticket) ? ticket.revision : null)).widgetBalance(id, space),
) : null;

export function WidgetPausedLayout() {
  return <FlexWidget clickAction="OPEN_APP" style={{
    width: 'match_parent', height: 'match_parent', backgroundColor: '#FFFFFF', borderRadius: 16,
    padding: 16, flexDirection: 'column', justifyContent: 'center',
  }}>
    <TextWidget text="MoneyMate" style={{ fontSize: 14, fontWeight: 'bold', color: '#1E293B' }} />
    <TextWidget text="Open the app to see your spending" style={{ fontSize: 12, color: '#64748B', marginTop: 4 }} />
  </FlexWidget>;
}

function BalanceLayout({ data }: { data: WidgetBalance }) {
  const { space, balance } = data;
  const money = Math.abs(balance).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const balanceText = balance > 0 ? `You are owed ₹${money}` : balance < 0 ? `You owe ₹${money}` : 'All settled';
  return <FlexWidget style={{
    width: 'match_parent', height: 'match_parent', backgroundColor: '#FFFFFF', borderRadius: 16,
    padding: 16, flexDirection: 'column', justifyContent: 'space-between',
  }}>
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: appLink(`space/${space.id}`) }} style={{ flexDirection: 'column' }}>
      <TextWidget text="MoneyMate 💸" style={{ fontSize: 14, fontWeight: 'bold', color: '#1E293B' }} />
      <TextWidget text={space.name} style={{ fontSize: 12, color: '#64748B', marginTop: 4 }} />
      {space.type === 'shared' && <TextWidget text={balanceText} style={{
        fontSize: 12, color: balance > 0 ? '#16A34A' : balance < 0 ? '#DC2626' : '#64748B',
      }} />}
    </FlexWidget>
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: appLink(`add-expense?space=${space.id}`) }}
      style={{ width: 'match_parent', height: 36, backgroundColor: '#16A34A', borderRadius: 8,
        justifyContent: 'center', alignItems: 'center' }}>
      <TextWidget text="+ Add Expense" style={{ fontSize: 12, fontWeight: 'bold', color: '#FFFFFF' }} />
    </FlexWidget>
  </FlexWidget>;
}

export function GroupWidgetConfigScreen({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const [state, setState] = useState<Awaited<ReturnType<NonNullable<typeof controller>['choices']>>>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () => {
      setState(undefined);
      void (controller?.choices() ?? Promise.resolve(null)).then((value) => { if (live) setState(value); });
    };
    load();
    const unsubscribe = widgetAccess.subscribe((mode) => { if (mode === 'neutral') load(); });
    return () => { live = false; unsubscribe(); };
  }, [retry]);

  async function choose(accountId: string, spaceId: string) {
    if (saving) return;
    setError('');
    setSaving(true);
    const ticket = widgetAccess.snapshot();
    const data = await controller?.select(widgetInfo.widgetId, accountId, spaceId);
    if (data && widgetAccess.current(ticket)) {
      renderWidget(<BalanceLayout data={data} />);
      setResult('ok');
    } else {
      renderWidget(<WidgetPausedLayout />);
      setError('Could not verify this space. Choose another space or try again.');
      setSaving(false);
    }
  }

  return <View style={{ flex: 1, backgroundColor: '#F8FAFC', padding: 24 }}>
    <Text style={{ color: '#1E293B', fontSize: 20, fontWeight: 'bold', marginBottom: 8 }}>Select a space</Text>
    <Text style={{ color: '#64748B', fontSize: 13, marginBottom: 16 }}>
      Pick a space to show on your home screen.
    </Text>
    {state === undefined && <ActivityIndicator color="#22C55E" />}
    {state === null && <Text style={{ color: '#64748B' }}>Open MoneyMate and finish signing in, then try again online.</Text>}
    {state?.spaces.length === 0 && <Text style={{ color: '#64748B' }}>No spaces available.</Text>}
    {error !== '' && <Text accessibilityRole="alert" style={{ color: '#BE123C', marginVertical: 8 }}>{error}</Text>}
    <ScrollView showsVerticalScrollIndicator={false}>
      {state?.spaces.map((space) => <TouchableOpacity key={space.id} accessibilityRole="button" disabled={saving}
        onPress={() => void choose(state.accountId, space.id)}
        style={{ backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 16, marginBottom: 12 }}>
        <Text style={{ color: '#334155', fontSize: 16, fontWeight: 'bold' }}>{space.name}</Text>
        <Text style={{ color: '#64748B', fontSize: 12 }}>{space.type === 'personal' ? 'Personal spending log' : 'Shared space'}</Text>
      </TouchableOpacity>)}
    </ScrollView>
    {state === null && <TouchableOpacity onPress={() => setRetry((value) => value + 1)} accessibilityRole="button">
      <Text style={{ color: '#047857', paddingVertical: 12 }}>Retry</Text>
    </TouchableOpacity>}
    <TouchableOpacity disabled={saving} onPress={() => setResult('cancel')} accessibilityRole="button">
      <Text style={{ color: '#334155', paddingVertical: 12 }}>Cancel</Text>
    </TouchableOpacity>
  </View>;
}

async function buildWidget(widgetId: number) {
  const ticket = widgetAccess.snapshot();
  const data = await controller?.read(widgetId);
  return data && widgetAccess.current(ticket) ? <BalanceLayout data={data} /> : <WidgetPausedLayout />;
}

export async function widgetTaskHandler({ widgetInfo, widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  await AsyncStorage.multiRemove([`widget_group_${widgetInfo.widgetId}`, `widget_user_${widgetInfo.widgetId}`]).catch(() => {});
  if (widgetAction === 'WIDGET_DELETED') {
    await controller?.forget(widgetInfo.widgetId).catch(() => {});
    return;
  }
  const ticket = widgetAccess.snapshot();
  const widget = await buildWidget(widgetInfo.widgetId);
  renderWidget(widgetAccess.current(ticket) ? widget : <WidgetPausedLayout />);
}

export function triggerGroupBalanceWidgetUpdate(mode: 'neutral' | 'refresh' = 'refresh') {
  if (Platform.OS !== 'android') return;
  void requestWidgetUpdate({
    widgetName: 'GroupBalanceWidget',
    renderWidget: ({ widgetId }) => mode === 'neutral' ? <WidgetPausedLayout /> : buildWidget(widgetId),
  }).catch(() => {});
}

widgetAccess.subscribe(triggerGroupBalanceWidgetUpdate);

/**
 * Account deletion (#15): visits every placed widget, removes any selection that
 * belonged to the deleted account and shows the neutral tile.
 */
export async function forgetAccountWidgets(accountId: string): Promise<void> {
  if (Platform.OS !== 'android' || !controller) return;
  await requestWidgetUpdate({
    widgetName: 'GroupBalanceWidget',
    renderWidget: async ({ widgetId }) => {
      await controller.forgetAccount(widgetId, accountId).catch(() => {});
      return <WidgetPausedLayout />;
    },
  }).catch(() => {});
}
