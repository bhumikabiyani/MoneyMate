import React, { useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, withTiming } from 'react-native-reanimated';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { haptics } from '../../services/haptics';
import { useTheme } from '../../theme/ThemeProvider';
import { motion } from '../../theme/tokens';

/** Two to four mutually exclusive options; a raised thumb slides to the chosen one. */
export function Segmented<T extends string>({ options, value, onChange, className = '' }: {
  options: { value: T; label: string }[]; value: T; onChange(value: T): void; className?: string;
}) {
  const { colors, scheme } = useTheme();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((option) => option.value === value));
  const segment = width > 0 ? (width - 8) / options.length : 0;
  const thumb = useAnimatedStyle(() => ({
    width: segment,
    transform: [{ translateX: reduced ? index * segment : withTiming(index * segment, { duration: motion.select + 60 }) }],
  }), [index, segment, reduced]);

  return <View accessibilityRole="tablist" onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
    className={`flex-row p-1 rounded-control bg-raised ${className}`}>
    {segment > 0 && <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 4, bottom: 4, left: 4, borderRadius: 11, backgroundColor: scheme === 'dark' ? colors.line : colors.surface, elevation: 1 }, thumb]} />}
    {options.map((option) => <PressableScale key={option.value} accessibilityRole="tab" accessibilityState={{ selected: option.value === value }}
      onPress={() => { if (option.value !== value) haptics.select(); onChange(option.value); }} className="flex-1 min-h-[40px] items-center justify-center rounded-[11px]">
      <Text variant="label" tone={option.value === value ? 'ink' : 'muted'} weight={option.value === value ? 'extrabold' : 'bold'}>{option.label}</Text>
    </PressableScale>)}
  </View>;
}
