import React, { useCallback, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, ActivityIndicator, Alert, AppState, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { InboxService, type PendingInboxItem } from '../services/inbox';
import { inboxConsent } from '../services/inboxConsent';
import { FinancialMutationError } from '../services/financialMutations';
import type { ExpenseFields } from '../services/financialInputs';
import type { InboxSubmissions } from '../services/inboxSubmissions';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { ExpenseForm } from './spaces/FinancialForms';
import { useSpaces } from './spaces/SpaceWorkspace';

function relativeTime(ms: number): string {
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days}d ago`;
}

export function InboxScreen({ submissions, onBack }: { submissions: InboxSubmissions; onBack(): void }) {
  const { accountId, index, canWriteFinancial, writeFinancial, writing, isCurrentAccount, refresh: refreshSpaces } = useSpaces();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [androidAccess, setAndroidAccess] = useState(false);
  const [items, setItems] = useState<PendingInboxItem[]>([]);
  const [syncFailed, setSyncFailed] = useState(false);
  const [legacyCount, setLegacyCount] = useState(0);
  const [pickerFor, setPickerFor] = useState<PendingInboxItem | null>(null);
  const [review, setReview] = useState<{ item: PendingInboxItem; spaceId: string } | null>(null);
  const [notice, setNotice] = useState('');
  const [disclosure, setDisclosure] = useState(false);
  const [original, setOriginal] = useState<PendingInboxItem | null>(null);
  const [changingConsent, setChangingConsent] = useState(false);
  const refreshSeq = useRef(0);
  const busy = useRef(false);
  const mounted = useRef(false);
  const canCapture = inboxConsent.supported();

  const refresh = useCallback(async (manual = false) => {
    if (!mounted.current || !isCurrentAccount()) return [];
    const seq = ++refreshSeq.current;
    if (manual) setRefreshing(true);
    const current = () => mounted.current && seq === refreshSeq.current && isCurrentAccount();
    try {
      const [enabled, legacy] = await Promise.all([
        inboxConsent.hasAndroidAccess(), InboxService.getLegacyInboxSummary(accountId), InboxService.syncNow(accountId),
      ]);
      const pending = await InboxService.getPending(accountId);
      if (current()) {
        setAndroidAccess(enabled);
        setItems(pending);
        setLegacyCount(legacy.total);
        setSyncFailed(InboxService.lastSyncFailed());
      }
      return pending;
    } catch {
      if (current()) setSyncFailed(true);
      return [];
    } finally {
      if (current()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [accountId, isCurrentAccount]);

  useFocusEffect(useCallback(() => {
    mounted.current = true;
    void refresh();
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh(); });
    return () => { mounted.current = false; ++refreshSeq.current; listener.remove(); };
  }, [refresh]));

  async function changeConsent(allowed: boolean) {
    if (!isCurrentAccount() || changingConsent) return;
    setChangingConsent(true);
    try {
      if (allowed && !(await inboxConsent.hasAndroidAccess())) {
        if (isCurrentAccount()) {
          setAndroidAccess(false);
          setNotice('Enable notification access in Android settings first.');
        }
        return;
      }
      const changed = await InboxService.setAccountConsent(accountId, allowed);
      if (isCurrentAccount()) {
        setNotice(changed ? allowed ? 'Capture allowed for this account.' : 'Capture stopped for this account.'
          : 'Could not update capture consent. Try again.');
        if (changed) setDisclosure(false);
      }
    } finally {
      if (isCurrentAccount()) setChangingConsent(false);
    }
  }

  async function openAndroidSettings() {
    if (!isCurrentAccount()) return;
    const opened = await inboxConsent.openAndroidSettings();
    if (isCurrentAccount()) setNotice(opened
      ? 'After enabling Android access, return here and choose Allow for this account.'
      : 'Android notification settings could not be opened.');
  }

  function importLegacy() {
    Alert.alert('Import earlier captures?', 'These captures have no account owner. Import them only if they are yours.', [
      { text: 'Not now', style: 'cancel' },
      { text: 'Import', onPress: () => {
        if (!isCurrentAccount()) return;
        void InboxService.importLegacyInbox({ userConfirmed: true }, accountId).then(() => refresh()).catch(() => {
          if (isCurrentAccount()) setNotice('Could not import earlier captures.');
        });
      } },
    ]);
  }

  function ignore(item?: PendingInboxItem) {
    if (!isCurrentAccount() || busy.current) return;
    const update = item ? InboxService.markIgnored(item.id, accountId) : InboxService.ignoreAll(accountId);
    void update.then(() => refresh()).catch(() => {
      if (isCurrentAccount()) setNotice('Could not update the Inbox. Try again.');
    });
  }

  async function save(item: PendingInboxItem, spaceId: string, fields?: ExpenseFields) {
    if (!isCurrentAccount() || busy.current) return;
    busy.current = true;
    setNotice('');
    try {
      const result = await writeFinancial('expense', spaceId, () => fields
        ? submissions.confirm(accountId, item.id, { spaceId, fields }) : submissions.retry(accountId, item.id),
      { fromInbox: true });
      if (isCurrentAccount()) {
        setReview(null);
        setNotice(result === 'deleted' ? 'This payment was previously saved and its expense was deleted.' : 'Expense saved.');
      }
    } catch (err) {
      const pending = await refresh();
      if (isCurrentAccount() && (!fields || pending.some((row) => row.id === item.id && row.submission))) {
        setReview(null);
        setNotice(err instanceof FinancialMutationError && err.code === 'uncertain'
          ? 'Could not confirm the save. Retry the saved submission here.'
          : err instanceof Error ? err.message : 'Could not save this payment.');
      }
      throw err;
    } finally {
      busy.current = false;
      if (isCurrentAccount()) void refresh();
    }
  }

  if (!isCurrentAccount()) return null;
  const canUseSpace = (id: string) => index?.spaces.get(id)?.is_archived === false;
  const spaces = index?.data.spaces.filter((space) => !space.is_archived) ?? [];
  const reviewSpace = review && index?.spaces.get(review.spaceId);
  const reviewCategories = index?.data.categories.filter((category) =>
    category.space_id === null || category.space_id === reviewSpace?.id) ?? [];
  const people = (reviewSpace && index?.members.get(reviewSpace.id) || []).flatMap((member) => {
    const profile = index?.profiles.get(member.user_id);
    return member.status === 'active' && profile?.deleted_at === null
      ? [{ id: member.user_id, name: member.user_id === accountId ? 'You' : profile.display_name ?? 'Member' }] : [];
  }).sort((a, b) => Number(b.id === accountId) - Number(a.id === accountId));
  const dismissible = items.filter((item) => !item.submission);

  return <SafeAreaView edges={[]} className="flex-1 bg-slate-50">
    <View className="px-6 pt-4 pb-3 flex-row items-center justify-between bg-white border-b border-slate-100">
      <View className="flex-row items-center">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to dashboard" onPress={onBack}
          className="w-9 h-9 rounded-full bg-slate-100 items-center justify-center mr-3">
          <Text className="text-slate-600 text-base font-bold">‹</Text>
        </TouchableOpacity>
        <View>
          <Text className="text-slate-500 text-[10px] font-semibold uppercase tracking-wider">Auto-import</Text>
          <Text className="text-xl font-black text-slate-800 tracking-tight">Expense Inbox 📥</Text>
        </View>
      </View>
      {dismissible.length > 1 && <TouchableOpacity disabled={writing} onPress={() => Alert.alert(
        'Ignore unsubmitted payments?', `${dismissible.length} payments will be dismissed.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Ignore', style: 'destructive', onPress: () => ignore() },
        ])}>
        <Text className="text-brand-rose text-xs font-bold">Ignore all</Text>
      </TouchableOpacity>}
    </View>

    <ScrollView className="flex-1 px-5 pt-4" showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => {
        void refresh(true);
        void refreshSpaces({ force: true });
      }} />}>
      {canCapture && <Card variant="flat" className="bg-amber-50 border border-amber-200 rounded-3xl p-5 mb-4">
        <Text className="text-amber-900 text-sm font-extrabold mb-1">Notification capture</Text>
        <Text className="text-amber-800 text-xs leading-relaxed mb-3">
          {androidAccess ? 'Android notification access is on. Capture runs only while it is allowed for this account.'
            : 'Allow Android notification access to review payment suggestions here.'}
        </Text>
        <Button title="Notification access settings" size="sm" onPress={() => setDisclosure(true)} />
      </Card>}
      {legacyCount > 0 && <Card variant="outline" className="mb-4">
        <Text className="text-slate-800 text-xs font-extrabold mb-2">{legacyCount} earlier captures on this phone</Text>
        <Button title="Review & import" size="sm" variant="outline" onPress={importLegacy} />
      </Card>}
      {notice !== '' && <Text accessibilityRole="alert" className="text-slate-700 font-semibold mb-3">{notice}</Text>}
      {syncFailed && <Card variant="flat" className="bg-amber-50 p-3 mb-4">
        <Text className="text-amber-800 text-xs mb-2">Could not read the Inbox. Captures stay on this device.</Text>
        <Button title="Retry Inbox" size="sm" variant="outline" onPress={() => void refresh(true)} />
      </Card>}
      {loading ? <ActivityIndicator className="py-16" color="#22c55e" /> : !items.length && !syncFailed ?
        <Card variant="outline" className="items-center py-12 bg-white border-dashed border-slate-300">
          <Text className="text-3xl mb-2">🎉</Text>
          <Text className="text-slate-700 font-bold">All caught up</Text>
          <Text className="text-slate-500 text-xs mt-2 text-center">Detected payments will appear here for review.</Text>
        </Card> : items.map((item) => {
          const destination = item.submission?.spaceId;
          return <TouchableOpacity key={item.id} activeOpacity={0.8} onLongPress={() => {
            if (isCurrentAccount()) setOriginal(item);
          }}>
            <Card variant="outline" className="bg-white rounded-2xl p-4 mb-3 border-slate-100">
              <View className="flex-row items-center justify-between">
                <View className="flex-1 mr-3">
                  <Text className="text-slate-800 text-sm font-extrabold" numberOfLines={1}>{item.payee}</Text>
                  <Text className="text-slate-400 text-[11px] font-semibold mt-0.5">
                    {item.source} · {relativeTime(item.whenMs)}
                  </Text>
                  {destination && <Text className="text-amber-700 text-xs mt-1">
                    {canUseSpace(destination) ? `Saved submission · ${index?.spaces.get(destination)?.name}`
                      : 'The original space is currently unavailable or archived.'}
                  </Text>}
                  {item.maybeAdded && <Text className="text-amber-700 text-xs mt-1">
                    An earlier version may have saved this payment. Check your activity before adding it.
                  </Text>}
                </View>
                <Text className="text-slate-900 text-base font-black">₹{item.amount.toLocaleString('en-IN')}</Text>
              </View>
              <View className="flex-row mt-3">
                {destination ? <Button title="Retry saved submission" size="sm" disabled={!canWriteFinancial || !canUseSpace(destination)}
                  onPress={() => void save(item, destination).catch(() => {})} /> : <>
                  <Button title="Review and choose space" size="sm" disabled={writing}
                    onPress={() => setPickerFor(item)} className="flex-1 mr-2" />
                  <Button title="Ignore" size="sm" variant="ghost" disabled={writing} onPress={() => ignore(item)} />
                </>}
              </View>
            </Card>
          </TouchableOpacity>;
        })}
      {items.length > 0 && <Text className="text-slate-400 text-[10px] text-center mt-2 mb-8">
        Long-press an item to see the original notification text.
      </Text>}
    </ScrollView>

    <Modal visible={disclosure} onClose={() => setDisclosure(false)} title="Notification access">
      <Text className="text-slate-700 text-sm mb-4">
        MoneyMate reads payment alert previews from supported wallet, bank, SMS and Gmail apps,
        even when the app is closed. Previews stay on this device. Only expenses you confirm are synced.
        Members of a shared space can see the expenses saved there.
      </Text>
      <Text className="text-slate-700 text-sm mb-4">
        You can stop capture for this account here or turn off MoneyMate in Android Notification access.
      </Text>
      {notice !== '' && <Text accessibilityRole="alert" className="text-slate-700 text-sm mb-2">{notice}</Text>}
      {androidAccess ? <Button title="Allow for this account" loading={changingConsent}
        onPress={() => void changeConsent(true)} /> :
        <Button title="Open Android settings" disabled={changingConsent} onPress={() => void openAndroidSettings()} />}
      <Button title="Stop capture for this account" variant="outline" disabled={changingConsent}
        className="mt-2" onPress={() => void changeConsent(false)} />
    </Modal>

    <Modal visible={original !== null} onClose={() => setOriginal(null)} title="Original notification">
      <Text className="text-slate-700">{original?.rawText || original?.rawTitle || '(no text)'}</Text>
    </Modal>
    <Modal visible={pickerFor !== null} onClose={() => setPickerFor(null)} title="Add to which space?">
      {pickerFor && <Text className="text-slate-500 text-xs mb-3">₹{pickerFor.amount.toLocaleString('en-IN')} · {pickerFor.payee}</Text>}
      {canWriteFinancial && spaces.length ? spaces.map((space) =>
        <TouchableOpacity key={space.id} onPress={() => {
          if (!pickerFor || !isCurrentAccount()) return;
          setReview({ item: pickerFor, spaceId: space.id });
          setPickerFor(null);
        }} className="flex-row justify-between bg-slate-50 rounded-2xl px-4 py-3.5 mb-2">
          <Text className="text-slate-800 text-sm font-bold">{space.type === 'personal' ? '👤' : '👥'} {space.name}</Text>
          <Text className="text-primary-500 text-xs font-bold">Select →</Text>
        </TouchableOpacity>) : <>
        <Text className="text-slate-600 mb-2">Could not verify an active space. Refresh and try again.</Text>
        <Button title="Refresh spaces" size="sm" onPress={() => void refreshSpaces({ force: true })} />
      </>}
    </Modal>
    {review && reviewSpace && !reviewSpace.is_archived && <ExpenseForm
      key={JSON.stringify([review.item.id, reviewSpace.id])}
      detected={{ title: review.item.payee, amount: review.item.amount, date: new Date(review.item.whenMs), spaceName: reviewSpace.name }}
      personalOwner={reviewSpace.type === 'personal' ? accountId : undefined} categories={reviewCategories} people={people}
      disabled={!canWriteFinancial} writing={writing} onClose={() => { if (!writing) setReview(null); }}
      onSave={(fields) => save(review.item, reviewSpace.id, fields)} />}
  </SafeAreaView>;
}
