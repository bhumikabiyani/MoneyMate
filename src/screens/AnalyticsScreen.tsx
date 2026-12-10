import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { useUser } from '../hooks/useUser';
import { DBService } from '../services/db';
import { Group } from '../types';
import { Card } from '../components/Card';
import { DatePicker } from '../components/DatePicker';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { useIsFocused } from '@react-navigation/native';
import { LoadErrorCard, StaleDataBanner } from '../components/LoadError';
import { useLatestLoad } from '../hooks/useLatestLoad';
import { dataForPrefix, deriveLoadView } from '../utils/latestLoad';
import { AnalyticsData, fetchAnalyticsData } from '../services/screenData';

const CATEGORY_COLORS: Record<string, string> = {
  food: '#F59E0B',           // Amber
  online_grocery: '#6366F1', // Indigo
  offline_grocery: '#06B6D4',// Cyan
  shopping: '#EC4899',      // Pink
  travel: '#10B981',        // Emerald
  entertainment: '#8B5CF6', // Violet
  bills: '#EF4444',         // Red
  health: '#14B8A6',        // Teal
  home: '#3B82F6',          // Blue
  other: '#64748B',         // Slate
};

const HASHED_COLORS = [
  '#F43F5E', '#10B981', '#6366F1', '#D946EF', '#F59E0B',
  '#06B6D4', '#8B5CF6', '#84CC16', '#EC4899', '#3B82F6'
];

const getCategoryColor = (id: string, index: number) => {
  if (CATEGORY_COLORS[id]) return CATEGORY_COLORS[id];
  return HASHED_COLORS[index % HASHED_COLORS.length];
};

