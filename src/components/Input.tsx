import React, { useState } from 'react';
import { View, TextInput, TextInputProps } from 'react-native';
import { Text } from './ui/Text';
import { useTheme } from '../theme/ThemeProvider';
import { fontFamily, maxFontScale } from '../theme/tokens';

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  containerClassName?: string;
  icon?: React.ReactNode;
}

export const Input: React.FC<InputProps> = ({
  label, error, containerClassName = '', icon, className = '', placeholderTextColor, onFocus, onBlur, style, ...props
}) => {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const border = error ? 'border-owe' : focused ? 'border-primary' : 'border-line';
  return (
    <View className={`w-full ${/(^|\s)mb-/.test(containerClassName) ? '' : 'mb-4'} ${containerClassName}`}>
      {label && <Text variant="overline" tone="muted" className="mb-1.5">{label}</Text>}
      <View className="relative flex-row items-center">
        {icon && <View className="absolute left-4 z-10">{icon}</View>}
        <TextInput
          placeholderTextColor={placeholderTextColor ?? colors.faint}
          accessibilityLabel={props.accessibilityLabel ?? label}
          maxFontSizeMultiplier={maxFontScale}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          className={`flex-1 min-h-[48px] bg-surface text-ink rounded-control px-4 py-3 border ${border} ${icon ? 'pl-11' : ''} ${className}`}
          style={[{ fontFamily: fontFamily.semibold, fontSize: 15 }, style]}
          {...props}
        />
      </View>
      {error && <Text variant="caption" tone="owe" accessibilityRole="alert" className="mt-1.5 ml-1">{error}</Text>}
    </View>
  );
};
