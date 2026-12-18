import React, { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { DarkTheme, DefaultTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AuthProvider, useAuth } from '../hooks/useAuth';
import { navigationKeyFor, routeForAuth } from './authRoutes';
import type { AccountStackParamList, AuthStackParamList } from './types';
import { SignInScreen } from '../screens/auth/SignInScreen';
import { InviteIntentProvider } from './InviteIntentProvider';
import { OnboardingScreen } from '../screens/onboarding/OnboardingScreen';
import { AppLinkListener } from './AppLinks';
import { useTheme } from '../theme/ThemeProvider';

/*
 * Navigation is gated on the Supabase Auth session (issue #8):
 * - restoring: nothing is rendered and the native splash stays up, so a
 *   signed-in user never sees the sign-in screen flash;
 * - signed out: only the sign-in screens exist;
 * - signed in: only authenticated screens exist, keyed by user id so an account
 *   change remounts everything.
 *
 * The signed-in route checks the profile before mounting the application.
 */

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const AccountStack = createNativeStackNavigator<AccountStackParamList>();

const Root = () => {
  const { state } = useAuth();
  const { scheme, colors } = useTheme();
  // Screens paint themselves; this keeps the gaps between them in the same colours.
  const navigationTheme = useMemo<Theme>(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: colors.canvas, card: colors.surface, text: colors.ink, primary: colors.primary, border: colors.line } };
  }, [scheme, colors]);
  const route = routeForAuth(state);
  // The Expense Inbox and native notification capture are bound to the account
  // by the auth service (bindAccount), not here: a render can never re-enable
  // capture for an account that is signing out.

  useEffect(() => {
    if (route !== 'restoring') SplashScreen.hideAsync().catch(() => undefined);
  }, [route]);

  if (route === 'restoring') return <View style={{ flex: 1, backgroundColor: colors.canvas }} />;

  return (
    <NavigationContainer key={navigationKeyFor(state)} theme={navigationTheme}>
      {route === 'signedIn' ? (
        <AccountStack.Navigator screenOptions={{ headerShown: false }}>
          <AccountStack.Screen name="AccountHome" component={OnboardingScreen} />
        </AccountStack.Navigator>
      ) : (
        <AuthStack.Navigator screenOptions={{ headerShown: false }}>
          <AuthStack.Screen name="SignIn" component={SignInScreen} />
        </AuthStack.Navigator>
      )}
    </NavigationContainer>
  );
};

export function AppNavigator() {
  return <AuthProvider>
    <InviteIntentProvider enabled>
      <AppLinkListener />
      <Root />
    </InviteIntentProvider>
  </AuthProvider>;
}
