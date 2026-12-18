/** @type {import('tailwindcss').Config} */

// Theme colours are CSS variables set by src/theme/ThemeProvider.tsx from
// src/theme/tokens.ts, so one class (bg-surface, text-ink …) serves light and dark.
const token = (name) => `rgb(var(--mm-${name}) / <alpha-value>)`;

// Plus Jakarta Sans ships one file per weight: the weight classes pick the face
// (a custom family with fontWeight would be faked or ignored on Android).
const faces = {
  thin: 'PlusJakartaSans_400Regular',
  extralight: 'PlusJakartaSans_400Regular',
  light: 'PlusJakartaSans_400Regular',
  normal: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
  black: 'PlusJakartaSans_800ExtraBold',
};

module.exports = {
  content: [
    "./App.{js,jsx,ts,tsx}",
    "./src/**/*.{js,jsx,ts,tsx}"
  ],
  presets: [require("nativewind/preset")],
  corePlugins: { fontWeight: false },
  theme: {
    extend: {
      fontFamily: { sans: [faces.medium] },
      borderRadius: { chip: '8px', control: '14px', card: '20px', sheet: '28px' },
      colors: {
        canvas: token('canvas'),
        surface: token('surface'),
        raised: token('raised'),
        line: token('line'),
        ink: token('ink'),
        muted: token('muted'),
        faint: token('faint'),
        'on-primary': token('on-primary'),
        aqua: token('aqua'),
        gold: { DEFAULT: token('gold'), soft: token('gold-soft'), ink: token('on-gold-soft') },
        owed: token('owed'),
        owe: { DEFAULT: token('owe'), soft: token('owe-soft') },
        hero: { DEFAULT: token('hero'), ink: token('on-hero'), muted: token('hero-muted'), track: token('hero-track') },
        // `primary` keeps the old numbered shades so screens not yet migrated
        // pick up the new palette: light shades → soft tint, dark shades → primary.
        primary: {
          DEFAULT: token('primary'),
          soft: token('primary-soft'),
          'soft-ink': token('on-primary-soft'),
          50: token('primary-soft'),
          100: token('primary-soft'),
          300: token('primary'),
          500: token('primary'),
          600: token('primary'),
          700: token('primary'),
          900: token('on-primary-soft'),
        },
        // Legacy names, mapped onto the money colours until each screen migrates.
        brand: {
          emerald: token('owed'),
          rose: token('owe'),
          amber: token('gold'),
          indigo: token('primary'),
        },
      },
    },
  },
  plugins: [
    ({ addUtilities }) => addUtilities(Object.fromEntries(
      Object.entries(faces).map(([weight, family]) => [`.font-${weight}`, { fontFamily: family }]))),
  ],
};
