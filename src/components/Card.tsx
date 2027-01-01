import React from 'react';
import { View, ViewProps } from 'react-native';
import { PressableScale } from './ui/PressableScale';

interface CardProps extends ViewProps {
  onPress?: () => void;
  variant?: 'flat' | 'elevated' | 'outline';
  className?: string;
  children: React.ReactNode;
  accessibilityLabel?: string;
}

const styles = {
  flat: { fill: 'bg-raised', frame: '' },
  elevated: { fill: 'bg-surface', frame: 'shadow-sm shadow-ink/10' },
  outline: { fill: 'bg-surface', frame: 'border border-line' },
} as const;

export const Card: React.FC<CardProps> = ({ onPress, variant = 'flat', className = '', children, accessibilityLabel, ...props }) => {
  // A caller's own background replaces the default: two bg- classes resolve by stylesheet order, not by position.
  const fill = /(^|\s)bg-/.test(className) ? '' : styles[variant].fill;
  const style = `rounded-card p-5 ${fill} ${styles[variant].frame} ${className}`;
  if (onPress) {
    return <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} className={style} scaleTo={0.98}>
      {children}
    </PressableScale>;
  }
  return <View className={style} {...props}>{children}</View>;
};
