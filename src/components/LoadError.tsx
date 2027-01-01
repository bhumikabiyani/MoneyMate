import React from 'react';
import { View } from 'react-native';
import { CloudOff, RefreshCw } from 'lucide-react-native';
import { Button } from './Button';
import { PressableScale } from './ui/PressableScale';
import { Text } from './ui/Text';
import { useTheme } from '../theme/ThemeProvider';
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
}> = ({ title = "Couldn't load your data", error, onRetry, className = '' }) => {
  const { colors } = useTheme();
  return <View className={`items-center justify-center py-10 px-6 rounded-card bg-surface border border-line ${className}`}>
    <View className="w-14 h-14 rounded-full bg-owe-soft items-center justify-center mb-3">
      <CloudOff size={26} color={colors.owe} strokeWidth={1.75} />
    </View>
    <Text variant="bodyStrong" className="text-center">{title}</Text>
    <Text variant="caption" tone="muted" className="text-center mt-1 mb-4">{describeLoadError(error)}</Text>
    <Button title="Retry" variant="outline" size="sm" onPress={onRetry} />
  </View>;
};

/**
 * Shown above content when the latest refresh failed: the figures on screen are
 * the last ones that loaded successfully, which may be out of date.
 */
export const StaleDataBanner: React.FC<{ onRetry: () => void; className?: string }> = ({ onRetry, className = '' }) => {
  const { colors } = useTheme();
  return <View className={`flex-row items-center bg-gold-soft rounded-control pl-3 pr-1 py-1 mb-3 ${className}`}>
    <Text variant="caption" tone="gold" className="flex-1 mr-2">
      Couldn't refresh. Showing the last loaded figures, which may be out of date.
    </Text>
    <PressableScale accessibilityRole="button" accessibilityLabel="Retry refresh" onPress={onRetry}
      className="flex-row items-center min-h-[40px] px-3 rounded-xl">
      <RefreshCw size={14} color={colors.onGoldSoft} strokeWidth={2.2} />
      <Text variant="label" tone="gold" weight="extrabold" className="ml-1">Retry</Text>
    </PressableScale>
  </View>;
};
