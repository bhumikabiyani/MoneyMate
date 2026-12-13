import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppNavigator } from './src/navigation/AppNavigator';
import { runLegacyGmailCleanup } from './src/services/legacyGmailCleanupRunner';
import { clearLegacyDeviceIdentity } from './src/services/legacyIdentityCleanup';
import { purgeWidgetCache, triggerGroupBalanceWidgetUpdate } from './src/widgets/GroupBalanceWidget';
import { authTheme } from './src/theme/authTheme';

// Keep the native splash up until the stored session has been read (AppNavigator
// hides it), so a signed-in user never sees the sign-in screen flash.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function App() {
  useEffect(() => {
    // Removes the unused OAuth token left by the removed Gmail integration (no-op otherwise)
    runLegacyGmailCleanup();
    // Fresh start: the v1 device-id profile is no longer identity
    clearLegacyDeviceIdentity();
    // The balance widget is paused: drop its cached selections and blank any placed widget
    purgeWidgetCache().then(triggerGroupBalanceWidgetUpdate);
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style={authTheme.statusBar} />
      <AppNavigator />
    </SafeAreaProvider>
  );
}
