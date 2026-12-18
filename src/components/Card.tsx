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
  flat: 'bg-raised',
  elevated: 'bg-surface shadow-sm shadow-ink/10',
  outline: 'bg-surface border border-line',
} as const;

export const Card: React.FC<CardProps> = ({ onPress, variant = 'flat', className = '', children, accessibilityLabel, ...props }) => {
  const style = `rounded-card p-5 ${styles[variant]} ${className}`;
  if (onPress) {
    return <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} className={style} scaleTo={0.98}>
      {children}
    </PressableScale>;
  }
  return <View className={style} {...props}>{children}</View>;
};
