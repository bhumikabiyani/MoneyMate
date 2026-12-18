import React, { useState } from 'react';
import { View, Platform } from 'react-native';
import { CalendarDays } from 'lucide-react-native';
import { PressableScale } from './ui/PressableScale';
import { Text } from './ui/Text';
import { useTheme } from '../theme/ThemeProvider';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';

interface DatePickerProps {
  value: Date;
  onChange: (date: Date) => void;
  label?: string;
  error?: string;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  label,
  error,
}) => {
  const { colors, scheme } = useTheme();
  const [showAndroid, setShowAndroid] = useState(false);

  const handleDateChange = (event: DateTimePickerEvent, selectedDate?: Date) => {
    if (Platform.OS === 'android') {
      setShowAndroid(false);
    }
    if (selectedDate) {
      onChange(selectedDate);
    }
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  return (
    <View className="mb-4">
      {label && (
        <Text variant="overline" tone="muted" className="mb-1.5">{label}</Text>
      )}

      {Platform.OS === 'ios' ? (
        <View className="flex-row items-center justify-between min-h-[48px] bg-surface rounded-control px-4 py-2 border border-line">
          <View className="flex-row items-center"><CalendarDays size={18} color={colors.muted} strokeWidth={1.75} /><Text variant="label" className="ml-2">Date</Text></View>
          <DateTimePicker
            value={value}
            mode="date"
            display="default"
            onChange={handleDateChange}
            themeVariant={scheme}
          />
        </View>
      ) : (
        <View>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${label ?? 'Date'}: ${formatDate(value)}. Change`}
            onPress={() => setShowAndroid(true)}
            className={`flex-row items-center min-h-[48px] bg-surface rounded-control px-4 border ${error ? 'border-owe' : 'border-line'}`}
          >
            <CalendarDays size={18} color={colors.muted} strokeWidth={1.75} />
            <Text variant="bodyStrong" className="ml-2">{formatDate(value)}</Text>
          </PressableScale>

          {showAndroid && (
            <DateTimePicker
              value={value}
              mode="date"
              display="default"
              onChange={handleDateChange}
            />
          )}
        </View>
      )}

      {error && (
        <Text variant="caption" tone="owe" className="mt-1.5 ml-1">{error}</Text>
      )}
    </View>
  );
};