export const AnalyticsScreen: React.FC = () => {
  const { user } = useUser();
  const isFocused = useIsFocused();

  // Filters state
  const [filterType, setFilterType] = useState<'this_month' | 'last_month' | 'custom'>('this_month');
  const [customStart, setCustomStart] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [customEnd, setCustomEnd] = useState(new Date());
  const [customFilterModalVisible, setCustomFilterModalVisible] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');

  // Data
  const { state: loadState, run } = useLatestLoad<AnalyticsData>();
  const userId = user?.id;
  const today = new Date();
  const periodKey =
    filterType === 'custom'
      ? `${customStart.toDateString()}..${customEnd.toDateString()}`
      : `${today.getFullYear()}-${today.getMonth()}`; // re-keys when the month rolls over
  const loadKey = `analytics:${userId ?? ''}:${filterType}:${periodKey}:${selectedGroupId}`;

  const loadAnalyticsData = useCallback(
    (force = false) => {
      if (!userId) return Promise.resolve();
      return run(
        loadKey,
        () =>
          fetchAnalyticsData({
            userId,
            filterType,
            customStart,
            customEnd,
            selectedGroupId,
            colorFor: getCategoryColor,
          }),
        { force }
      );
    },
    // loadKey captures every input of the fetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loadKey, run]
  );

  useEffect(() => {
    if (userId && isFocused) {
      loadAnalyticsData();
    }
  }, [userId, isFocused, loadAnalyticsData]);

  const view = deriveLoadView(loadState, loadKey);
  const summary = view.kind === 'content' ? view.data.summary : null;
  const totalSpend = summary?.totalSpend ?? 0;
  const prevMonthSpend = summary?.prevMonthSpend ?? 0;
  const highestCategory = summary?.highestCategory ?? null;
  const chartData = summary?.chartData ?? [];
  // Group chips keep showing this user's last loaded groups while another filter loads
  const userGroups: Group[] = dataForPrefix(loadState, `analytics:${userId ?? ''}:`)?.groups ?? [];

  const getMonthlyComparisonText = () => {
    if (totalSpend === 0 && prevMonthSpend === 0) return 'No spending data available';
    if (prevMonthSpend === 0) return 'First month of transactions tracked';

    const diff = totalSpend - prevMonthSpend;
    const pct = Math.abs((diff / prevMonthSpend) * 100).toFixed(0);
    const direction = diff > 0 ? 'more' : 'less';
    const arrow = diff > 0 ? '▲' : '▼';
    const colorClass = diff > 0 ? 'text-brand-rose' : 'text-brand-emerald';

    return {
      arrow,
      pct,
      direction,
      colorClass,
    };
  };

  const compData = getMonthlyComparisonText();

  // Donut SVG parameters
  const size = 180;
  const strokeWidth = 18;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  // Compute segments coordinates
  let cumulativePercentage = 0;

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      {/* Header with Group Chips */}
      <View className="pt-4 pb-3 bg-white border-b border-slate-100">
        <View className="px-6 mb-3">
          <Text className="text-slate-500 text-xs font-semibold uppercase tracking-wider">Analytics</Text>
          <Text className="text-2xl font-black text-slate-800 tracking-tight">Category Spending</Text>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="px-6 pb-2" contentContainerStyle={{ paddingRight: 40 }}>
          <TouchableOpacity
            onPress={() => setSelectedGroupId('all')}
            className={`mr-2 px-4 py-1.5 rounded-full border ${selectedGroupId === 'all' ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-200'}`}
          >
            <Text className={`text-xs font-bold ${selectedGroupId === 'all' ? 'text-white' : 'text-slate-600'}`}>All Groups</Text>
          </TouchableOpacity>
          {userGroups.map((group) => (
            <TouchableOpacity
              key={group.id}
              onPress={() => setSelectedGroupId(group.id)}
              className={`mr-2 px-4 py-1.5 rounded-full border ${selectedGroupId === group.id ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-200'}`}
            >
              <Text className={`text-xs font-bold ${selectedGroupId === group.id ? 'text-white' : 'text-slate-600'}`}>
                {group.name}{group.is_archived ? ' (Archived)' : ''}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Date Filter selector tabs */}
      <View className="flex-row bg-white border-b border-slate-200/50 px-5 py-3">
        <TouchableOpacity
          onPress={() => setFilterType('this_month')}
          className={`flex-1 items-center py-2 rounded-xl ${
            filterType === 'this_month' ? 'bg-primary-100 border border-primary-300' : 'bg-transparent'
          }`}
        >
          <Text className={`text-xs font-bold ${filterType === 'this_month' ? 'text-primary-700' : 'text-slate-500'}`}>
            This Month
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setFilterType('last_month')}
          className={`flex-1 items-center py-2 rounded-xl mx-2 ${
            filterType === 'last_month' ? 'bg-primary-100 border border-primary-300' : 'bg-transparent'
          }`}
        >
          <Text className={`text-xs font-bold ${filterType === 'last_month' ? 'text-primary-700' : 'text-slate-500'}`}>
            Last Month
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => {
            setFilterType('custom');
            setCustomFilterModalVisible(true);
          }}
          className={`flex-1 items-center py-2 rounded-xl ${
            filterType === 'custom' ? 'bg-primary-100 border border-primary-300' : 'bg-transparent'
          }`}
        >
          <Text className={`text-xs font-bold ${filterType === 'custom' ? 'text-primary-700' : 'text-slate-500'}`}>
            Custom Range
          </Text>
        </TouchableOpacity>
      </View>

      {view.kind === 'loading' ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#22c55e" />
        </View>
      ) : view.kind === 'error' ? (
        <View className="flex-grow px-5 pt-4">
          <LoadErrorCard
            title="Couldn't load your analytics"
            error={view.error}
            onRetry={() => loadAnalyticsData(true)}
          />
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} className="flex-grow px-5 pt-4">
          {view.staleError != null && <StaleDataBanner onRetry={() => loadAnalyticsData(true)} />}

          {/* SVG Donut Chart */}
          {chartData.length === 0 ? (
            <Card variant="outline" className="items-center justify-center py-12 bg-white border-slate-200/50 mb-4">
              <Text className="text-4xl mb-2">📊</Text>
              <Text className="text-slate-700 font-bold text-sm">No spendings in this period</Text>
              <Text className="text-slate-400 text-xs text-center mt-1">
                Change your filter or log new expenses inside groups to see analytics.
              </Text>
            </Card>
          ) : (
            <Card variant="outline" className="bg-white border-slate-200/50 mb-4 items-center p-6">
              <View className="relative w-[180px] h-[180px] justify-center items-center">
                {/* SVG Drawing circles */}
                <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
                  <Circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    stroke="#f1f5f9" // background circle
                    strokeWidth={strokeWidth}
                    fill="transparent"
                  />
                  {chartData.map((item, index) => {
                    const strokeDashoffset = circumference - (circumference * item.percentage) / 100;
                    const rotateAngle = (cumulativePercentage / 100) * 360;
                    cumulativePercentage += item.percentage;

                    return (
                      <Circle
                        key={`segment-${index}`}
                        cx={size / 2}
                        cy={size / 2}
                        r={radius}
                        stroke={item.color}
                        strokeWidth={strokeWidth}
                        strokeDasharray={`${circumference} ${circumference}`}
                        strokeDashoffset={strokeDashoffset}
                        fill="transparent"
                        transform={`rotate(${rotateAngle} ${size / 2} ${size / 2})`}
                      />
                    );
                  })}
                </Svg>

                {/* Inner Text summary (Total spend) */}
                <View className="absolute items-center">
                  <Text className="text-slate-500 text-[11px] font-extrabold uppercase tracking-wider">Total Spent</Text>
                  <Text className="text-slate-900 text-2xl font-black mt-0.5">₹{totalSpend.toLocaleString('en-IN')}</Text>
                </View>
              </View>
            </Card>
          )}

          {/* Highest spend and MoM analytics cards */}
          {chartData.length > 0 && (
            <View className="flex-row justify-between mb-4">
              {highestCategory && (
                <Card variant="outline" className="w-[48%] bg-white border-slate-100 p-4">
                  <Text className="text-slate-400 text-[9px] font-bold uppercase tracking-wider">Highest Spend</Text>
                  <View className="flex-row items-center mt-1.5">
                    <Text className="text-base mr-1">{highestCategory.icon}</Text>
                    <Text className="text-slate-800 text-xs font-black truncate flex-1" numberOfLines={1}>
                      {highestCategory.name}
                    </Text>
                  </View>
                  <Text className="text-slate-800 text-sm font-black mt-1">₹{highestCategory.amount.toLocaleString('en-IN')}</Text>
                </Card>
              )}

              {typeof compData === 'object' && (
                <Card variant="outline" className="w-[48%] bg-white border-slate-100 p-4">
                  <Text className="text-slate-400 text-[9px] font-bold uppercase tracking-wider">MoM Comparison</Text>
                  <View className="flex-row items-center mt-2">
                    <Text className={`${compData.colorClass} text-xs font-black mr-1`}>
                      {compData.arrow} {compData.pct}%
                    </Text>
                    <Text className="text-slate-500 text-[10px] font-medium">{compData.direction}</Text>
                  </View>
                  <Text className="text-slate-400 text-[9px] mt-2 font-semibold">
                    Prev: ₹{prevMonthSpend.toLocaleString('en-IN')}
                  </Text>
                </Card>
              )}
            </View>
          )}

          {/* Categories details list */}
          {chartData.length > 0 && (
            <Card variant="outline" className="bg-white border-slate-200/50 mb-6 p-4">
              <Text className="text-slate-500 text-xs font-bold uppercase tracking-wider mb-3">Categories Share</Text>
              
              {chartData.map((item) => (
                <View key={item.id} className="flex-row items-center justify-between py-2.5 border-b border-slate-50 last:border-0">
                  <View className="flex-row items-center flex-1 mr-3">
                    {/* Circle Color Dot */}
                    <View className="w-3 h-3 rounded-full mr-2" style={{ backgroundColor: item.color }} />
                    <Text className="text-slate-500 text-sm mr-2">{item.icon}</Text>
                    <Text className="text-slate-700 text-sm font-semibold truncate flex-1" numberOfLines={1}>{item.name}</Text>
                  </View>
                  <View className="items-end">
                    <Text className="text-slate-800 text-xs font-bold">₹{item.amount.toLocaleString('en-IN')}</Text>
                    <Text className="text-slate-400 text-[10px] font-semibold mt-0.5">{item.percentage}%</Text>
                  </View>
                </View>
              ))}
            </Card>
          )}
          
          <View className="h-10" />
        </ScrollView>
      )}

      {/* CUSTOM RANGE PICKER MODAL */}
      <Modal
        visible={customFilterModalVisible}
        onClose={() => setCustomFilterModalVisible(false)}
        title="Custom Date Range"
      >
        <DatePicker
          label="Start Date"
          value={customStart}
          onChange={setCustomStart}
        />
        <DatePicker
          label="End Date"
          value={customEnd}
          onChange={setCustomEnd}
        />
        <Button
          title="Apply Range"
          onPress={() => setCustomFilterModalVisible(false)}
          variant="primary"
          className="mt-4"
        />
      </Modal>
    </SafeAreaView>
  );
};
