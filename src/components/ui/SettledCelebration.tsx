import React, { useEffect } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { Check } from 'lucide-react-native';
import Animated, {
  Easing, FadeIn, FadeOut, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSpring, withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Text } from './Text';
import { brand, motion, palettes } from '../../theme/tokens';
import { haptics } from '../../services/haptics';

const SHOWN_FOR = 2600;
const SPARKS = 10;
const sparkColors = [brand.aqua, brand.gold, brand.ivory];

/** One dot flying out from the coin. */
function Spark({ index, burst }: { index: number; burst: SharedValue<number> }) {
  const angle = (index / SPARKS) * Math.PI * 2 + (index % 2 ? 0.2 : 0);
  const reach = index % 3 === 0 ? 86 : 64;
  const size = index % 3 === 0 ? 10 : 7;
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(burst.value, [0, 0.15, 0.75, 1], [0, 1, 1, 0]),
    transform: [
      { translateX: Math.cos(angle) * reach * burst.value },
      { translateY: Math.sin(angle) * reach * burst.value },
      { scale: interpolate(burst.value, [0, 0.4, 1], [0.4, 1, 0.6]) },
    ],
  }));
  return <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2,
    backgroundColor: sparkColors[index % sparkColors.length] }, style]} />;
}

/**
 * "All square": shown over the space after a settlement clears a debt. A gold coin
 * springs in, turns into a tick, and sparks fly out; it leaves by itself. With
 * Reduce Motion on it simply fades in and out. Announced to screen readers.
 */
export function SettledCelebration({ title, subtitle, onDone }: { title: string; subtitle: string; onDone(): void }) {
  const reduced = useReducedMotion();
  const coin = useSharedValue(reduced ? 1 : 0);
  const tick = useSharedValue(reduced ? 1 : 0);
  const burst = useSharedValue(0);
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(`${title}. ${subtitle}`);
    haptics.success();
    if (!reduced) {
      coin.value = withSpring(1, { damping: 11, stiffness: 180 });
      tick.value = withDelay(320, withTiming(1, { duration: motion.fade }));
      burst.value = withDelay(260, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) }));
    }
    const timer = setTimeout(onDone, SHOWN_FOR);
    return () => clearTimeout(timer);
    // Runs once per celebration: the parent gives each a new key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const coinStyle = useAnimatedStyle(() => ({ transform: [{ scale: coin.value }, { rotate: `${(1 - coin.value) * -90}deg` }] }));
  const symbol = useAnimatedStyle(() => ({ opacity: 1 - tick.value }));
  const check = useAnimatedStyle(() => ({ opacity: tick.value, transform: [{ scale: interpolate(tick.value, [0, 1], [0.6, 1]) }] }));

  return <Animated.View pointerEvents="none" entering={FadeIn.duration(motion.fade)} exiting={FadeOut.duration(motion.fade + 80)}
    style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
    <View className="items-center rounded-sheet bg-hero border border-line px-8 py-7" style={{ elevation: 12, minWidth: 260 }}>
      <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
        {!reduced && Array.from({ length: SPARKS }, (_, index) => <Spark key={index} index={index} burst={burst} />)}
        <Animated.View style={[{ width: 72, height: 72, borderRadius: 36, backgroundColor: brand.gold,
          alignItems: 'center', justifyContent: 'center' }, coinStyle]}>
          <Animated.View style={[{ position: 'absolute' }, symbol]}>
            <Text style={{ fontSize: 34, lineHeight: 42, color: palettes.light.ink }} weight="extrabold">₹</Text>
          </Animated.View>
          <Animated.View style={check}><Check size={38} color={palettes.light.ink} strokeWidth={3} /></Animated.View>
        </Animated.View>
      </View>
      <Text variant="heading" weight="extrabold" tone="hero" className="mt-4 text-center">{title}</Text>
      <Text variant="label" tone="heroMuted" className="mt-1 text-center">{subtitle}</Text>
    </View>
  </Animated.View>;
}
