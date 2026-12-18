import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppNavigator } from './src/navigation/AppNavigator';
import { runLegacyGmailCleanup } from './src/services/legacyGmailCleanupRunner';
import { clearLegacyDeviceIdentity } from './src/services/legacyIdentityCleanup';
import { purgeWidgetCache } from './src/widgets/GroupBalanceWidget';
import { authTheme } from './src/theme/authTheme';
import { ThemeProvider } from './src/theme/ThemeProvider';
import { useAppFonts } from './src/theme/fonts';

// Keep the native splash up until the stored session has been read (AppNavigator
// hides it), so a signed-in user never sees the sign-in screen flash.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function App() {
  // The splash stays up (AppNavigator hides it) until the fonts are ready.
  const fontsReady = useAppFonts();
  useEffect(() => {
    // Removes the unused OAuth token left by the removed Gmail integration (no-op otherwise)
    runLegacyGmailCleanup();
    // Fresh start: the v1 device-id profile is no longer identity
    clearLegacyDeviceIdentity();
    void purgeWidgetCache();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style={authTheme.statusBar} />
      <ThemeProvider>
        {fontsReady && <AppNavigator />}
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
