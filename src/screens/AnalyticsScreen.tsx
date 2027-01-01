import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { ChartNoAxesColumn } from 'lucide-react-native';
import { Button } from '../components/Button';
import { DatePicker } from '../components/DatePicker';
import { Modal } from '../components/Modal';
import { Chip } from '../components/ui/Chip';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { CategoryTile } from '../components/ui/ListRow';
import { useTheme } from '../theme/ThemeProvider';
import { categoryTint } from '../theme/categoryTints';
import { MoneyText } from '../components/ui/MoneyText';
import { ProgressBar } from '../components/ui/Progress';
import { TrendChart } from '../components/ui/TrendChart';
import { SpendingCalendar } from '../components/ui/SpendingCalendar';
import Animated from 'react-native-reanimated';
import { staggerEntering } from '../components/ui/stagger';
import { buildTrend } from '../services/trend';
import { Text } from '../components/ui/Text';
import { insightsRanges, type AnalyticsFilterType } from '../services/dateRanges';
import type { ScreenReads } from '../services/screenData';
import { analyticsSummary } from '../services/spaceCalculations';
import { SpaceLoadContent, SpaceSwitcher, formatMoney } from './spaces/SpaceControls';
import { useSpaces } from './spaces/SpaceWorkspace';
import { useSpaceRead } from './spaces/useSpaceRead';

// Bars share one colour: length says how much, the icon and name say what.
const oneColor = () => '';
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long' });
const fullDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

