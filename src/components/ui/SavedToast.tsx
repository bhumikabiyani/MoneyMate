import React, { useEffect } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { Check } from 'lucide-react-native';
import Animated, {
  FadeIn, FadeInDown, FadeOut, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming,
} from 'react-native-reanimated';
import { Text } from './Text';
import { haptics } from '../../services/haptics';
import { useTheme } from '../../theme/ThemeProvider';
import { motion, palettes } from '../../theme/tokens';

const SHOWN_FOR = 2400;

/** "Saved": a coin turns over into a tick, then the message leaves by itself. Give it a new `key` for each save. */
export function SavedToast({ message, bottom, onDone }: { message: string; bottom: number; onDone(): void }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const turn = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(message);
    haptics.success();
    if (!reduced) turn.value = withDelay(220, withTiming(1, { duration: motion.progress }));
    const timer = setTimeout(onDone, SHOWN_FOR);
    return () => clearTimeout(timer);
    // Runs once for each save: the parent changes the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const coin = useAnimatedStyle(() => ({ opacity: turn.value < 0.5 ? 1 : 0, transform: [{ scaleX: interpolate(turn.value, [0, 0.5, 1], [1, 0, 0]) }] }));
  const tick = useAnimatedStyle(() => ({ opacity: turn.value < 0.5 ? 0 : 1, transform: [{ scaleX: interpolate(turn.value, [0, 0.5, 1], [0, 0, 1]) }] }));
  const face = { position: 'absolute' as const, width: 32, height: 32, borderRadius: 16, alignItems: 'center' as const, justifyContent: 'center' as const };

  return <Animated.View pointerEvents="none" entering={reduced ? FadeIn : FadeInDown.duration(motion.expand)} exiting={FadeOut.duration(motion.fade)}
    style={{ position: 'absolute', left: 20, right: 20, bottom, alignItems: 'center' }}>
    <View className="flex-row items-center rounded-full bg-hero border border-line pl-2 pr-5 py-2">
      <View style={{ width: 32, height: 32 }}>
        <Animated.View style={[face, { backgroundColor: colors.gold }, coin]}>
          <Text variant="bodyStrong" weight="extrabold" style={{ color: palettes.light.ink }}>₹</Text>
        </Animated.View>
        <Animated.View style={[face, { backgroundColor: colors.aqua }, tick]}>
          <Check size={18} color={palettes.light.ink} strokeWidth={3} />
        </Animated.View>
      </View>
      <Text variant="label" weight="bold" tone="hero" numberOfLines={1} className="ml-2.5 shrink">{message}</Text>
    </View>
  </Animated.View>;
}
