import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronUp, HandCoins, PiggyBank, UserPlus, type LucideIcon } from 'lucide-react-native';
import { UpdateReady } from '../components/AppUpdate';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { CategoryTile, ListRow } from '../components/ui/ListRow';
import { formatDay } from './spaces/activity';
import { MoneyText } from '../components/ui/MoneyText';
import { PressableScale } from '../components/ui/PressableScale';
import { ProgressBar } from '../components/ui/Progress';
import { Text } from '../components/ui/Text';
import { useLaunchReady } from '../navigation/LaunchScreen';
import type { SpaceShortcut } from '../navigation/types';
import { paise, rupees } from '../services/money';
import { dashboardSummary } from '../services/spaceCalculations';
import type { ScreenReads } from '../services/screenData';
import type { Space } from '../services/spaces';
import { useTheme } from '../theme/ThemeProvider';
import { type Palette } from '../theme/tokens';
import { SpaceEditor, SpaceLoadContent, formatMoney } from './spaces/SpaceControls';
import { SpaceTile, spaceSubtitle } from './spaces/spaceDisplay';
import { staggerEntering } from '../components/ui/stagger';
import { useSpaces } from './spaces/SpaceWorkspace';
import { useSpaceRead } from './spaces/useSpaceRead';

/** Home: this month's spending, what you get back or owe, and your spaces. */
export function DashboardScreen({ target, openSpace, openAccount, joinSpace, settleUp, logSaving, openActivity }: {
  target?: { spaceId: string | null; shortcut?: 'add-expense' | 'saved' | 'inbox'; isCurrent(): boolean; dismiss(): void; opened(): void };
  openSpace(id: string, shortcut?: SpaceShortcut): void; openAccount(): void; joinSpace(): void; settleUp?: () => void; logSaving(): void;
  /** "See all" under Recent: the Activity tab. */ openActivity?(): void;
}) {
  const { accountId, adapter, index, canWrite, refresh, refreshing, mutate, reads, financialRevision, pending, isCurrentSnapshot, view } = useSpaces();
  const { colors, scheme } = useTheme();
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const now = new Date();
  const month = now.getMonth();
  const year = now.getFullYear();
  const fetchDashboard = useCallback((reader: ScreenReads, id: string) => reader.dashboard(id, year, month), [year, month]);
  const request = useSpaceRead(`dashboard:${year}:${month}`, fetchDashboard, financialRevision('dashboard'));
  const fixtureSummary = useMemo(() => !reads && index ? dashboardSummary(index, new Date(year, month, 1)) : null, [index, month, reads, year]);
  // Content or an error: either way there is something to show.
  useLaunchReady(index ? !reads || (request.view !== null && request.view.kind !== 'loading') : view.kind !== 'loading' && !pending);
  const summary = reads ? request.data ?? request.held : fixtureSummary;
  // Optional: Home never waits for budgets, and leaves the bar out if there are none or they can't be read.
  const fetchBudgets = useCallback((reader: ScreenReads, id: string) => reader.budgets(id, year, month), [year, month]);
  const budgetRequest = useSpaceRead(`budgets:${year}:${month}`, fetchBudgets, financialRevision('budgets'));
  const budgetRead = budgetRequest.data ?? budgetRequest.held;
  const budget = useMemo(() => {
    if (!budgetRead?.budgets.length) return null;
    const limit = rupees(budgetRead.budgets.reduce((sum, row) => sum + paise(row.monthly_limit), 0n));
    const spent = rupees(budgetRead.budgets.reduce((sum, row) => sum + paise(budgetRead.spend.get(row.category_id) ?? 0), 0n));
    return limit > 0 ? { limit, spent } : null;
  }, [budgetRead]);
  const spaces = useMemo(() => ({
    active: index?.data.spaces.filter((space) => !space.is_archived) ?? [],
    archived: index?.data.spaces.filter((space) => space.is_archived) ?? [],
  }), [index]);
  const name = index?.profiles.get(accountId)?.display_name?.trim().split(/\s+/)[0];

  useEffect(() => {
    // The Inbox is kept on this phone, so it opens without waiting for the spaces.
    if (target?.shortcut === 'inbox' && target.isCurrent()) {
      target.opened();
      return;
    }
    if (!target || !target.isCurrent() || !index || pending || !isCurrentSnapshot()) return;
    if (target.shortcut === 'saved') {
      target.opened();
      return;
    }
    const id = target.spaceId ?? index.data.spaces.find((space) => space.type === 'personal')?.id;
    if (!id || !index.spaces.has(id)) {
      target.dismiss();
      return;
    }
    openSpace(id, target.shortcut === 'add-expense' ? 'expense' : undefined);
    target.opened();
  }, [target, index, pending, isCurrentSnapshot, openSpace]);

  const row = (space: Space, position: number) => <Animated.View key={space.id}
    entering={staggerEntering(position)}>
    <SpaceRow space={space} divider={position > 0} net={space.is_archived ? undefined : summary?.balances.get(space.id)}
      monthSpend={space.type === 'personal' ? summary?.personalSpend ?? undefined : undefined}
      members={index?.members.get(space.id)?.filter((member) => member.status === 'active').length} onPress={() => openSpace(space.id)} />
  </Animated.View>;

  return <View className="flex-1 bg-canvas">
    <View className="flex-row items-center justify-between px-5 pt-3 pb-2">
      <View className="flex-1 mr-3">
        <Text variant="overline" tone="muted">{now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</Text>
        <Text variant="title" accessibilityRole="header" numberOfLines={1}>{name ? `Hi, ${name}` : index ? 'Hi there' : ' '}</Text>
      </View>
      <PressableScale accessibilityRole="button" accessibilityLabel="Account" onPress={openAccount} hitSlop={4}
        className="w-11 h-11 rounded-full bg-raised border-2 border-aqua items-center justify-center">
        <Text variant="bodyStrong" weight="extrabold">{(name ?? (index ? '?' : ' ')).charAt(0).toUpperCase()}</Text>
      </PressableScale>
    </View>
    {/* Outside the loaded content: an update must stay reachable when Home can't load. */}
    <View className="px-5"><UpdateReady /></View>
    <SpaceLoadContent skeleton="home" title="Couldn't load your spaces" readView={request.view} held={request.held} retryRead={() => void request.load(true)}>
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} colors={[colors.primary]}
          tintColor={colors.primary} onRefresh={() => void refresh({ force: true, refreshing: true })} />}>
        {summary && <>
          <View className="bg-hero rounded-[24px] p-5 mb-3 overflow-hidden">
            {/* The gold coin: a soft fill on the deep-teal card; in dark, two thin rings (a fill turns olive on charcoal). */}
            {scheme === 'dark'
              ? <View className="absolute -right-7 -top-7 w-[120px] h-[120px] rounded-full border-2 border-gold opacity-40 items-center justify-center">
                <View className="w-[92px] h-[92px] rounded-full border border-gold opacity-60" />
              </View>
              : <View className="absolute -right-7 -top-7 w-[120px] h-[120px] rounded-full bg-gold opacity-[0.16]" />}
            <Text variant="label" tone="heroMuted">Spent this month · all spaces</Text>
            <MoneyText amount={summary.spend} variant="amount" tone="hero" className="mt-2" />
            {budget && <View className="mt-4" accessible accessibilityLabel={`Budgets: ${formatMoney(budget.spent)} of ${formatMoney(budget.limit)} used`}>
              <ProgressBar onHero value={budget.spent / budget.limit} color={budget.spent > budget.limit ? 'gold' : 'aqua'} />
              <Text variant="caption" tone="heroMuted" numeric className="mt-1.5">
                {budget.spent > budget.limit ? `Budgets over by ${formatMoney(rupees(paise(budget.spent) - paise(budget.limit)))}`
                  : `${formatMoney(rupees(paise(budget.limit) - paise(budget.spent)))} left of ${formatMoney(budget.limit)} budgeted`}</Text>
            </View>}
            {summary.saved > 0 && <View className="flex-row items-center mt-3">
              <PiggyBank size={16} color={colors.gold} strokeWidth={2} />
              <Text variant="label" className="ml-2" style={{ color: colors.gold }}>{formatMoney(summary.saved)} saved instead</Text>
            </View>}
          </View>
          <View className="flex-row gap-3 mb-3">
            <Balance label="You get back" amount={summary.owed} direction="owed" />
            <Balance label="You owe" amount={summary.owe} direction="owe" />
          </View>
        </>}
        <View className="flex-row gap-2.5 mb-5">
          <QuickAction icon={HandCoins} label="Settle up" disabled={!settleUp} onPress={settleUp} />
          <QuickAction icon={PiggyBank} label="Saved instead" onPress={logSaving} />
          <QuickAction icon={UserPlus} label="Join a space" onPress={joinSpace} />
        </View>

        <View className="flex-row items-center justify-between mb-2">
          <Text variant="heading" accessibilityRole="header">Your spaces</Text>
          <Button title="+ New space" accessibilityLabel="New shared space" size="sm" variant="ghost" className="px-0" disabled={!canWrite}
            onPress={() => setCreating(true)} />
        </View>
        {spaces.active.length > 0 ? <View className="rounded-card bg-surface border border-line overflow-hidden">{spaces.active.map(row)}</View>
          : <EmptyState title="No active spaces" hint="Create a space to start splitting." />}

        {spaces.archived.length > 0 && <>
          <PressableScale accessibilityRole="button" accessibilityState={{ expanded: showArchived }} scaleTo={0.99}
            accessibilityLabel={`Archived spaces, ${spaces.archived.length}`}
            onPress={() => setShowArchived(!showArchived)} className="flex-row justify-between items-center min-h-[48px] px-1 mt-2">
            <Text variant="label" tone="muted" weight="bold">Archived spaces · {spaces.archived.length}</Text>
            <Icon icon={showArchived ? ChevronUp : ChevronDown} size={20} color="muted" />
          </PressableScale>
          {showArchived && <View className="rounded-card bg-surface border border-line overflow-hidden">{spaces.archived.map(row)}</View>}
        </>}

        {/* The newest expenses this month, from the figures already loaded for Home. */}
        {!!summary?.recent?.length && <>
          <View className="flex-row items-center justify-between mt-6 mb-2">
            <Text variant="heading" accessibilityRole="header">Recent</Text>
            {openActivity && <PressableScale accessibilityRole="button" accessibilityLabel="See all activity" hitSlop={8}
              onPress={openActivity} className="min-h-[44px] justify-center">
              <Text variant="label" weight="bold" tone="primary">See all</Text>
            </PressableScale>}
          </View>
          <View className="rounded-card bg-surface border border-line overflow-hidden">
            {summary.recent.map((expense, position) => <Animated.View key={expense.id} entering={staggerEntering(position)}>
              <ListRow divider={position > 0} onPress={() => openSpace(expense.space_id)}
                leading={<CategoryTile categoryId={expense.category_id} icon={index?.categories.get(expense.category_id)?.icon} />}
                title={expense.title}
                subtitle={[index?.spaces.get(expense.space_id)?.name, formatDay(expense.date)].filter(Boolean).join(' · ')}
                trailing={<Text variant="bodyStrong" weight="extrabold" numeric>{formatMoney(expense.amount)}</Text>} />
            </Animated.View>)}
          </View>
        </>}
      </ScrollView>
    </SpaceLoadContent>
    {creating && <SpaceEditor enabled={canWrite} onClose={() => setCreating(false)}
      onSave={(value, kind) => mutate(async () => {
        await adapter.create(accountId, { p_name: value, p_kind: kind });
        setCreating(false);
      })} />}
  </View>;
}

