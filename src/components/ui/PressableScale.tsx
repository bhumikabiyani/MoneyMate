import React from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { cssInterop } from 'nativewind';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { motion } from '../../theme/tokens';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = PressableProps & { className?: string; style?: StyleProp<ViewStyle>; scaleTo?: number };

/**
 * A Pressable that settles to 97% while held: the app's one press feedback.
 * With Reduce Motion on it dims slightly instead of moving.
 */
export function PressableScale({ style, disabled, onPressIn, onPressOut, scaleTo = motion.press.scale, ...props }: Props) {
  const reduced = useReducedMotion();
  const pressed = useSharedValue(0);
  const animated = useAnimatedStyle(() => reduced
    ? { opacity: 1 - pressed.value * 0.25 }
    : { transform: [{ scale: 1 - pressed.value * (1 - scaleTo) }] });

  return <AnimatedPressable {...props} disabled={disabled} style={[style, animated]}
    onPressIn={(event) => {
      pressed.value = withTiming(1, { duration: motion.press.duration });
      onPressIn?.(event);
    }}
    onPressOut={(event) => {
      pressed.value = withTiming(0, { duration: motion.press.duration });
      onPressOut?.(event);
    }} />;
}

// className becomes a plain `style` prop here, before the animated style is added.
// Registering the animated component itself drops the class styles on device.
// Styles stay static arrays (function styles are dropped too, see commit 1f97cbb).
cssInterop(PressableScale, { className: 'style' });
