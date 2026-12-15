import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AuthLayout, Banner } from '../../screens/auth/AuthLayout';
import { onboardingTheme } from '../../theme/onboardingTheme';

const { colors, radius, spacing, type } = onboardingTheme;

export function OnboardingLayout({ title, description, error, children }: {
  title: string; description?: string; error?: string; children: React.ReactNode;
}) {
  return (
    <AuthLayout centered={false}>
      <View style={styles.page}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {description && <Text style={styles.description}>{description}</Text>}
        </View>
        {error && <Banner tone="error" message={error} />}
        {children}
      </View>
    </AuthLayout>
  );
}

export function OnboardingAction({ label, onPress, disabled, secondary }: {
  label: string; onPress(): void; disabled?: boolean; secondary?: boolean;
}) {
  // Pressed state is tracked here because function styles on Pressable are
  // dropped on device (M31-D2); a static style array renders reliably.
  const [pressed, setPressed] = React.useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[
        styles.button, secondary ? styles.secondary : styles.primary,
        (pressed || disabled) && styles.dimmed,
      ]}
    >
      <Text style={secondary ? styles.secondaryText : styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

export function OnboardingField({ label, value, onChangeText, maxLength, disabled }: {
  label: string; value: string; onChangeText(value: string): void; maxLength: number; disabled?: boolean;
}) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="words"
        editable={!disabled}
        onChangeText={onChangeText}
        maxLength={maxLength}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

export function OnboardingChoice({ label, description, selected, disabled, onPress }: {
  label: string; description?: string; selected: boolean; disabled?: boolean; onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.choice, selected && styles.selected]}
    >
      <View style={styles.choiceCopy}>
        <Text style={styles.label}>{label}</Text>
        {description && <Text style={styles.description}>{description}</Text>}
      </View>
      <View style={[styles.radio, selected && styles.checked]} />
    </Pressable>
  );
}

export function OnboardingPanel({ children }: { children: React.ReactNode }) {
  return <View style={styles.panel}>{children}</View>;
}

export const onboardingStyles = StyleSheet.create({
  actions: { gap: spacing.compact, marginTop: spacing.gap },
  group: { gap: spacing.compact },
  label: { ...type.label, color: colors.text },
  description: { ...type.body, color: colors.textMuted },
  avatarRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.compact },
  avatar: {
    minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, borderRadius: radius.button, borderWidth: 1, borderColor: colors.surfaceBorder,
  },
  avatarSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  avatarText: { ...type.title, color: colors.text },
});

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 480, alignSelf: 'center', gap: spacing.gap, paddingTop: spacing.screen },
  heading: { gap: spacing.compact, marginBottom: spacing.compact },
  title: { ...type.heading, color: colors.text },
  description: onboardingStyles.description,
  group: onboardingStyles.group,
  label: onboardingStyles.label,
  button: {
    borderRadius: radius.button, paddingHorizontal: spacing.gap, paddingVertical: 13,
    minHeight: 48, alignItems: 'center', justifyContent: 'center',
  },
  primary: { backgroundColor: colors.accent },
  secondary: { borderWidth: 1, borderColor: colors.surfaceBorder },
  primaryText: { ...type.label, color: colors.onAccent, textAlign: 'center' },
  secondaryText: { ...type.label, color: colors.text, textAlign: 'center' },
  dimmed: { opacity: 0.65 },
  input: {
    ...type.body, color: colors.text, backgroundColor: colors.surface,
    borderColor: colors.surfaceBorder, borderWidth: 1, borderRadius: radius.button,
    paddingHorizontal: spacing.gap, minHeight: 52,
  },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.gap, borderRadius: radius.button,
    backgroundColor: colors.surface, borderColor: colors.surfaceBorder, borderWidth: 1,
    padding: spacing.gap, minHeight: 64,
  },
  choiceCopy: { flex: 1, gap: 2 },
  selected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  radio: { width: 18, height: 18, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.textMuted },
  checked: { borderWidth: 5, borderColor: colors.accent },
  panel: { padding: spacing.card, borderRadius: radius.card, backgroundColor: colors.surface, gap: spacing.gap },
});
