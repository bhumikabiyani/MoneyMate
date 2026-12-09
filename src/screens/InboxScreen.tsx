import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/types';
import { InboxService, InboxItem } from '../services/inbox';
import { GmailService } from '../services/gmail';
import { DBService } from '../services/db';
import { useUser } from '../hooks/useUser';
import { Group } from '../types';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days}d ago`;
}

export const InboxScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const { user } = useUser();

  const [loading, setLoading] = useState(true);
  const [listenerEnabled, setListenerEnabled] = useState(false);
  const [gmailConnected, setGmailConnected] = useState(false);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [items, setItems] = useState<InboxItem[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [pickerFor, setPickerFor] = useState<InboxItem | null>(null);
  const gmailConfigured = GmailService.isConfigured();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await InboxService.syncNow().catch(() => 0);
      const [enabled, pending, userGroups, gmail] = await Promise.all([
        InboxService.isListenerEnabled(),
        InboxService.getPending(),
        user?.id ? DBService.getGroups(user.id) : Promise.resolve([]),
        gmailConfigured ? GmailService.isConnected() : Promise.resolve(false),
      ]);
      setListenerEnabled(enabled);
      setItems(pending);
      setGroups(userGroups.filter((g) => !g.is_archived));
      setGmailConnected(gmail);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh])
  );

  const handleEnableAccess = async () => {
    await InboxService.openAccessSettings();
    Alert.alert(
      'One more step',
      'In the system screen that just opened, find "MoneyMate" under Notification access and turn it ON. Then come back here.',
      [{ text: 'OK', onPress: refresh }]
    );
  };

  const handleIgnore = async (item: InboxItem) => {
    await InboxService.markIgnored(item.id);
    setItems((prev) => prev.filter((i) => i.id !== item.id));
  };

  const handleIgnoreAll = () => {
    Alert.alert('Ignore all?', `${items.length} pending expenses will be dismissed.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Ignore all',
        style: 'destructive',
        onPress: async () => {
          await InboxService.ignoreAll();
          setItems([]);
        },
      },
    ]);
  };

  const handleConnectGmail = async () => {
    setGmailBusy(true);
    try {
      const ok = await GmailService.connect();
      setGmailConnected(ok);
      if (!ok) Alert.alert('Not connected', 'Google sign-in was cancelled or failed.');
      else refresh();
    } catch (e: any) {
      Alert.alert('Gmail error', e?.message || 'Failed to connect Gmail.');
    } finally {
      setGmailBusy(false);
    }
  };

  const handleDisconnectGmail = () => {
    Alert.alert('Disconnect Gmail?', 'Bank alert emails will no longer be imported.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: async () => {
          await GmailService.disconnect();
          setGmailConnected(false);
        },
      },
    ]);
  };

  const handleChooseGroup = (group: Group) => {
    const item = pickerFor;
    setPickerFor(null);
    if (!item) return;
    navigation.navigate('GroupDetails', {
      groupId: group.id,
      openExpenseModal: true,
      prefillAmount: String(item.amount),
      prefillTitle: item.payee,
      prefillDateMs: item.whenMs,
      inboxItemId: item.id,
    });
  };

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      {/* Header */}
      <View className="px-6 pt-4 pb-3 flex-row items-center justify-between bg-white border-b border-slate-100">
        <View className="flex-row items-center">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="w-9 h-9 rounded-full bg-slate-100 items-center justify-center mr-3"
          >
            <Text className="text-slate-600 text-base font-bold">‹</Text>
          </TouchableOpacity>
          <View>
            <Text className="text-slate-500 text-[10px] font-semibold uppercase tracking-wider">Auto-import</Text>
            <Text className="text-xl font-black text-slate-800 tracking-tight">Expense Inbox 📥</Text>
          </View>
        </View>
        {items.length > 1 && (
          <TouchableOpacity onPress={handleIgnoreAll}>
            <Text className="text-brand-rose text-xs font-bold">Ignore all</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView className="flex-1 px-5 pt-4" showsVerticalScrollIndicator={false}>
        {/* Permission banner */}
        {!listenerEnabled && (
          <Card variant="flat" className="bg-amber-50 border border-amber-200 rounded-3xl p-5 mb-4">
            <Text className="text-amber-900 text-sm font-extrabold mb-1">Enable auto-capture 🔔</Text>
            <Text className="text-amber-800 text-xs leading-relaxed mb-3">
              MoneyMate reads payment notifications from GPay, PhonePe, Paytm and your bank SMS alerts,
              and queues them here — no manual typing. It never reads personal chats.
            </Text>
            <Button title="Enable Notification Access" onPress={handleEnableAccess} size="sm" />
          </Card>
        )}

        {/* Gmail source card */}
        {gmailConfigured && (
          <Card variant="flat" className="bg-white border border-slate-100 rounded-3xl p-4 mb-4 flex-row items-center justify-between">
            <View className="flex-row items-center flex-1 mr-2">
              <Text className="text-xl mr-3">📧</Text>
              <View className="flex-1">
                <Text className="text-slate-800 text-xs font-extrabold">
                  {gmailConnected ? 'Gmail connected' : 'Import from Gmail'}
                </Text>
                <Text className="text-slate-400 text-[10px] mt-0.5">
                  {gmailConnected
                    ? 'Bank & credit-card alert emails are scanned'
                    : 'Reads bank alert emails (incl. credit cards)'}
                </Text>
              </View>
            </View>
            {gmailConnected ? (
              <TouchableOpacity onPress={handleDisconnectGmail}>
                <Text className="text-red-400 text-xs font-bold">Disconnect</Text>
              </TouchableOpacity>
            ) : (
              <Button
                title={gmailBusy ? 'Connecting…' : 'Connect'}
                variant="outline"
                size="sm"
                onPress={handleConnectGmail}
                disabled={gmailBusy}
              />
            )}
          </Card>
        )}

        {loading ? (
          <View className="py-16 items-center">
            <ActivityIndicator size="large" color="#22c55e" />
          </View>
        ) : items.length === 0 ? (
          <Card variant="outline" className="items-center justify-center py-12 bg-white border-dashed border-slate-300">
            <Text className="text-3xl mb-2">🎉</Text>
            <Text className="text-slate-700 font-bold text-base">All caught up</Text>
            <Text className="text-slate-400 text-xs text-center mt-1 px-10">
              {listenerEnabled
                ? 'New UPI payments and bank alerts will appear here automatically.'
                : 'Enable notification access above, then pay via UPI as usual — expenses will queue themselves.'}
            </Text>
          </Card>
        ) : (
          items.map((item) => (
            <TouchableOpacity
              key={item.id}
              activeOpacity={0.8}
              onLongPress={() =>
                Alert.alert('Original notification', item.rawText || item.rawTitle || '(no text)')
              }
            >
              <Card variant="outline" className="bg-white rounded-2xl p-4 mb-3 border-slate-100">
                <View className="flex-row items-center justify-between">
                  <View className="flex-1 mr-3">
                    <Text className="text-slate-800 text-sm font-extrabold" numberOfLines={1}>
                      {item.payee}
                    </Text>
                    <Text className="text-slate-400 text-[11px] font-semibold mt-0.5">
                      {item.source} · {relativeTime(item.whenMs)}
                    </Text>
                  </View>
                  <Text className="text-slate-900 text-base font-black">
                    ₹{item.amount.toLocaleString('en-IN')}
                  </Text>
                </View>
                <View className="flex-row mt-3">
                  <Button
                    title="Add to a group →"
                    size="sm"
                    onPress={() => setPickerFor(item)}
                    className="flex-1 mr-2"
                  />
                  <Button
                    title="Ignore"
                    size="sm"
                    variant="ghost"
                    onPress={() => handleIgnore(item)}
                  />
                </View>
              </Card>
            </TouchableOpacity>
          ))
        )}

        <Text className="text-slate-400 text-[10px] text-center mt-2 mb-8 px-6">
          Long-press an item to see the original notification text.
        </Text>
      </ScrollView>

      {/* Group picker */}
      <Modal visible={pickerFor !== null} onClose={() => setPickerFor(null)} title="Add to which group?">
        {pickerFor && (
          <Text className="text-slate-500 text-xs mb-3">
            ₹{pickerFor.amount.toLocaleString('en-IN')} · {pickerFor.payee}
          </Text>
        )}
        {groups.length === 0 ? (
          <Text className="text-slate-400 text-xs py-4 text-center">
            No active groups. Create one from the Dashboard first.
          </Text>
        ) : (
          groups.map((g) => (
            <TouchableOpacity
              key={g.id}
              onPress={() => handleChooseGroup(g)}
              className="flex-row items-center justify-between bg-slate-50 border border-slate-100 rounded-2xl px-4 py-3.5 mb-2"
            >
              <View className="flex-row items-center">
                <Text className="text-lg mr-2">{g.name.toLowerCase().includes('personal') ? '👤' : '👥'}</Text>
                <Text className="text-slate-800 text-sm font-bold">{g.name}</Text>
              </View>
              <Text className="text-primary-500 text-xs font-bold">Select →</Text>
            </TouchableOpacity>
          ))
        )}
      </Modal>
    </SafeAreaView>
  );
};
