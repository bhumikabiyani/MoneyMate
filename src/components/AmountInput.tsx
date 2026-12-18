import React from 'react';
import { View, TextInput, TextInputProps } from 'react-native';
import { Text } from './ui/Text';
import { useTheme } from '../theme/ThemeProvider';
import { fontFamily } from '../theme/tokens';

interface AmountInputProps extends Omit<TextInputProps, 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  label?: string;
  error?: string;
  currencySymbol?: string;
}

/** The big centred amount at the top of money forms. */
export const AmountInput: React.FC<AmountInputProps> = ({
  value, onChangeText, label, error, currencySymbol = '₹', className = '', style, ...props
}) => {
  const { colors } = useTheme();
  return (
    <View className="w-full mb-5 items-center">
      {label && <Text variant="overline" tone="muted" className="mb-1 text-center">{label}</Text>}
      <View className="flex-row items-center justify-center">
        <Text variant="amount" tone="muted" className="mr-1">{currencySymbol}</Text>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={colors.faint}
          accessibilityLabel={props.accessibilityLabel ?? label ?? 'Amount'}
          maxFontSizeMultiplier={1.2}
          className={`text-ink min-w-[96px] text-center p-0 ${className}`}
          style={[{ fontFamily: fontFamily.extrabold, fontSize: 44, lineHeight: 52, includeFontPadding: false, fontVariant: ['tabular-nums'] }, style]}
          {...props}
        />
      </View>
      {error && <Text variant="caption" tone="owe" accessibilityRole="alert" className="mt-2">{error}</Text>}
    </View>
  );
};
