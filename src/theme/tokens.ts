/**
 * MoneyMate design tokens ("Hand in Hand", approved 18 Dec 2026).
 *
 * Colours come from the app icon: deep teal, ivory, aqua and the gold coin.
 * Light: ivory canvas, white surfaces, deep-teal ink and primary.
 * Dark: neutral charcoal greys with the same aqua as primary.
 *
 * Screens style themselves with the Tailwind colour names in tailwind.config.js
 * (bg-canvas, text-ink, bg-primary …), which read the CSS variables set by
 * ThemeProvider. Use `useTheme().colors` only where a raw value is needed
 * (icons, ActivityIndicator, navigation theme, shadows).
 */

export type ColorScheme = 'light' | 'dark';

/** The logo's own colours, the same in both schemes. `notification` is also set in app.json. */
export const brand = { teal: '#0B2B33', ivory: '#F4F1E8', aqua: '#6FE0D2', gold: '#F2C14E', notification: '#0E5E63' } as const;

export type Palette = {
  /** Screen background. */
  canvas: string;
  /** Cards, sheets' inner fields, tab bar. */
  surface: string;
  /** Sunken wells, segmented-control tracks, unselected chips. */
  raised: string;
  /** Hairlines and outlines. */
  line: string;
  ink: string;
  muted: string;
  /** Placeholder text and disabled glyphs (not for body text). */
  faint: string;
  primary: string;
  onPrimary: string;
  primarySoft: string;
  /** Text/icons on primarySoft. */
  onPrimarySoft: string;
  aqua: string;
  gold: string;
  goldSoft: string;
  onGoldSoft: string;
  /** Money coming back to you. */
  owed: string;
  /** Money you owe. Also used for destructive actions and errors. */
  owe: string;
  oweSoft: string;
  /** The deep-teal summary card on Home (stays teal in light, grey in dark). */
  hero: string;
  onHero: string;
  heroMuted: string;
  heroTrack: string;
  scrim: string;
};

export const palettes: Record<ColorScheme, Palette> = {
  light: {
    canvas: '#F7F5EF',
    surface: '#FFFFFF',
    raised: '#EFEBE1',
    line: '#E4DFD3',
    ink: '#0B2B33',
    muted: '#566C72',
    faint: '#8A9A9D',
    primary: '#0E5E63',
    onPrimary: '#FFFFFF',
    primarySoft: '#DDEFEC',
    onPrimarySoft: '#0B4A4E',
    aqua: '#6FE0D2',
    gold: '#F2C14E',
    goldSoft: '#FBEFD0',
    onGoldSoft: '#6B4E08',
    owed: '#0E6B60',
    owe: '#B4501C',
    oweSoft: '#FBE6DA',
    hero: '#0B2B33',
    onHero: '#F4F1E8',
    heroMuted: '#B9CBCB',
    heroTrack: '#164049',
    scrim: 'rgba(8, 35, 42, 0.55)',
  },
  dark: {
    canvas: '#111315',
    surface: '#1A1D20',
    raised: '#24282C',
    line: '#2E3338',
    ink: '#F2F4F5',
    muted: '#A3ABB2',
    faint: '#6E767D',
    primary: '#6FE0D2',
    onPrimary: '#0B1F22',
    primarySoft: '#16302E',
    onPrimarySoft: '#9BEBE0',
    aqua: '#6FE0D2',
    gold: '#F2C14E',
    goldSoft: '#2E2816',
    onGoldSoft: '#F2C14E',
    owed: '#6FE0D2',
    owe: '#FFA877',
    oweSoft: '#33231B',
    hero: '#1A1D20',
    onHero: '#F2F4F5',
    heroMuted: '#A3ABB2',
    heroTrack: '#2E3338',
    scrim: 'rgba(0, 0, 0, 0.6)',
  },
};

/** "#RRGGBB" → "R G B", the form Tailwind's `<alpha-value>` colours expect. */
export function channels(hex: string): string {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16)).join(' ');
}

/** CSS variable name for a palette key (tailwind.config.js uses the same names). */
export const cssVar = (key: keyof Palette) => `--mm-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/** Palette as CSS variables (hex colours only; scrim is used through `useTheme`). */
export function paletteVars(palette: Palette): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const key of Object.keys(palette) as (keyof Palette)[]) {
    if (palette[key].startsWith('#')) vars[cssVar(key)] = channels(palette[key]);
  }
  return vars;
}

/** 4-pt spacing scale (px). Screens use 20 px gutters. */
export const space = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 20, xl: 24, xxl: 32, xxxl: 40, gutter: 20 } as const;

export const radius = { chip: 8, control: 14, card: 20, sheet: 28, pill: 999 } as const;

/** Minimum touch target (px). */
export const touchTarget = 48;

/** Plus Jakarta Sans static faces, registered by name in useAppFonts. */
export const fontFamily = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
} as const;

export type TextVariant = 'amount' | 'amountSm' | 'title' | 'heading' | 'body' | 'bodyStrong' | 'label' | 'caption' | 'overline';

export const typeScale: Record<TextVariant, { fontSize: number; lineHeight: number; family: keyof typeof fontFamily; letterSpacing?: number; uppercase?: boolean }> = {
  amount: { fontSize: 40, lineHeight: 46, family: 'extrabold', letterSpacing: -0.8 },
  amountSm: { fontSize: 22, lineHeight: 28, family: 'extrabold', letterSpacing: -0.2 },
  title: { fontSize: 26, lineHeight: 32, family: 'extrabold', letterSpacing: -0.3 },
  heading: { fontSize: 18, lineHeight: 24, family: 'bold' },
  body: { fontSize: 15, lineHeight: 22, family: 'medium' },
  bodyStrong: { fontSize: 15, lineHeight: 22, family: 'bold' },
  label: { fontSize: 13, lineHeight: 18, family: 'semibold' },
  caption: { fontSize: 12, lineHeight: 16, family: 'medium' },
  overline: { fontSize: 12, lineHeight: 16, family: 'bold', letterSpacing: 1, uppercase: true },
};

/** Text never grows past this multiple of its size, so layouts hold at large system font sizes. */
export const maxFontScale = 1.4;

/** Motion: small, quick, optional. Every animation has a reduced-motion fallback. */
export const motion = {
  press: { scale: 0.97, duration: 120 },
  sheet: { damping: 22, stiffness: 240, mass: 0.9 },
  fade: 180,
  select: 150,
  countUp: 400,
  stagger: 24,
  staggerMax: 8,
  expand: 250,
  progress: 500,
} as const;
