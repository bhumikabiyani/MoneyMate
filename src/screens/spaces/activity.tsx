import React from 'react';
import { View, type AccessibilityActionEvent, type AccessibilityActionInfo } from 'react-native';
import { Check } from 'lucide-react-native';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/ui/Icon';
import { CategoryTile, Tile } from '../../components/ui/ListRow';
import { hasGlyph } from '../../components/ui/CategoryGlyph';
import { MoneyText } from '../../components/ui/MoneyText';
import { PressableScale } from '../../components/ui/PressableScale';
import { Text } from '../../components/ui/Text';
import type { SpaceTransaction } from '../../services/spaceCalculations';
import { formatMoney, formatTransactionDate } from './SpaceControls';
import { dayKey } from '../../services/dayTotals';

const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const dayFormatWithYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function formatDay(value: string): string {
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return 'Today';
  if (date.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return 'Yesterday';
  return (date.getFullYear() === now.getFullYear() ? dayFormat : dayFormatWithYear).format(date);
}

// Built-in categories show a glyph elsewhere; in plain text only a custom category's emoji adds anything.
const categoryLabel = (category?: { id?: string; name: string; icon: string }) =>
  category ? (category.id && hasGlyph(category.id) ? category.name : `${category.icon} ${category.name}`) : 'Uncategorised';

/**
 * The date above the first entry of each day, with that day's total from
 * `totals` (services/dayTotals.ts) on the right. `totalLabel` names what the total
 * counts when it isn't simply the amounts listed, e.g. "your share".
 */
export function DayHeader({ date, previous, totals, totalLabel }: {
  date: string; previous?: string; totals?: Map<string, number>; totalLabel?: string;
}) {
  const day = formatDay(date);
  if (previous && formatDay(previous) === day) return null;
  const total = totals?.get(dayKey(date));
  const shown = total ? `${totalLabel ? `${totalLabel} ` : ''}${formatMoney(total)}` : null;
  return <View accessible accessibilityRole="header" accessibilityLabel={shown ? `${day}, ${shown}` : day}
    className="flex-row items-baseline justify-between mt-3 mb-0.5">
    <Text variant="overline" tone="muted">{day}</Text>
    {shown && <Text variant="caption" weight="bold" tone="muted" numeric>{shown}</Text>}
  </View>;
}

export function Fact({ label, value }: { label: string; value: string }) {
  return <View className="flex-row justify-between py-2.5">
    <Text variant="label" tone="muted" className="mr-4">{label}</Text>
    <Text variant="label" weight="bold" className="flex-1 text-right">{value}</Text>
  </View>;
}

/** One entry: what it was, who paid, and what it means for you. */
export function ActivityRow({ item, accountId, memberName, shared, share, category, spaceName, onPress, accessibilityActions, onAccessibilityAction }: {
  item: SpaceTransaction; accountId: string; memberName(id: string): string; shared: boolean;
  /** Set by SwipeRow: its actions, for screen readers. */
  accessibilityActions?: AccessibilityActionInfo[]; onAccessibilityAction?(event: AccessibilityActionEvent): void;
  /** Your part of a shared expense; null when it isn't known, and the full amount shows instead. */
  share: number | null; spaceName?: string;
  category?: { name: string; icon: string }; onPress(): void;
}) {
  const paidByMe = item.row.paid_by === accountId;
  const title = item.kind === 'expense' ? item.row.title : 'Settlement';
  const lent = share === null ? 0 : Math.round((item.row.amount - share) * 100) / 100;
  const mine = item.kind !== 'expense' || !shared || share === null ? null
    : paidByMe ? (lent > 0 ? { sign: '+', amount: lent, label: 'you lent', tone: 'owed' as const } : null)
      : share > 0 ? { sign: '−', amount: share, label: 'your share', tone: 'owe' as const } : { sign: '', amount: 0, label: 'not shared with you', tone: 'muted' as const };
  const payer = memberName(item.row.paid_by);
  const detail = (item.kind === 'expense'
    ? [shared && `${payer} paid${mine ? ` ${formatMoney(item.row.amount)}` : ''}`, category?.name ?? 'Uncategorised', spaceName]
    : [`${payer} paid ${item.row.paid_to === accountId ? 'you' : memberName(item.row.paid_to)}`, spaceName]).filter(Boolean).join(' · ');
  const value = mine ? (mine.amount ? `${mine.sign}${formatMoney(mine.amount)}` : '') : formatMoney(item.row.amount);
  return <PressableScale accessibilityRole="button" onPress={onPress} scaleTo={0.985}
    accessibilityActions={accessibilityActions} onAccessibilityAction={onAccessibilityAction}
    accessibilityLabel={[title, detail, mine ? `${mine.label}${mine.amount ? ` ${formatMoney(mine.amount)}` : ''}` : value].join(', ')}
    className="flex-row items-center py-2.5 min-h-[64px]">
    {item.kind === 'settlement'
      ? <Tile tone="primary"><Icon icon={Check} size={20} color="primary" strokeWidth={2} /></Tile>
      : <CategoryTile categoryId={item.row.category_id} icon={category?.icon} />}
    <View className="flex-1 mx-3">
      <Text variant="bodyStrong" numberOfLines={1}>{title}</Text>
      <Text variant="caption" tone="muted" numberOfLines={1} className="mt-0.5">{detail}</Text>
    </View>
    <View className="items-end max-w-[40%]">
      {value !== '' && <Text variant="bodyStrong" weight="extrabold" numeric tone={mine?.tone ?? 'ink'}>{value}</Text>}
      {mine && <Text variant="caption" tone="muted">{mine.label}</Text>}
    </View>
  </PressableScale>;
}

/** Everything about one entry. `footer` holds the actions the viewer may take. */
export function TransactionSheet({ item, memberName, category, share, spaceName, footer, onClose }: {
  item: SpaceTransaction; memberName(id: string): string; category?: { name: string; icon: string };
  share: number | null; spaceName?: string; footer?: React.ReactNode; onClose(): void;
}) {
  const note = item.kind === 'expense' ? item.row.notes : item.row.note;
  return <Modal visible title={item.kind === 'expense' ? item.row.title : 'Settlement'} onClose={onClose} footer={footer}>
    <MoneyText amount={item.row.amount} variant="amount" animate={false} className="mb-3" />
    <View className="rounded-card bg-surface border border-line px-4 py-1 mb-3">
      <Fact label={item.kind === 'expense' ? 'Paid by' : 'From'} value={memberName(item.row.paid_by)} />
      {item.kind === 'settlement' && <Fact label="To" value={memberName(item.row.paid_to)} />}
      {item.kind === 'expense' && <Fact label="Category" value={categoryLabel(category)} />}
      {item.kind === 'expense' && share !== null && <Fact label="Your share" value={formatMoney(share)} />}
      {spaceName && <Fact label="Space" value={spaceName} />}
      <Fact label="Date" value={formatTransactionDate(item.row.date)} />
      {note ? <Fact label="Note" value={note} /> : null}
    </View>
  </Modal>;
}
