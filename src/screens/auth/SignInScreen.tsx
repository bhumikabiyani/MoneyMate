import React from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { useAuth } from '../../hooks/useAuth';
import { authTheme } from '../../theme/authTheme';
import { AuthCard, AuthLayout, Banner, styles } from './AuthLayout';
import { createSignInController, signInErrorMessage, signedOutNotice, type SignInController } from './signInController';
import { useFormController } from './useFormState';
import { accountDeletion } from '../../services/accountDeletionInstance';
import { deletionNoticeMessage } from '../accountDeletionController';

/**
 * The only sign-in screen: Sign in with Google (API contract §1), through
 * Android Credential Manager. The button follows Google's branding guidelines
 * (components/GoogleSignInButton.tsx).
 */
export const SignInScreen: React.FC = () => {
  const { state: auth, configured, signInWithGoogle } = useAuth();
  const [controller, state] = useFormController<SignInController>((onChange) =>
    createSignInController({ signIn: signInWithGoogle, onChange })
  );

  // A deletion that just ended the session explains itself once (#15).
  const [deletionNotice] = React.useState(() => {
    const value = accountDeletion?.takeNotice() ?? null;
    return value ? deletionNoticeMessage(value) : null;
  });
  const notice = deletionNotice ?? (auth.status === 'signedOut' ? signedOutNotice(auth.reason) : null);

  return (
    <AuthLayout>
      <View style={{ alignItems: 'center', marginBottom: 40 }}>
        <Text style={styles.brand}>MoneyMate</Text>
        <Text style={styles.tagline}>Track your spending and split expenses with the people you share life with.</Text>
      </View>

      <AuthCard>
        <Text style={styles.title}>Sign in to continue</Text>
        <Text style={[styles.body, { marginBottom: 20 }]}>
          Use your Google account. MoneyMate receives only your name, email address and profile picture.
        </Text>

        {!configured && <Banner tone="error" message={signInErrorMessage('notConfigured') ?? ''} />}
        {notice && !state.error && <Banner tone="info" message={notice} />}
        {state.error && <Banner tone={state.offline ? 'offline' : 'error'} message={state.error} />}

        <View style={{ alignItems: 'center' }}>
          <GoogleSignInButton
            onPress={() => {
              void controller.press();
            }}
            disabled={!configured || state.busy}
          />
          <View style={{ height: 28, marginTop: 12, justifyContent: 'center' }}>
            {state.busy && <ActivityIndicator color={authTheme.colors.accent} />}
          </View>
        </View>
      </AuthCard>

      <Text style={styles.footnote}>Your data is private to you and the people you choose to share with.</Text>
    </AuthLayout>
  );
};
