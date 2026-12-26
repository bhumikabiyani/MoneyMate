import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { formatInr } from './MoneyText';
import { useTheme } from '../../theme/ThemeProvider';
import { heatLevels, leadingBlanks } from '../../services/trend';
import { localDayIndex } from '../../services/spaceCalculations';
import { haptics } from '../../services/haptics';

const weekdays = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const dayName = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const longName = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long' });
const shades = [0, 0.22, 0.42, 0.66, 1];
const withAlpha = (hex: string, alpha: number) => `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;

/**
 * A month of spending as a calendar: each day shaded by how much was spent (heatLevels),
 * empty for days still to come. Tap a day to read its total. Every day is a button
 * with its date and amount for screen readers.
 */
export function SpendingCalendar({ daily, start, today = new Date() }: { daily: readonly number[]; start: Date; today?: Date }) {
  const { colors } = useTheme();
  const levels = useMemo(() => heatLevels(daily), [daily]);
  const elapsed = localDayIndex(start, today); // days after this are in the future
  const [chosen, setPicked] = useState<number | null>(null);
  // A pick outside this month's days (the data changed under it) reads as no pick.
  const picked = chosen !== null && chosen < daily.length ? chosen : null;
  const cells = [...Array.from({ length: leadingBlanks(start) }, () => null), ...daily.map((_, day) => day)];
  const date = (day: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + day);
  const busiest = daily.reduce((best, amount, day) => (amount > (daily[best] ?? 0) ? day : best), 0);

  return <View>
    <View className="flex-row items-baseline justify-between mb-3">
      <Text variant="caption" tone="muted">{picked === null ? 'Busiest day' : dayName.format(date(picked))}</Text>
      <Text variant="bodyStrong" weight="extrabold" numeric>
        {picked === null ? (daily[busiest] > 0 ? `${dayName.format(date(busiest))} · ${formatInr(daily[busiest])}` : '—') : formatInr(daily[picked])}
      </Text>
    </View>
    <View className="flex-row mb-1" importantForAccessibility="no-hide-descendants">
      {weekdays.map((name, i) => <Text key={i} variant="caption" tone="muted" className="text-center" style={{ width: `${100 / 7}%` }}>{name}</Text>)}
    </View>
    <View className="flex-row flex-wrap">
      {cells.map((day, i) => <View key={i} style={{ width: `${100 / 7}%`, aspectRatio: 1, padding: 2 }}>
        {day !== null && (day > elapsed
          ? <View className="flex-1 rounded-[8px] border border-line" accessible accessibilityLabel={`${longName.format(date(day))}, still to come`} />
          : <PressableScale accessibilityRole="button" accessibilityState={{ selected: picked === day }}
            accessibilityLabel={`${longName.format(date(day))}, ${daily[day] > 0 ? formatInr(daily[day]) : 'nothing spent'}`}
            onPress={() => { haptics.select(); setPicked(picked === day ? null : day); }}
            style={{ flex: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
              // The shade is in the fill's alpha (not opacity) so the day number stays fully opaque.
              backgroundColor: levels[day] ? withAlpha(colors.primary, 0.35 + shades[levels[day]] * 0.65) : colors.raised,
              borderWidth: picked === day ? 2 : 0, borderColor: colors.ink }}>
            <Text variant="caption" weight="bold" numeric style={{ color: levels[day] >= 2 ? colors.onPrimary : colors.ink }}>{day + 1}</Text>
          </PressableScale>)}
      </View>)}
    </View>
  </View>;
}
