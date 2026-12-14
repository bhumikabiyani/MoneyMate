import { authTheme } from './authTheme';

/** Shared midnight-blue palette for auth and onboarding until visual direction is finalized. */
export const onboardingTheme = {
  colors: { ...authTheme.colors, onAccent: authTheme.colors.background },
  radius: authTheme.radius,
  spacing: { ...authTheme.spacing, compact: 10 },
  type: {
    ...authTheme.type,
    heading: { fontSize: 32, lineHeight: 39, fontWeight: '700' as const },
    label: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const },
  },
};
