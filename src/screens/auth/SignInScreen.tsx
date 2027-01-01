import React from 'react';
import { ActivityIndicator, Image, View } from 'react-native';
import { Text } from '../../components/ui/Text';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { useAuth } from '../../hooks/useAuth';
import { useTheme } from '../../theme/ThemeProvider';
import { AuthLayout, Banner } from './AuthLayout';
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
  const { colors } = useTheme();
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
      <View className="items-center mb-9">
        <Image source={require('../../../assets/icon.png')} style={{ width: 96, height: 96, borderRadius: 26 }} accessibilityIgnoresInvertColors accessible={false} />
        <Text variant="amount" accessibilityRole="header" className="mt-5">MoneyMate</Text>
        <Text tone="muted" className="text-center mt-1">Track your spending and split expenses with the people you share life with.</Text>
      </View>

      <View className="rounded-card bg-surface border border-line p-6 mb-5">
        <Text variant="heading">Sign in to continue</Text>
        <Text tone="muted" className="mt-1 mb-5">
          Use your Google account. MoneyMate receives only your name, email address and profile picture.
        </Text>

        {!configured && <Banner tone="error" message={signInErrorMessage('notConfigured') ?? ''} />}
        {notice && !state.error && <Banner tone="info" message={notice} />}
        {state.error && <Banner tone={state.offline ? 'offline' : 'error'} message={state.error} />}

        <View className="items-center">
          <GoogleSignInButton
            onPress={() => {
              void controller.press();
            }}
            disabled={!configured || state.busy}
          />
          <View style={{ height: 28, marginTop: 12, justifyContent: 'center' }}>
            {state.busy && <ActivityIndicator color={colors.primary} />}
          </View>
        </View>
      </View>

      <Text variant="caption" tone="muted" className="text-center">Your data is private to you and the people you choose to share with.</Text>
    </AuthLayout>
  );
};
