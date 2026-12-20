import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestWidgetUpdate, type WidgetInfo, type WidgetTaskHandlerProps } from 'react-native-android-widget';
import { createReadDatabase } from '../services/db';
import { createScreenReads } from '../services/screenData';
import { AUTH_STORAGE_KEY, createChunkedSecureStorage, createSecureStoreBackend, secureSessionStorage } from '../services/secureSessionStorage';
import { supabase } from '../services/supabase';
import { createWidgetController, widgetAccess } from '../services/widgetAccess';
import { balanceWidget, pausedWidget } from './widgetLayouts';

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

export const loadWidgetSpaces = () => controller?.choices() ?? Promise.resolve(null);

/** Saves the chosen space and returns the tile to draw, or null if the space could not be verified. */
export async function chooseWidgetSpace(widgetInfo: WidgetInfo, accountId: string, spaceId: string) {
  const ticket = widgetAccess.snapshot();
  const data = await controller?.select(widgetInfo.widgetId, accountId, spaceId);
  return data && widgetAccess.current(ticket) ? balanceWidget(data, widgetInfo) : null;
}

async function buildWidget(widgetInfo: WidgetInfo) {
  const ticket = widgetAccess.snapshot();
  const data = await controller?.read(widgetInfo.widgetId);
  return data && widgetAccess.current(ticket) ? balanceWidget(data, widgetInfo) : pausedWidget(widgetInfo);
}

export async function widgetTaskHandler({ widgetInfo, widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  await AsyncStorage.multiRemove([`widget_group_${widgetInfo.widgetId}`, `widget_user_${widgetInfo.widgetId}`]).catch(() => {});
  if (widgetAction === 'WIDGET_DELETED') {
    await controller?.forget(widgetInfo.widgetId).catch(() => {});
    return;
  }
  const ticket = widgetAccess.snapshot();
  const widget = await buildWidget(widgetInfo);
  renderWidget(widgetAccess.current(ticket) ? widget : pausedWidget(widgetInfo));
}

export function triggerGroupBalanceWidgetUpdate(mode: 'neutral' | 'refresh' = 'refresh') {
  if (Platform.OS !== 'android') return;
  void requestWidgetUpdate({
    widgetName: 'GroupBalanceWidget',
    renderWidget: (info) => mode === 'neutral' ? pausedWidget(info) : buildWidget(info),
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
    renderWidget: async (info) => {
      await controller.forgetAccount(info.widgetId, accountId).catch(() => {});
      return pausedWidget(info);
    },
  }).catch(() => {});
}
