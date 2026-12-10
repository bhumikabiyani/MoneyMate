import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Card } from './Card';
import { Button } from './Button';
import { describeLoadError } from '../utils/latestLoad';

/**
 * Shown instead of a screen's content when its data could not be loaded and
 * there is nothing (correct) to show. Deliberately not an empty state: a failed
 * load must never look like "no expenses" or "₹0".
 */
export const LoadErrorCard: React.FC<{
  title?: string;
  error?: unknown;
  onRetry: () => void;
  className?: string;
}> = ({ title = "Couldn't load your data", error, onRetry, className = '' }) => (
  <Card variant="outline" className={`items-center justify-center py-10 bg-white border-slate-200 ${className}`}>
    <Text className="text-3xl mb-2">⚠️</Text>
    <Text className="text-slate-700 font-bold text-sm text-center">{title}</Text>
    <Text className="text-slate-400 text-xs text-center mt-1 px-6 mb-4">{describeLoadError(error)}</Text>
    <Button title="Retry" variant="outline" size="sm" onPress={onRetry} />
  </Card>
);

/**
 * Shown above content when the latest refresh failed: the figures on screen are
 * the last ones that loaded successfully, which may be out of date.
 */
export const StaleDataBanner: React.FC<{ onRetry: () => void; className?: string }> = ({
  onRetry,
  className = '',
}) => (
  <View className={`flex-row items-center justify-between bg-amber-50 border border-amber-200 rounded-2xl p-3 mb-4 ${className}`}>
    <Text className="text-amber-800 text-[11px] font-semibold flex-1 mr-3">
      Couldn't refresh. Showing the last loaded figures, which may be out of date.
    </Text>
    <TouchableOpacity onPress={onRetry}>
      <Text className="text-amber-700 text-[11px] font-black uppercase">Retry</Text>
    </TouchableOpacity>
  </View>
);
