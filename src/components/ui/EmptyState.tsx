import React from 'react';
import { View } from 'react-native';
import { Text } from './Text';

/** Friendly empty state: an icon, one line of title, an optional hint and action. */
export function EmptyState({ icon, title, hint, action, className = '' }: {
  icon?: React.ReactNode; title: string; hint?: string; action?: React.ReactNode; className?: string;
}) {
  return <View className={`items-center px-8 py-10 ${className}`}>
    {icon && <View className="w-16 h-16 rounded-full bg-primary-soft items-center justify-center mb-4">{icon}</View>}
    <Text variant="heading" className="text-center">{title}</Text>
    {hint ? <Text variant="body" tone="muted" className="text-center mt-1">{hint}</Text> : null}
    {action && <View className="mt-5">{action}</View>}
  </View>;
}
