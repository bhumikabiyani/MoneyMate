import React, { useState } from 'react';
import { View, Text, Alert, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { useAuth } from '../hooks/useAuth';
import { authTheme } from '../theme/authTheme';
import { AuthCard, AuthLayout, Banner, styles as shared } from './auth/AuthLayout';
import { OnboardingAction } from '../components/onboarding/OnboardingControls';
import { EnablePushButton } from '../navigation/AppLinks';
import { signInErrorMessage } from './auth/signInController';
import { useFormController } from './auth/useFormState';
import { accountDeletion } from '../services/accountDeletionInstance';
import {
  createDeleteAccountController, DELETE_ACCOUNT_POINTS, type DeleteAccountController,
} from './accountDeletionController';

const { colors, radius, type } = authTheme;

export function AccountScreen({ onClose }: { onClose(): void }) {
  const { state, signOut } = useAuth();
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
  const initial = (state.email ?? '?').charAt(0).toUpperCase();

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

  return (
    <AuthLayout centered={false}>
      <Text style={[shared.brand, styles.header]}>MoneyMate</Text>

      {state.offline && (
        <Banner tone="offline" message="You're offline. You'll stay signed in, and we'll reconnect when you're back online." />
      )}
      {error && <Banner tone="error" message={error} />}

      <AuthCard>
        <View style={{ alignItems: 'center' }}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initial}</Text>
          </View>
          <Text style={shared.title}>You're signed in</Text>
          <Text style={shared.body} numberOfLines={1}>
            {state.email}
          </Text>
        </View>
      </AuthCard>

      <EnablePushButton accountId={state.userId} />
      <OnboardingAction label="Back to dashboard" secondary disabled={signingOut || deleting} onPress={onClose} />

      {deletionState.step === 'closed' ? (
        <Pressable
          onPress={() => deletion.open()}
          disabled={signingOut}
          accessibilityRole="button"
          style={styles.deleteLink}
        >
          <Text style={styles.deleteLinkText}>Delete account</Text>
        </Pressable>
      ) : (
        <AuthCard>
          <Text style={shared.title}>Delete your account?</Text>
          {DELETE_ACCOUNT_POINTS.map((point) => (
            <Text key={point} style={[shared.body, styles.point]}>{'\u2022 '}{point}</Text>
          ))}
          {deletionState.error && (
            <View style={{ marginTop: 12 }}>
              <Banner tone="error" message={deletionState.error} />
            </View>
          )}
          <Pressable
            onPress={() => { void deletion.confirm(); }}
            disabled={deleting}
            accessibilityRole="button"
            accessibilityState={{ disabled: deleting, busy: deleting }}
            // Static style: function styles on Pressable are dropped on device (M31-D2).
            style={[styles.deleteButton, deleting && styles.busy]}
          >
            {deleting
              ? <ActivityIndicator color={colors.background} />
              : <Text style={styles.deleteButtonText}>{deletionState.retryable ? 'Try again' : 'Delete my account'}</Text>}
          </Pressable>
          <OnboardingAction label="Cancel" secondary disabled={deleting} onPress={() => deletion.cancel()} />
        </AuthCard>
      )}

      <View style={{ flex: 1 }} />
      <Pressable
        onPress={confirmSignOut}
        disabled={signingOut || deleting}
        accessibilityRole="button"
        style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.8 }]}
      >
        {signingOut ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.signOutText}>Sign out</Text>}
      </Pressable>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  header: { fontSize: 22, textAlign: 'left', marginBottom: 24, marginTop: 8 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  avatarText: { ...type.title, color: colors.accent, fontSize: 26 },
  signOut: {
    height: 52,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  signOutText: { ...type.body, color: colors.accent, fontWeight: '700' },
  deleteLink: { alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 16, marginTop: 4 },
  deleteLinkText: { ...type.body, color: colors.danger, fontWeight: '600' },
  point: { marginTop: 8 },
  deleteButton: {
    height: 52,
    borderRadius: radius.button,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    marginBottom: 8,
  },
  busy: { opacity: 0.8 },
  deleteButtonText: { ...type.body, color: colors.background, fontWeight: '700' },
});
