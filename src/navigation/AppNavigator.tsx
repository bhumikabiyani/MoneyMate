import React, { useEffect } from 'react';
import { View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { DarkTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AuthProvider, useAuth } from '../hooks/useAuth';
import { navigationKeyFor, routeForAuth } from './authRoutes';
import type { AccountStackParamList, AuthStackParamList } from './types';
import { SignInScreen } from '../screens/auth/SignInScreen';
import { OnboardingScreen } from '../screens/onboarding/OnboardingScreen';
import { authTheme } from '../theme/authTheme';

/*
 * Navigation is gated on the Supabase Auth session (issue #8):
 * - restoring: nothing is rendered and the native splash stays up, so a
 *   signed-in user never sees the sign-in screen flash;
 * - signed out: only the sign-in screens exist;
 * - signed in: only authenticated screens exist, keyed by user id so an account
 *   change remounts everything.
 *
 * The v1 (device-id) financial screens, their deep links and push-notification
 * taps are intentionally NOT imported or mounted: they read the v1 data layer.
 * They stay in src/screens for porting to schema v2 (#12). Push registration
 * stays off until the push_tokens table exists.
 */

// Temporary midnight-blue navigation theme (no white flashes between screens).
const navigationTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: authTheme.colors.background,
    card: authTheme.colors.surface,
    text: authTheme.colors.text,
    primary: authTheme.colors.accent,
    border: authTheme.colors.surfaceBorder,
  },
};

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const AccountStack = createNativeStackNavigator<AccountStackParamList>();

const Root = () => {
  const { state } = useAuth();
  const route = routeForAuth(state);
  // The Expense Inbox and native notification capture are bound to the account
  // by the auth service (bindAccount), not here: a render can never re-enable
  // capture for an account that is signing out.

  useEffect(() => {
    if (route !== 'restoring') SplashScreen.hideAsync().catch(() => undefined);
  }, [route]);

  if (route === 'restoring') return <View style={{ flex: 1, backgroundColor: authTheme.colors.background }} />;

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

export const AppNavigator = () => (
  <AuthProvider>
    <Root />
  </AuthProvider>
);
