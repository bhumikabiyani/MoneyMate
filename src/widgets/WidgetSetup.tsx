import React, { useEffect, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { modalHost } from '../components/modalHost';
import { useAppFonts } from '../theme/fonts';
import { ThemeProvider, useTheme } from '../theme/ThemeProvider';

/** Android opens widget setup on its own, outside App, so it brings its own theme, fonts and insets. */
export function WidgetSetup({ children }: { children: ReactNode }) {
  const fontsReady = useAppFonts();
  useEffect(() => modalHost.setupClosed, []);
  return <SafeAreaProvider>
    <ThemeProvider>{fontsReady && <Screen>{children}</Screen>}</ThemeProvider>
  </SafeAreaProvider>;
}

function Screen({ children }: { children: ReactNode }) {
  const { scheme } = useTheme();
  return <SafeAreaView style={{ flex: 1 }}>
    <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    {children}
  </SafeAreaView>;
}
