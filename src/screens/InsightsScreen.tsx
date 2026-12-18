import React from 'react';
import { View } from 'react-native';
import { Segmented } from '../components/ui/Segmented';
import { Text } from '../components/ui/Text';
import type { InsightsView } from '../navigation/types';
import { AnalyticsScreen } from './AnalyticsScreen';
import { BudgetsScreen } from './BudgetsScreen';
import { SavedInsteadScreen } from './SavedInsteadScreen';

const views: { value: InsightsView; label: string }[] = [
  { value: 'spending', label: 'Spending' }, { value: 'budgets', label: 'Budgets' }, { value: 'saved', label: 'Saved' },
];

/** Spending, budgets and Saved Instead: one tab, three views. Only the chosen view is mounted. */
export function InsightsScreen({ view, onChange, addSaving, onAddSaving }: {
  view: InsightsView; onChange(view: InsightsView): void; addSaving?: number; onAddSaving(): void;
}) {
  return <View className="flex-1">
    <View className="px-5 pt-3 pb-3 bg-canvas">
      <Text variant="title" accessibilityRole="header" className="mb-3">Insights</Text>
      <Segmented options={views} value={view} onChange={onChange} />
    </View>
    {view === 'spending' && <AnalyticsScreen />}
    {view === 'budgets' && <BudgetsScreen />}
    {view === 'saved' && <SavedInsteadScreen addShortcut={addSaving} onShortcut={onAddSaving} />}
  </View>;
}
