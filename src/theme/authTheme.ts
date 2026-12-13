/**
 * TEMPORARY theme for the sign-in and account screens (issue #8): a matte
 * midnight-blue palette, kept in one place so the upcoming full UI redesign can
 * replace it without touching screen logic. Screens read only these tokens.
 */
export const authTheme = {
  colors: {
    background: '#101827',
    surface: '#23334D',
    surfaceBorder: 'rgba(142, 168, 255, 0.16)',
    text: '#EDF1FA',
    textMuted: 'rgba(237, 241, 250, 0.68)',
    textSubtle: 'rgba(237, 241, 250, 0.48)',
    accent: '#8EA8FF',
    accentSoft: 'rgba(142, 168, 255, 0.14)',
    danger: '#FF9DA8',
    dangerSoft: 'rgba(255, 157, 168, 0.12)',
    warning: '#F5C97A',
    warningSoft: 'rgba(245, 201, 122, 0.12)',
  },
  radius: { card: 24, banner: 14, button: 14, pill: 999 },
  spacing: { screen: 24, card: 24, gap: 16 },
  type: {
    brand: { fontSize: 34, fontWeight: '800' as const, letterSpacing: -0.5 },
    title: { fontSize: 20, fontWeight: '700' as const },
    body: { fontSize: 15, lineHeight: 22 },
    small: { fontSize: 12, lineHeight: 18 },
  },
  /** Status bar style for this palette. */
  statusBar: 'light' as const,
};

export type AuthTheme = typeof authTheme;
