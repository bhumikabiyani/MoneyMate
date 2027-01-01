import React from 'react';
import { View } from 'react-native';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { haptics } from '../../services/haptics';

/**
 * A selectable pill (categories, people, filters). Selected fills with primary;
 * `dashed` is the "+ New …" affordance at the end of a chip list.
 */
export function Chip({ label, leading, selected = false, dashed = false, disabled, onPress, accessibilityLabel, className = '' }: {
  label: string; leading?: React.ReactNode; selected?: boolean; dashed?: boolean; disabled?: boolean;
  onPress?(): void; accessibilityLabel?: string; className?: string;
}) {
  const box = selected ? 'bg-primary border-primary' : dashed ? 'bg-primary-soft border-primary border-dashed' : 'bg-surface border-line';
  return <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
    accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress && (() => { if (!dashed) haptics.select(); onPress(); })} hitSlop={4}
    className={`min-h-[40px] flex-row items-center px-3 rounded-xl border ${box} ${disabled ? 'opacity-50' : ''} ${className}`}>
    {leading != null && <View className="mr-1.5">{typeof leading === 'string' ? <Text variant="body">{leading}</Text> : leading}</View>}
    <Text variant="label" weight="bold" tone={selected ? 'onPrimary' : dashed ? 'primary' : 'ink'}>{label}</Text>
  </PressableScale>;
}
