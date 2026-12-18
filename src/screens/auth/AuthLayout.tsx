import React from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../../components/ui/Text';

/** Shared frame for sign-in and onboarding. */
export const AuthLayout: React.FC<{ children: React.ReactNode; centered?: boolean }> = ({ children, centered = true }) => (
  <View className="flex-1 bg-canvas">
    <SafeAreaView style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: centered ? 'center' : undefined }}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </SafeAreaView>
  </View>
);

type BannerTone = 'error' | 'offline' | 'info';
const banners = {
  error: { box: 'bg-owe-soft', tone: 'owe' }, offline: { box: 'bg-gold-soft', tone: 'gold' }, info: { box: 'bg-primary-soft', tone: 'primary' },
} as const;

export const Banner: React.FC<{ tone: BannerTone; message: string }> = ({ tone, message }) => (
  <View className={`rounded-control p-3 mb-4 ${banners[tone].box}`} accessibilityRole="alert" accessibilityLiveRegion="polite">
    <Text variant="label" tone={banners[tone].tone}>{message}</Text>
  </View>
);
