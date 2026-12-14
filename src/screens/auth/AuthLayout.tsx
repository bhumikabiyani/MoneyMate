import React from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { authTheme } from '../../theme/authTheme';

const { colors, radius, spacing, type } = authTheme;

/** Shared frame for the sign-in and account screens (temporary theme). */
export const AuthLayout: React.FC<{ children: React.ReactNode; centered?: boolean }> = ({ children, centered = true }) => (
  <SafeAreaView style={styles.safe}>
    <ScrollView
      contentContainerStyle={[styles.content, centered && styles.centered]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  </SafeAreaView>
);

export const AuthCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <View style={styles.card}>{children}</View>
);

type BannerTone = 'error' | 'offline' | 'info';

export const Banner: React.FC<{ tone: BannerTone; message: string }> = ({ tone, message }) => {
  const tint =
    tone === 'error'
      ? { backgroundColor: colors.dangerSoft, color: colors.danger }
      : tone === 'offline'
        ? { backgroundColor: colors.warningSoft, color: colors.warning }
        : { backgroundColor: colors.accentSoft, color: colors.accent };
  return (
    <View
      style={[styles.banner, { backgroundColor: tint.backgroundColor }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Text style={[styles.bannerText, { color: tint.color }]}>{message}</Text>
    </View>
  );
};

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: spacing.screen, paddingVertical: spacing.screen },
  centered: { justifyContent: 'center' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.surfaceBorder,
    padding: spacing.card,
    marginBottom: spacing.gap,
  },
  banner: { borderRadius: radius.banner, paddingHorizontal: 14, paddingVertical: 10, marginBottom: spacing.gap },
  bannerText: { ...type.small, fontWeight: '600' },
  brand: { ...type.brand, color: colors.text, textAlign: 'center' },
  tagline: { ...type.body, color: colors.textMuted, textAlign: 'center', marginTop: 8 },
  title: { ...type.title, color: colors.text, marginBottom: 6 },
  body: { ...type.body, color: colors.textMuted },
  footnote: { ...type.small, color: colors.textSubtle, textAlign: 'center' },
});
