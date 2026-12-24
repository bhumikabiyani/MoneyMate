import React, { useEffect } from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Text } from './Text';
import { useTheme } from '../../theme/ThemeProvider';
import { motion } from '../../theme/tokens';

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** A thin bar that grows to `value` (0–1). Put the figure next to it: the bar itself is decorative. */
export function ProgressBar({ value, color = 'primary', fill, onHero = false }: {
  value: number; color?: 'primary' | 'aqua' | 'gold' | 'owe'; /** A raw colour, e.g. a category tint; overrides `color`. */ fill?: string; onHero?: boolean;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const filled = useSharedValue(reduced ? clamp(value) : 0);
  useEffect(() => {
    filled.value = reduced ? clamp(value) : withTiming(clamp(value), { duration: motion.progress });
  }, [value, reduced, filled]);
  const bar = useAnimatedStyle(() => ({ width: `${filled.value * 100}%` }));
  return <View accessible={false} className={`h-2 rounded-full overflow-hidden ${onHero ? 'bg-hero-track' : 'bg-raised'}`}>
    <Animated.View style={[{ height: 8, borderRadius: 4, backgroundColor: fill ?? colors[color] }, bar]} />
  </View>;
}

/** A ring with its percentage in the middle; past 100% it stays full. */
export function ProgressRing({ value, label, color = 'primary' }: { value: number; label: string; color?: 'primary' | 'owe' }) {
  const { colors } = useTheme();
  const length = 2 * Math.PI * 31;
  return <View accessible accessibilityLabel={label} style={{ width: 76, height: 76 }} className="items-center justify-center">
    <Svg width={76} height={76} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={38} cy={38} r={31} stroke={colors.raised} strokeWidth={10} fill="none" />
      {value > 0 && <Circle cx={38} cy={38} r={31} stroke={colors[color]} strokeWidth={10} fill="none" strokeLinecap="round"
        strokeDasharray={`${length * clamp(value)} ${length}`} />}
    </Svg>
    <Text variant="label" weight="extrabold" numeric>{Math.round(value * 100)}%</Text>
  </View>;
}