function Balance({ label, amount, direction }: { label: string; amount: number; direction: 'owed' | 'owe' }) {
  const color: keyof Palette = direction;
  return <Card variant="outline" className="flex-1 p-3.5">
    <View className="flex-row items-center mb-1">
      <Icon icon={direction === 'owed' ? ArrowDownLeft : ArrowUpRight} size={16} color={color} strokeWidth={2.2} />
      <Text variant="caption" tone="muted" weight="semibold" className="ml-1.5">{label}</Text>
    </View>
    <MoneyText amount={amount} tone={amount === 0 ? 'ink' : direction} />
  </Card>;
}

function QuickAction({ icon, label, onPress, disabled = false }: { icon: LucideIcon; label: string; onPress?: () => void; disabled?: boolean }) {
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    className={`flex-1 min-h-[76px] items-center justify-center rounded-2xl bg-surface border border-line px-1 ${disabled ? 'opacity-50' : ''}`}>
    <Icon icon={icon} size={22} color="primary" />
    <Text variant="caption" weight="bold" className="mt-1.5 text-center">{label}</Text>
  </PressableScale>;
}

function SpaceRow({ space, net, members, monthSpend, divider, onPress }: {
  space: Space; net?: number; members?: number; /** Personal only: spent there this month. */ monthSpend?: number; divider: boolean; onPress(): void;
}) {
  const label = net === undefined ? '' : net > 0 ? 'you get back' : net < 0 ? 'you owe' : 'settled';
  const subtitle = [spaceSubtitle(space, members), monthSpend ? `${formatMoney(monthSpend)} this month` : ''].filter(Boolean).join(' · ');
  return <ListRow divider={divider} onPress={onPress} leading={<SpaceTile space={space} />} title={space.name} subtitle={subtitle}
    accessibilityLabel={[space.name, subtitle, label && net ? `${label} ${formatMoney(Math.abs(net))}` : label].filter(Boolean).join(', ')}
    trailing={label ? <View className="items-end">
      <Text variant="caption" tone="muted">{label}</Text>
      {!!net && <Text variant="bodyStrong" weight="extrabold" numeric tone={net > 0 ? 'owed' : 'owe'}>{formatMoney(Math.abs(net))}</Text>}
    </View> : undefined} />;
}
