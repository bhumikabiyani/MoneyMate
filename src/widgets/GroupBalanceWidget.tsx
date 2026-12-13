import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  FlexWidget,
  TextWidget,
  WidgetConfigurationScreenProps,
  WidgetTaskHandlerProps,
  requestWidgetUpdate,
} from 'react-native-android-widget';

/**
 * Home-screen widget: TEMPORARILY PAUSED (issue #8).
 *
 * The v1 widget let anyone pick any user profile and showed that user's group
 * balances, read with the device-id identity. Until it is rebuilt on accounts and
 * schema v2 it:
 * - shows no financial data, names or groups (only a neutral "open the app" tile);
 * - performs no database queries and has no user picker;
 * - deletes the per-widget selections the v1 widget cached on the device.
 */

const LEGACY_KEY = /^widget_(group|user)_/;

/** Removes the cached v1 selections (group id, user id) of every widget. */
export async function purgeWidgetCache(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const stale = keys.filter((k) => LEGACY_KEY.test(k));
    if (stale.length > 0) await AsyncStorage.multiRemove(stale);
  } catch {
    // retried on the next launch
  }
}

async function purgeWidget(widgetId: number): Promise<void> {
  try {
    await AsyncStorage.multiRemove([`widget_group_${widgetId}`, `widget_user_${widgetId}`]);
  } catch {
    // retried on the next launch
  }
}

// ====================================================
// 1. WIDGET UI
// ====================================================
export function WidgetPausedLayout() {
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        width: 'match_parent',
        height: 'match_parent',
        backgroundColor: '#FFFFFF',
        borderRadius: 16,
        padding: 16,
        flexDirection: 'column',
        justifyContent: 'center',
      }}
    >
      <TextWidget text="MoneyMate" style={{ fontSize: 14, fontWeight: 'bold', color: '#1E293B' }} />
      <TextWidget
        text="Open the app to see your spending"
        style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}
      />
    </FlexWidget>
  );
}

// ====================================================
// 2. CONFIGURATION SCREEN (no user picker, no data)
// ====================================================
export function GroupWidgetConfigScreen({ setResult }: WidgetConfigurationScreenProps) {
  return (
    <View style={{ flex: 1, backgroundColor: '#F8FAFC', padding: 24, justifyContent: 'center' }}>
      <Text style={{ fontSize: 20, fontWeight: '800', color: '#1E293B', textAlign: 'center', marginBottom: 8 }}>
        Widget coming back soon
      </Text>
      <Text style={{ fontSize: 14, color: '#64748B', textAlign: 'center', marginBottom: 28 }}>
        The balance widget is paused while MoneyMate moves to secure accounts.
      </Text>
      <TouchableOpacity
        onPress={() => setResult('cancel')}
        style={{ alignSelf: 'center', backgroundColor: '#22C55E', borderRadius: 16, paddingHorizontal: 24, paddingVertical: 12 }}
      >
        <Text style={{ color: '#FFFFFF', fontWeight: '600' }}>Close</Text>
      </TouchableOpacity>
    </View>
  );
}

// ====================================================
// 3. BACKGROUND TASK HANDLER
// ====================================================
export async function widgetTaskHandler({ widgetInfo, widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  await purgeWidget(widgetInfo.widgetId);
  if (widgetAction === 'WIDGET_DELETED') return;
  renderWidget(<WidgetPausedLayout />);
}

/** Re-renders every placed widget with the neutral tile (replaces any balance still shown). */
export function triggerGroupBalanceWidgetUpdate() {
  try {
    requestWidgetUpdate({
      widgetName: 'GroupBalanceWidget',
      renderWidget: async (widgetInfo) => {
        await purgeWidget(widgetInfo.widgetId);
        return <WidgetPausedLayout />;
      },
    });
  } catch {
    // no widgets placed, or widgets unsupported in this build
  }
}
