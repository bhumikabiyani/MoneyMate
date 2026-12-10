import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppNavigator } from './src/navigation/AppNavigator';
import { runLegacyGmailCleanup } from './src/services/legacyGmailCleanupRunner';

export default function App() {
  // Removes the unused OAuth token left by the removed Gmail integration (no-op otherwise)
  useEffect(() => {
    runLegacyGmailCleanup();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AppNavigator />
    </SafeAreaProvider>
  );
}

