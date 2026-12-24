import React, { useEffect } from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Animated, { useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Text } from './Text';
import { useCountUp } from './MoneyText';
import { useTheme } from '../../theme/ThemeProvider';
import { motion } from '../../theme/tokens';

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const SIZE = 76;
const C = SIZE / 2;
const R = 31;
const STROKE = 10;

/**
 * A thin bar that grows to `value` (0–1). Put the figure next to it: the bar itself is decorative.
 * With `overflow`, a value past 1 rescales the bar so the limit sits at a notch: the part up to the
 * limit dims and the overspend after it stays solid, like the ring's second lap.
 */
export function ProgressBar({ value, color = 'primary', fill, onHero = false, overflow = false }: {
  value: number; color?: 'primary' | 'aqua' | 'gold' | 'owe'; /** A raw colour, e.g. a category tint; overrides `color`. */ fill?: string; onHero?: boolean;
  overflow?: boolean;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const filled = useSharedValue(reduced ? clamp(value) : 0);
  useEffect(() => {
    filled.value = reduced ? clamp(value) : withTiming(clamp(value), { duration: motion.progress });
  }, [value, reduced, filled]);
  const bar = useAnimatedStyle(() => ({ width: `${filled.value * 100}%` }));
  const limit = overflow && value > 1 ? 1 / value : null;
  return <View accessible={false} className={`h-2 rounded-full overflow-hidden ${onHero ? 'bg-hero-track' : 'bg-raised'}`}>
    <Animated.View style={[{ height: 8, borderRadius: 4, backgroundColor: fill ?? colors[color] }, bar]} />
    {limit !== null && <>
      <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${limit * 100}%`, backgroundColor: colors.surface, opacity: 0.5 }} />
      <View style={{ position: 'absolute', left: `${limit * 100}%`, top: 0, bottom: 0, width: 3, marginLeft: -1.5, backgroundColor: colors.surface }} />
    </>}
  </View>;
}

/**
 * A ring with its percentage in the middle. Past 100% the first lap dims to a tint
 * and the overspend draws as a second, solid lap from the top, with a notch where
 * it starts, so 135% looks different from 100%. Two laps at most; the label keeps
 * the real figure. The lap grows in unless Reduce Motion is on.
 */
export function ProgressRing({ value, label, color = 'primary' }: { value: number; label: string; color?: 'primary' | 'owe' }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const length = 2 * Math.PI * R;
  const first = clamp(value);
  const over = clamp(value - 1);
  const grow = useSharedValue(reduced ? 1 : 0);
  // The figure counts up with the lap (the accessibility label always has the final one).
  const percent = useCountUp(value * 100);
  useEffect(() => {
    grow.value = reduced ? 1 : withTiming(1, { duration: motion.progress });
  }, [value, reduced, grow]);
  // A dash one lap long, pushed back by what isn't filled yet.
  const firstLap = useAnimatedProps(() => ({ strokeDashoffset: length * (1 - first * grow.value) }));
  const secondLap = useAnimatedProps(() => ({ strokeDashoffset: length * (1 - over * grow.value) }));
  return <View accessible accessibilityLabel={label} style={{ width: SIZE, height: SIZE }} className="items-center justify-center">
    <Svg width={SIZE} height={SIZE} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={C} cy={C} r={R} stroke={colors.raised} strokeWidth={STROKE} fill="none" />
      {/* Past 100% the first lap is the budget itself, in a dimmed primary (a dimmed orange turns brown on charcoal). */}
      {value > 0 && <AnimatedCircle cx={C} cy={C} r={R} stroke={over > 0 ? colors.primary : colors[color]} strokeOpacity={over > 0 ? 0.35 : 1}
        strokeWidth={STROKE} fill="none" strokeLinecap={over > 0 ? 'butt' : 'round'} strokeDasharray={`${length} ${length}`}
        animatedProps={firstLap} />}
      {over > 0 && <>
        {/* The top of the ring (the SVG is turned a quarter): where the second lap starts. */}
        <Circle cx={C + R} cy={C} r={STROKE / 2 + 1.5} fill={colors.surface} />
        <AnimatedCircle cx={C} cy={C} r={R} stroke={colors[color]} strokeWidth={STROKE} fill="none" strokeLinecap="round"
          strokeDasharray={`${length} ${length}`} animatedProps={secondLap} />
      </>}
    </Svg>
    <Text variant="label" weight="extrabold" numeric tone={over > 0 ? 'owe' : 'ink'}>{Math.round(percent)}%</Text>
  </View>;
}
