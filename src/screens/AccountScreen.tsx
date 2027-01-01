import React, { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { LogOut, Trash2, X } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppVersion } from '../components/AppUpdate';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { Icon } from '../components/ui/Icon';
import { ListRow, Tile } from '../components/ui/ListRow';
import { PressableScale } from '../components/ui/PressableScale';
import { Segmented } from '../components/ui/Segmented';
import { Text } from '../components/ui/Text';
import { useAuth } from '../hooks/useAuth';
import { EnablePushButton } from '../navigation/AppLinks';
import { accountDeletion } from '../services/accountDeletionInstance';
import { useTheme, type ThemePreference } from '../theme/ThemeProvider';
import { Banner } from './auth/AuthLayout';
import { signInErrorMessage } from './auth/signInController';
import { useFormController } from './auth/useFormState';
import {
  createDeleteAccountController, DELETE_ACCOUNT_POINTS, type DeleteAccountController,
} from './accountDeletionController';
import { NotificationSettings } from './NotificationSettings';
import { useSpaces } from './spaces/SpaceWorkspace';

const appearances: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Automatic' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' },
];

export function AccountScreen({ onClose }: { onClose(): void }) {
  const { state, signOut } = useAuth();
  const { index } = useSpaces();
  const { preference, setPreference } = useTheme();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletion, deletionState] = useFormController<DeleteAccountController>((onChange) =>
    createDeleteAccountController({
      deleteAccount: () => accountDeletion
        ? accountDeletion.deleteAccount()
        : Promise.resolve({ ok: false, reason: 'notSignedIn', retryable: false } as const),
      onChange,
    })
  );
  const deleting = deletionState.step === 'deleting';

  if (state.status !== 'signedIn') return null;
  const profile = index?.profiles.get(state.userId);
  const busy = signingOut || deleting;

  const doSignOut = async () => {
    if (signingOut || deleting) return;
    setSigningOut(true);
    setError(null);
    const result = await signOut();
    // On success this screen unmounts; it only stays to show a problem.
    if (!result.ok) {
      setError(signInErrorMessage(result.error));
      setSigningOut(false);
    }
  };

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You can sign back in with any Google account.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: doSignOut },
    ]);

  return <SafeAreaView style={{ flex: 1 }}>
    <View className="flex-row items-center justify-between px-5 pt-3 pb-3">
      <Text variant="title" accessibilityRole="header">Account</Text>
      <PressableScale accessibilityRole="button" accessibilityLabel="Close" disabled={busy} onPress={onClose} hitSlop={4}
        className="w-11 h-11 rounded-full bg-surface border border-line items-center justify-center"><Icon icon={X} size={20} strokeWidth={2} /></PressableScale>
    </View>
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
      {state.offline && <Banner tone="offline" message="You're offline. You'll stay signed in, and we'll reconnect when you're back online." />}
      {error && <Banner tone="error" message={error} />}

      <View className="rounded-card bg-surface border border-line p-5 mb-6 flex-row items-center">
        <Avatar name={profile?.display_name ?? state.email ?? undefined} emoji={profile?.avatar ?? undefined} />
        <View className="flex-1 ml-4">
          <Text variant="heading" numberOfLines={1}>{profile?.display_name ?? 'You’re signed in'}</Text>
          <Text variant="label" tone="muted" numberOfLines={1} className="mt-0.5">{state.email}</Text>
        </View>
      </View>

      <Text variant="overline" tone="muted" className="mb-2">Appearance</Text>
      <Segmented options={appearances} value={preference} onChange={setPreference} className="mb-6" />

      <NotificationSettings key={state.userId} accountId={state.userId} />
      <View className="mb-6"><EnablePushButton accountId={state.userId} /></View>

      <View className="rounded-card bg-surface border border-line overflow-hidden">
        <ListRow leading={<Tile><Icon icon={LogOut} size={20} /></Tile>} title={signingOut ? 'Signing out…' : 'Sign out'}
          onPress={busy ? undefined : confirmSignOut} />
        <ListRow divider leading={<Tile><Icon icon={Trash2} size={20} color="owe" /></Tile>} title="Delete account"
          subtitle="You’ll see what happens first" onPress={busy ? undefined : () => deletion.open()} />
      </View>
      <AppVersion />
    </ScrollView>

    <Modal visible={deletionState.step !== 'closed'} title="Delete your account?" onClose={() => { if (!deleting) deletion.cancel(); }}
      footer={<View className="gap-2">
        <Button title={deletionState.retryable ? 'Try again' : 'Delete my account'} variant="danger" size="lg" loading={deleting}
          onPress={() => { void deletion.confirm(); }} />
        <Button title="Cancel" variant="ghost" disabled={deleting} onPress={() => deletion.cancel()} />
      </View>}>
      {DELETE_ACCOUNT_POINTS.map((point) => <Text key={point} tone="muted" className="mb-2.5">{'\u2022 '}{point}</Text>)}
      {deletionState.error && <Banner tone="error" message={deletionState.error} />}
    </Modal>
  </SafeAreaView>;
}
