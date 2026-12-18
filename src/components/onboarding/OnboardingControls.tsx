import React from 'react';
import { View } from 'react-native';
import { AuthLayout, Banner } from '../../screens/auth/AuthLayout';
import { Button } from '../Button';
import { Input } from '../Input';
import { PressableScale } from '../ui/PressableScale';
import { Text } from '../ui/Text';

export function OnboardingLayout({ title, description, error, children }: {
  title: string; description?: string; error?: string; children: React.ReactNode;
}) {
  return (
    <AuthLayout centered={false}>
      <View className="w-full self-center pt-6" style={{ maxWidth: 480 }}>
        <Text variant="title" accessibilityRole="header">{title}</Text>
        {description && <Text tone="muted" className="mt-1.5">{description}</Text>}
        <View className="h-6" />
        {error && <Banner tone="error" message={error} />}
        {children}
      </View>
    </AuthLayout>
  );
}

export function OnboardingAction({ label, onPress, disabled, secondary }: {
  label: string; onPress(): void; disabled?: boolean; secondary?: boolean;
}) {
  return <Button title={label} size={secondary ? 'md' : 'lg'} variant={secondary ? 'ghost' : 'primary'} disabled={disabled} onPress={onPress} />;
}

export function OnboardingField({ label, value, onChangeText, maxLength, disabled }: {
  label: string; value: string; onChangeText(value: string): void; maxLength: number; disabled?: boolean;
}) {
  return <Input label={label} autoCapitalize="words" editable={!disabled} onChangeText={onChangeText} maxLength={maxLength} value={value} />;
}

export function OnboardingChoice({ label, description, selected, disabled, onPress }: {
  label: string; description?: string; selected: boolean; disabled?: boolean; onPress(): void;
}) {
  return (
    <PressableScale accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={onPress} scaleTo={0.985}
      className={`flex-row items-center rounded-card border p-4 min-h-[64px] ${selected ? 'bg-primary-soft border-primary' : 'bg-surface border-line'}`}>
      <View className="flex-1 mr-4">
        <Text variant="bodyStrong">{label}</Text>
        {description && <Text variant="label" tone="muted" className="mt-0.5">{description}</Text>}
      </View>
      <View className={`w-5 h-5 rounded-full ${selected ? 'border-[6px] border-primary' : 'border-2 border-line'}`} />
    </PressableScale>
  );
}

export function OnboardingPanel({ children }: { children: React.ReactNode }) {
  return <View className="rounded-card bg-surface border border-line p-5">{children}</View>;
}
