import React, { createContext, useContext, useEffect, useState } from 'react';
import { ActivityIndicator, Image, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { motion, palettes } from '../theme/tokens';

/** Called by the first screen that has something real to show; lifts the launch screen. */
export const LaunchContext = createContext<() => void>(() => undefined);

/** Reports `ready` once the calling screen is worth looking at. */
export function useLaunchReady(ready: boolean) {
  const done = useContext(LaunchContext);
  useEffect(() => { if (ready) done(); }, [ready, done]);
}

/** Past this the app shows itself anyway, with its own loading and error states. */
const LONGEST = 8000;
const SPINNER_AFTER = 1200;

/**
 * Continues the native splash (same picture, size and colour as app.json), so
 * opening the app is one screen from tap to Home instead of a loader per request.
 */
export function LaunchScreen({ onTimeout }: { onTimeout(): void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const spinner = setTimeout(() => setSlow(true), SPINNER_AFTER);
    return () => clearTimeout(spinner);
  }, []);
  useEffect(() => {
    const limit = setTimeout(onTimeout, LONGEST);
    return () => clearTimeout(limit);
  }, [onTimeout]);
  return <Animated.View exiting={FadeOut.duration(motion.expand)} accessible accessibilityViewIsModal accessibilityLabel="Opening MoneyMate"
    style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: palettes.light.hero }}>
    <StatusBar style="light" />
    <Image source={require('../../assets/splash-icon.png')} resizeMode="contain" fadeDuration={0} style={{ width: 200, height: 200 }}
      onLoadEnd={() => { SplashScreen.hideAsync().catch(() => undefined); }} />
    {slow && <Animated.View entering={FadeIn} style={{ position: 'absolute', bottom: 96 }}>
      <View><ActivityIndicator color={palettes.light.aqua} /></View>
    </Animated.View>}
  </Animated.View>;
}
