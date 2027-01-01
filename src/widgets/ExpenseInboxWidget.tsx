import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestWidgetUpdate, type WidgetInfo, type WidgetTaskHandlerProps } from 'react-native-android-widget';
import { InboxService } from '../services/inbox';
import { AUTH_STORAGE_KEY, secureSessionStorage } from '../services/secureSessionStorage';
import { widgetAccess } from '../services/widgetAccess';
import { inboxWidget, type InboxTile } from './inboxWidgetLayouts';

/** Must equal the widget's name in app.json and in the native InboxWidget.kt (a test enforces this). */
export const INBOX_WIDGET = 'ExpenseInboxWidget';

/** What a placed widget shows. It belongs to the account that chose it. */
type Choice = { accountId: string; payments: boolean };
const CHOICE = 'widget.inbox.v1.';
const choiceKey = (widgetId: number) => `${CHOICE}${widgetId}`;
const signedOut: InboxTile = { capture: 'signedOut', count: 0, payments: [] };

async function readChoice(widgetId: number): Promise<Choice | null> {
  try {
    const value = JSON.parse(await AsyncStorage.getItem(choiceKey(widgetId)) ?? 'null') as Partial<Choice> | null;
    return typeof value?.accountId === 'string' ? { accountId: value.accountId, payments: value.payments === true } : null;
  } catch {
    return null;
  }
}

/** The Inbox on this phone, or null when signed out, signing out or unreadable. No network. */
async function readInbox() {
  // An account change while reading starts the read again for the new account.
  for (let attempt = 0; attempt < 3; attempt++) {
    const ticket = widgetAccess.snapshot();
    if (ticket.accountId === null) return null;
    try {
      if (await secureSessionStorage.getItem(`${AUTH_STORAGE_KEY}-signout-pending`)) return null;
      const inbox = await InboxService.snapshot();
      if (widgetAccess.current(ticket)) return inbox;
    } catch {
      if (widgetAccess.current(ticket)) return null;
    }
  }
  return null;
}

async function buildWidget(info: WidgetInfo) {
  const choice = await readChoice(info.widgetId);
  const inbox = await readInbox();
  if (!inbox) return inboxWidget(signedOut, info);
  // Shops and amounts show only for the account that asked for them.
  const payments = choice?.payments && choice.accountId === inbox.accountId ? inbox.items : [];
  return inboxWidget({ capture: inbox.capture, count: inbox.items.length, payments }, info);
}

/** The account to set the widget up for and its current choice (null if new), or null when signed out. */
export async function loadInboxChoice(widgetId: number) {
  const inbox = await readInbox();
  if (!inbox) return null;
  const choice = await readChoice(widgetId);
  return { accountId: inbox.accountId, payments: choice?.accountId === inbox.accountId ? choice.payments : null };
}

/** Saves the choice and returns the tile to draw. Rejects if it could not be saved. */
export async function chooseInboxWidget(info: WidgetInfo, choice: Choice) {
  await AsyncStorage.setItem(choiceKey(info.widgetId), JSON.stringify(choice));
  return buildWidget(info);
}

export async function inboxWidgetTaskHandler({ widgetInfo, widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  if (widgetAction === 'WIDGET_DELETED') {
    await AsyncStorage.removeItem(choiceKey(widgetInfo.widgetId)).catch(() => {});
    return;
  }
  const ticket = widgetAccess.snapshot();
  const widget = await buildWidget(widgetInfo);
  renderWidget(widgetAccess.current(ticket) ? widget : await buildWidget(widgetInfo));
}

export function updateInboxWidgets() {
  if (Platform.OS !== 'android') return;
  void requestWidgetUpdate({ widgetName: INBOX_WIDGET, renderWidget: buildWidget }).catch(() => {});
}

// 'neutral' = the account or its access changed; balances ('refresh') are not shown here.
widgetAccess.subscribe((mode) => { if (mode === 'neutral') updateInboxWidgets(); });
InboxService.onChange(updateInboxWidgets);

/** Account deletion (#15): forgets what the deleted account chose to show. */
export async function forgetInboxWidgets(accountId: string): Promise<void> {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(CHOICE));
  for (const key of keys) {
    const choice = await readChoice(Number(key.slice(CHOICE.length)));
    if (choice?.accountId === accountId) await AsyncStorage.removeItem(key);
  }
}
