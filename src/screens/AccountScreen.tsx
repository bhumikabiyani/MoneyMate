import React, { useState } from 'react';
import { View, Text, Alert, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { useAuth } from '../hooks/useAuth';
import { authTheme } from '../theme/authTheme';
import { AuthCard, AuthLayout, Banner, styles as shared } from './auth/AuthLayout';
import { OnboardingAction } from '../components/onboarding/OnboardingControls';
import { signInErrorMessage } from './auth/signInController';

const { colors, radius, type } = authTheme;

/**
 * Temporary signed-in home (issue #8) until onboarding (#9) and the schema v2
 * data layer (#12) land. Shows the account and offers sign-out; it loads no
 * financial data and mounts none of the v1 screens.
 */
export const AccountScreen: React.FC<{ onOpenSpaces?: () => void }> = ({ onOpenSpaces }) => {
  const { state, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (state.status !== 'signedIn') return null;
  const initial = (state.email ?? '?').charAt(0).toUpperCase();

  const doSignOut = async () => {
    if (signingOut) return;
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

      <AuthCard>
        <Text style={shared.title}>Your spaces are on the way</Text>
        <Text style={shared.body}>Personal and shared spaces, budgets and history will appear here in the next update.</Text>
      </AuthCard>

      {__DEV__ && onOpenSpaces && <OnboardingAction label="Preview spaces" onPress={onOpenSpaces} />}

      <View style={{ flex: 1 }} />
      <Pressable
        onPress={confirmSignOut}
        disabled={signingOut}
        accessibilityRole="button"
        style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.8 }]}
      >
        {signingOut ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.signOutText}>Sign out</Text>}
      </Pressable>
    </AuthLayout>
  );
};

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
});
