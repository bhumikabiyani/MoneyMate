import React from 'react';
import { ScrollView, View } from 'react-native';
import { Delete } from 'lucide-react-native';
import { Chip } from './ui/Chip';
import { Icon } from './ui/Icon';
import { formatInr } from './ui/MoneyText';
import { PressableScale } from './ui/PressableScale';
import { Text } from './ui/Text';
import { haptics } from '../services/haptics';
import { amountText, pressKey, quickAmounts, type KeypadKey } from '../services/fastEntry';

const rows: KeypadKey[][] = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['.', '0', 'back']];
const keyLabel = (key: KeypadKey) => (key === '.' ? 'Decimal point' : key === 'back' ? 'Delete' : key);

/**
 * Number keys under the amount, in place of the system keyboard: quicker to reach,
 * and they can't produce an amount the form would refuse. Quick chips above set
 * the whole amount; holding Delete clears it. A light tick on every key.
 */
export function AmountKeypad({ value, onChange, recentAmounts = [], amounts }: {
  value: string; onChange(value: string): void; /** Amounts listed in this space, newest first. */ recentAmounts?: readonly number[];
  /** The standard chips (₹100–₹1,000 by default); an empty list shows none. */ amounts?: readonly number[];
}) {
  const chips = quickAmounts(recentAmounts, 5, amounts);
  const press = (key: KeypadKey) => {
    const next = pressKey(value, key);
    if (next !== value) {
      haptics.select();
      onChange(next);
    }
  };
  return <View className="mb-5">
    {chips.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
      {chips.map(({ amount, recent }) => <Chip key={`${recent}-${amount}`} label={formatInr(amount, Number.isInteger(amount))}
        accessibilityLabel={`${recent ? 'Recent amount' : 'Amount'} ${formatInr(amount)}`}
        selected={value !== '' && Math.round(Number(value) * 100) === Math.round(amount * 100)}
        onPress={() => onChange(amountText(amount))} />)}
    </ScrollView>}
    {rows.map((row) => <View key={row.join('')} className="flex-row gap-2 mb-2">
      {row.map((key) => <PressableScale key={key} accessibilityRole="button" accessibilityLabel={keyLabel(key)}
        accessibilityHint={key === 'back' ? 'Hold to clear' : undefined}
        onPress={() => press(key)}
        onLongPress={key === 'back' ? () => { if (value) { haptics.hold(); onChange(''); } } : undefined}
        className="flex-1 h-14 rounded-control bg-raised items-center justify-center">
        {key === 'back'
          ? <Icon icon={Delete} size={24} />
          : <Text variant="heading" weight="bold" numeric>{key === '.' ? '·' : key}</Text>}
      </PressableScale>)}
    </View>)}
  </View>;
}