/** Where the money went in a period, biggest category first. */
export const AnalyticsScreen: React.FC = () => {
  const { scheme } = useTheme();
  const { index, scope, reads, financialRevision } = useSpaces();
  const [chosenFilter, setFilterType] = useState<AnalyticsFilterType | 'all_time'>('this_month');
  const [customStart, setCustomStart] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [customEnd, setCustomEnd] = useState(new Date());
  const [choosingDates, setChoosingDates] = useState(false);
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const { filter: filterType, range, prevRange } = useMemo(() => insightsRanges(chosenFilter, scope, customStart, customEnd, new Date(year, month, 1)),
    [chosenFilter, scope, customStart, customEnd, year, month]);
  const fetchAnalytics = useCallback((reader: ScreenReads, id: string) => reader.analytics(id, scope, range, prevRange, oneColor),
    [scope, range, prevRange]);
  // Opening a space changes the scope under this tab too. Don't load that until the tab is on screen.
  const visible = useIsFocused();
  const request = useSpaceRead(visible || scope === null ? JSON.stringify(['analytics', scope, range, prevRange]) : null, fetchAnalytics, financialRevision('analytics', scope));
  const fixtureSummary = useMemo(() => !reads && index ? analyticsSummary(index, scope, range, prevRange, oneColor) : null,
    [reads, index, scope, range, prevRange]);
  const summary = reads ? request.data ?? request.held : fixtureSummary;
  const total = summary?.totalSpend ?? 0;
  const previous = summary?.prevMonthSpend ?? 0;
  const categories = summary?.chartData ?? [];
  const daily = summary && 'daily' in summary ? summary.daily : undefined;
  const prevDaily = summary && 'prevDaily' in summary ? summary.prevDaily : undefined;
  const trend = useMemo(() => daily ? buildTrend(daily, prevDaily ?? [], range.start, new Date()) : null,
    [daily, prevDaily, range.start]);
  const custom = filterType === 'custom';
  const allTime = filterType === 'all_time';
  const customLabel = `${shortDay.format(customStart)} – ${shortDay.format(customEnd)}`;
  const previousMonth = prevRange ? monthName.format(prevRange.start) : '';
  const since = summary && 'firstSpend' in summary ? summary.firstSpend : null;
  // This month is still running, so it is compared with *all* of the last one, and says so.
  const difference = Math.round((total - previous) * 100) / 100;
  const comparison = allTime ? (since ? `Since ${fullDay.format(since)}` : '')
    : previous === 0 ? `Nothing recorded in ${previousMonth}`
    : custom ? `${previousMonth} came to ${formatMoney(previous)}`
      : difference === 0 ? `The same as all of ${previousMonth}`
        : `${formatMoney(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than all of ${previousMonth}`;

  return <View className="flex-1 bg-canvas">
    <SpaceSwitcher />
    {/* One line on every phone, like the spaces above: what doesn't fit scrolls sideways. */}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4, gap: 8 }}>
      <Chip label="This month" selected={filterType === 'this_month'} onPress={() => setFilterType('this_month')} />
      <Chip label="Last month" selected={filterType === 'last_month'} onPress={() => setFilterType('last_month')} />
      {scope !== null && <Chip label="All time" selected={allTime} onPress={() => setFilterType('all_time')} />}
      <Chip label={custom ? customLabel : 'Choose dates'} selected={custom} onPress={() => setChoosingDates(true)} />
    </ScrollView>
    <SpaceLoadContent skeleton="insights" title="Couldn't load your spending" readView={request.view} held={request.held} retryRead={() => void request.load(true)}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 }}>
        {categories.length === 0
          ? <EmptyState icon={<Icon icon={ChartNoAxesColumn} size={28} color="primary" />} title={allTime ? 'Nothing spent here yet' : 'Nothing spent in this period'}
            hint={allTime ? 'Try another space, or add an expense.' : 'Try another month or space, or add an expense.'} />
          : <>
            <View className="rounded-card bg-hero p-5 mb-4">
              <Text variant="label" tone="heroMuted">{allTime ? 'Spent in total' : custom ? `Spent ${customLabel}` : `Spent in ${monthName.format(range.start)}`}</Text>
              <MoneyText amount={total} variant="amount" tone="hero" numberOfLines={1} />
              <Text variant="label" tone="heroMuted" className="mt-1">{comparison}</Text>
            </View>
            {trend && prevRange && <View className="rounded-card bg-surface border border-line p-4 mb-4">
              <TrendChart trend={trend} start={range.start} end={range.end} previousStart={prevRange.start}
                previousName={custom ? 'Previous period' : previousMonth} />
            </View>}
            {/* A whole month (this or last): the same days as a calendar. */}
            {daily && !custom && !allTime && <View className="rounded-card bg-surface border border-line p-4 mb-4">
              <Text variant="overline" tone="muted" className="mb-2">Spending calendar</Text>
              {/* Keyed by month so a day picked in one month isn't carried into the next. */}
              <SpendingCalendar key={range.start.getTime()} daily={daily} start={range.start} />
            </View>}
            <Text variant="overline" tone="muted" className="mb-2">By category</Text>
            <View className="rounded-card bg-surface border border-line px-4 py-1">
              {categories.map((category, position) => <Animated.View key={category.id} entering={staggerEntering(position)}><View accessible
                accessibilityLabel={`${category.name}, ${formatMoney(category.amount)}, ${category.percentage}% of spending`}
                className={`flex-row items-center py-3 ${position ? 'border-t border-line' : ''}`}>
                <CategoryTile size={40} categoryId={category.id} icon={category.icon} />
                <View className="flex-1 ml-3">
                  <View className="flex-row items-baseline mb-1.5">
                    <Text variant="bodyStrong" numberOfLines={1} className="flex-1 mr-3">{category.name}</Text>
                    <Text variant="bodyStrong" weight="extrabold" numeric>{formatMoney(category.amount)}</Text>
                    <Text variant="caption" tone="muted" numeric className="w-11 text-right">{Math.round(category.percentage) || '<1'}%</Text>
                  </View>
                  <ProgressBar value={category.percentage / 100} fill={categoryTint(category.id, scheme).fg} />
                </View>
              </View></Animated.View>)}
            </View>
          </>}
      </ScrollView>
    </SpaceLoadContent>
    <Modal visible={choosingDates} onClose={() => setChoosingDates(false)} title="Choose dates"
      footer={<Button title="Show spending" size="lg" disabled={customEnd < customStart && customEnd.toDateString() !== customStart.toDateString()}
        onPress={() => { setFilterType('custom'); setChoosingDates(false); }} />}>
      <DatePicker label="From" value={customStart} onChange={setCustomStart} />
      <DatePicker label="To" value={customEnd} onChange={setCustomEnd}
        error={customEnd < customStart && customEnd.toDateString() !== customStart.toDateString() ? 'Choose a date on or after the first one.' : undefined} />
    </Modal>
  </View>;
};
