import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, RefreshControl, ScrollView, View } from 'react-native';
import { BellOff, BellRing, EyeOff, Inbox as InboxIcon, ReceiptText } from 'lucide-react-native';
import { useFocusEffect } from '@react-navigation/native';
import { InboxService, type PendingInboxItem } from '../services/inbox';
import { captureNotice } from '../services/captureNotice';
import { inboxConsent } from '../services/inboxConsent';
import { FinancialMutationError } from '../services/financialMutations';
import type { ExpenseFields } from '../services/financialInputs';
import type { InboxLink } from '../navigation/pushIntent';
import type { InboxSubmissions } from '../services/inboxSubmissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { Tile } from '../components/ui/ListRow';
import { SwipeRow } from '../components/ui/SwipeRow';
import { Skeleton } from '../components/ui/Skeleton';
import Animated from 'react-native-reanimated';
import { staggerEntering } from '../components/ui/stagger';
import { formatInr } from '../components/ui/MoneyText';
import { PressableScale } from '../components/ui/PressableScale';
import { Text } from '../components/ui/Text';
import { useTheme } from '../theme/ThemeProvider';
import { ExpenseForm } from './spaces/FinancialForms';
import { SpacePicker } from './spaces/SpacePicker';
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

export function InboxScreen({ submissions, onCount, open, onOpened }: {
  submissions: InboxSubmissions; onCount(count: number): void;
  /** A tap on the home-screen widget: a payment to add, or the capture settings. */
  open?: InboxLink & { id: number }; onOpened(): void;
}) {
  const { accountId, index, canWriteFinancial, writeFinancial, writing, isCurrentAccount, refresh: refreshSpaces } = useSpaces();
  const { colors } = useTheme();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [androidAccess, setAndroidAccess] = useState(false);
  const [captureStatus, setCaptureStatus] = useState<Awaited<ReturnType<typeof inboxConsent.status>>>(null);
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
      const [enabled, status, legacy] = await Promise.all([
        inboxConsent.hasAndroidAccess(), inboxConsent.status(), InboxService.getLegacyInboxSummary(accountId), InboxService.syncNow(accountId),
      ]);
      const pending = await InboxService.getPending(accountId);
      if (current()) {
        setAndroidAccess(enabled);
        setCaptureStatus(status);
        setItems(pending);
        onCount(pending.length);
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
  }, [accountId, isCurrentAccount, onCount]);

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
        if (changed) {
          setDisclosure(false);
          void refresh();
        }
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

  const spaces = index?.data.spaces.filter((space) => !space.is_archived) ?? [];
  // With a single space there is nothing to choose.
  const startReview = (item: PendingInboxItem) => {
    if (!isCurrentAccount()) return;
    if (canWriteFinancial && spaces.length === 1) setReview({ item, spaceId: spaces[0].id });
    else setPickerFor(item);
  };

  // Adding from the widget waits for the spaces; the payment itself is read again here,
  // because it may have been added or ignored since the widget was drawn.
  const ready = !!index && canWriteFinancial && !writing;
  useEffect(() => {
    if (!open || !isCurrentAccount() || busy.current) return;
    if (!open.item) {
      if (open.capture) setDisclosure(true);
      onOpened();
      return;
    }
    if (!ready) return;
    let live = true;
    void InboxService.syncNow(accountId).then(() => InboxService.getPending(accountId)).then((pending) => {
      if (!live || !isCurrentAccount() || busy.current) return;
      const item = pending.find((row) => row.id === open.item);
      setDisclosure(false);
      setOriginal(null);
      setReview(null);
      setPickerFor(null);
      setNotice(item ? '' : 'This payment was already handled.');
      // An unconfirmed save has its own Retry button in the list.
      if (item && !item.submission && !item.maybeAdded) startReview(item);
      onOpened();
    }).catch(() => { if (live) onOpened(); });
    return () => { live = false; };
    // Only a new tap, or becoming ready for it, opens the payment.
  }, [open?.id, ready]);

  if (!isCurrentAccount()) return null;
  const canUseSpace = (id: string) => index?.spaces.get(id)?.is_archived === false;
  const reviewSpace = review && index?.spaces.get(review.spaceId);
  const reviewCategories = index?.data.categories.filter((category) =>
    category.space_id === null || category.space_id === reviewSpace?.id) ?? [];
  const people = (reviewSpace && index?.members.get(reviewSpace.id) || []).flatMap((member) => {
    const profile = index?.profiles.get(member.user_id);
    return member.status === 'active' && profile?.deleted_at === null
      ? [{ id: member.user_id, name: member.user_id === accountId ? 'You' : profile.display_name ?? 'Member' }] : [];
  }).sort((a, b) => Number(b.id === accountId) - Number(a.id === accountId));
  const capture = loading ? null : captureNotice({ supported: canCapture, androidAccess, status: captureStatus, accountId });
  const dismissible = items.filter((item) => !item.submission);

  return <View className="flex-1 bg-canvas">
    <View className="px-5 pt-3 pb-3 flex-row items-center justify-between">
      <View>
        {items.length > 0 && <Text variant="overline" tone="muted">{items.length} to review</Text>}
        <Text variant="title" accessibilityRole="header">Inbox</Text>
      </View>
      {canCapture && androidAccess && <PressableScale accessibilityRole="button" accessibilityLabel="Capture settings" onPress={() => setDisclosure(true)}
        className="h-11 px-4 rounded-full bg-surface border border-line flex-row items-center">
        <Icon icon={BellRing} size={18} /><Text variant="label" weight="bold" className="ml-2">Capture</Text>
      </PressableScale>}
    </View>

    <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} colors={[colors.primary]} tintColor={colors.primary} onRefresh={() => {
        void refresh(true);
        void refreshSpaces({ force: true });
      }} />}>
      {capture && <View accessibilityRole="alert" className={`rounded-card p-4 mb-4 border ${capture.off ? 'bg-owe-soft border-owe' : 'bg-gold-soft border-gold'}`}>
        <View className="flex-row items-center">
          <Icon icon={BellOff} size={18} color={capture.off ? 'owe' : 'gold'} />
          <Text variant="bodyStrong" tone={capture.off ? 'owe' : 'gold'} className="ml-2 flex-1">{capture.title}</Text>
        </View>
        <Text variant="label" className="mt-1.5">{capture.message}</Text>
        {capture.off && <Button title="Turn on capture" size="sm" className="self-start mt-3" onPress={() => setDisclosure(true)} />}
      </View>}
      {legacyCount > 0 && <View className="rounded-card bg-surface border border-line p-4 mb-4">
        <Text variant="bodyStrong" className="mb-3">{legacyCount} earlier {legacyCount === 1 ? 'capture' : 'captures'} on this phone</Text>
        <Button title="Review & import" size="sm" variant="outline" className="self-start" onPress={importLegacy} />
      </View>}
      {notice !== '' && <Text variant="label" accessibilityRole="alert" className="bg-raised rounded-control p-3 mb-3">{notice}</Text>}
      {syncFailed && <View className="rounded-card bg-gold-soft p-4 mb-4">
        <Text variant="label" tone="gold" className="mb-3">Could not read the Inbox. Captures stay on this device.</Text>
        <Button title="Retry Inbox" size="sm" variant="outline" className="self-start" onPress={() => void refresh(true)} />
      </View>}
      {loading ? <View className="-mx-5"><Skeleton kind="list" /></View> : !items.length && !syncFailed
        ? <EmptyState icon={<Icon icon={InboxIcon} size={28} color="primary" />} title={capture ? 'Nothing to review' : 'All caught up'}
          hint={capture ? undefined : 'Payments we spot will wait here for you to add or ignore.'} />
        : items.map((item, position) => {
          const destination = item.submission?.spaceId;
          const amount = formatInr(item.amount);
          return <Animated.View key={item.id} entering={staggerEntering(position)} style={{ marginBottom: 12 }}><SwipeRow background={colors.surface} radius={20} disabled={writing}
            actions={destination ? [] : [{ label: 'Ignore', icon: EyeOff, tone: 'owe', onPress: () => ignore(item) }]}>
          <View className="rounded-card bg-surface border border-line p-4">
            <PressableScale accessibilityRole="button" accessibilityLabel={`${item.payee}, ${amount}, ${item.source}, ${relativeTime(item.whenMs)}. Show the original message`}
              scaleTo={0.985} onPress={() => { if (isCurrentAccount()) setOriginal(item); }} className="flex-row items-center">
              <Tile><Icon icon={ReceiptText} size={20} /></Tile>
              <View className="flex-1 mx-3">
                <Text variant="bodyStrong" numberOfLines={1}>{item.payee}</Text>
                <Text variant="caption" tone="muted" numberOfLines={1} className="mt-0.5">{item.source} · {relativeTime(item.whenMs)}</Text>
              </View>
              <Text variant="heading" weight="extrabold" numeric>{amount}</Text>
            </PressableScale>
            {destination && <Text variant="caption" tone="gold" className="bg-gold-soft rounded-control p-2.5 mt-3">
              {canUseSpace(destination) ? `Not confirmed yet · saving to ${index?.spaces.get(destination)?.name}`
                : 'The original space is currently unavailable or archived.'}</Text>}
            {item.maybeAdded && <Text variant="caption" tone="gold" className="bg-gold-soft rounded-control p-2.5 mt-3">
              An earlier version may have saved this payment. Check your activity before adding it.</Text>}
            <View className="flex-row gap-2 mt-3">
              {destination ? <Button title="Retry saved submission" className="flex-1" disabled={!canWriteFinancial || !canUseSpace(destination)}
                onPress={() => void save(item, destination).catch(() => {})} /> : <>
                <Button title="Ignore" accessibilityLabel={`Ignore ${item.payee}`} variant="outline" className="flex-1" disabled={writing} onPress={() => ignore(item)} />
                <Button title={`Add ${amount}`} accessibilityLabel={`Add ${item.payee}, ${amount}`} className="flex-[2]" disabled={writing} onPress={() => startReview(item)} />
              </>}
            </View>
          </View>
          </SwipeRow></Animated.View>;
        })}
      {dismissible.length > 1 && <Button title="Ignore all" variant="ghost" size="sm" className="self-center" disabled={writing} onPress={() => Alert.alert(
        'Ignore unsubmitted payments?', `${dismissible.length} payments will be dismissed.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Ignore', style: 'destructive', onPress: () => ignore() },
        ])} />}
    </ScrollView>

    <Modal visible={disclosure} onClose={() => setDisclosure(false)} title="Capture payments">
      <Text tone="muted" className="mb-4">
        MoneyMate reads payment alert previews from supported wallet, bank, SMS and Gmail apps,
        even when the app is closed. Previews stay on this device. Only expenses you confirm are synced.
        Members of a shared space can see the expenses saved there.
      </Text>
      <Text tone="muted" className="mb-4">
        You can stop capture for this account here or turn off MoneyMate in Android Notification access.
      </Text>
      {notice !== '' && <Text accessibilityRole="alert" variant="label" className="mb-2">{notice}</Text>}
      {androidAccess ? <Button title="Allow for this account" loading={changingConsent}
        onPress={() => void changeConsent(true)} /> :
        <Button title="Open Android settings" disabled={changingConsent} onPress={() => void openAndroidSettings()} />}
      <Button title="Stop capture for this account" variant="outline" disabled={changingConsent}
        className="mt-2" onPress={() => void changeConsent(false)} />
    </Modal>

    <Modal visible={original !== null} onClose={() => setOriginal(null)} title="Original notification">
      <Text className="mb-3">{original?.rawText || original?.rawTitle || '(no text)'}</Text>
    </Modal>
    {pickerFor && (canWriteFinancial && spaces.length
      ? <SpacePicker title={`Add ${formatInr(pickerFor.amount)} to`} spaces={spaces} onClose={() => setPickerFor(null)} onPick={(space) => {
        if (!isCurrentAccount()) return;
        setReview({ item: pickerFor, spaceId: space.id });
        setPickerFor(null);
      }} />
      : <Modal visible title="Add to which space?" onClose={() => setPickerFor(null)}
        footer={<Button title="Refresh spaces" onPress={() => void refreshSpaces({ force: true })} />}>
        <Text tone="muted" className="mb-3">Could not verify an active space. Refresh and try again.</Text>
      </Modal>)}
    {review && reviewSpace && !reviewSpace.is_archived && <ExpenseForm
      key={JSON.stringify([review.item.id, reviewSpace.id])}
      detected={{ title: review.item.payee, amount: review.item.amount, date: new Date(review.item.whenMs), spaceName: reviewSpace.name }}
      personalOwner={reviewSpace.type === 'personal' ? accountId : undefined} categories={reviewCategories} people={people}
      newCategory={{ spaceName: reviewSpace.name, create: (name, icon) => writeFinancial('category', reviewSpace.id,
        (transport) => transport.createCategory({ accountId, spaceId: reviewSpace.id }, name, icon), { fromInbox: true }) }}
      disabled={!canWriteFinancial} writing={writing} onClose={() => { if (!writing) setReview(null); }}
      onSave={(fields) => save(review.item, reviewSpace.id, fields)} />}
  </View>;
}
