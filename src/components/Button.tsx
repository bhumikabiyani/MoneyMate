import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { PressableScale } from './ui/PressableScale';
import { Text } from './ui/Text';
import { useTheme } from '../theme/ThemeProvider';

interface ButtonProps {
  title: string;
  accessibilityLabel?: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  disabled?: boolean;
  className?: string;
  icon?: React.ReactNode;
}

const container = {
  primary: 'bg-primary',
  secondary: 'bg-raised',
  outline: 'bg-surface border border-line',
  danger: 'bg-owe',
  ghost: 'bg-transparent',
} as const;

const label = { primary: 'onPrimary', secondary: 'ink', outline: 'ink', danger: 'onPrimary', ghost: 'primary' } as const;

// Heights keep 40+ px visible and a 48 px touch target (hitSlop) for small buttons.
const sizes = {
  sm: { box: 'min-h-[40px] px-4 rounded-xl', variant: 'label', slop: 4 },
  md: { box: 'min-h-[48px] px-5 rounded-control', variant: 'bodyStrong', slop: 0 },
  lg: { box: 'min-h-[56px] px-6 rounded-2xl', variant: 'bodyStrong', slop: 0 },
} as const;

export const Button: React.FC<ButtonProps> = ({
  title, accessibilityLabel, onPress, variant = 'primary', size = 'md', loading = false, disabled = false, className = '', icon,
}) => {
  const { colors } = useTheme();
  const inactive = disabled || loading;
  const s = sizes[size];
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: inactive, busy: loading }}
      onPress={onPress}
      disabled={inactive}
      hitSlop={s.slop}
      className={`flex-row items-center justify-center ${s.box} ${container[variant]} ${inactive ? 'opacity-50' : ''} ${className}`}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' || variant === 'danger' ? colors.onPrimary : colors.muted} size="small" />
      ) : (
        <View className="flex-row items-center justify-center">
          {icon && <View className="mr-2">{icon}</View>}
          <Text variant={s.variant} tone={label[variant]} className="text-center">{title}</Text>
        </View>
      )}
    </PressableScale>
  );
};
