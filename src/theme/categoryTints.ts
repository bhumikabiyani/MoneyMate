/**
 * Category tints ("Hand in Hand" design, category tint row): every category gets a
 * soft background and a readable foreground. Built-in categories have fixed tints;
 * custom ones get a stable tint from their id, so a category keeps its colour on
 * every screen and device.
 */
import type { ColorScheme } from './tokens';

export type CategoryTint = { bg: string; fg: string };

const tints = {
  orange: { light: { bg: '#FDE7D6', fg: '#7A3A10' }, dark: { bg: '#3A2418', fg: '#FFB98A' } },
  teal: { light: { bg: '#DDEFEC', fg: '#0B4A4E' }, dark: { bg: '#16302E', fg: '#9BEBE0' } },
  indigo: { light: { bg: '#E3E6FA', fg: '#2E3A8C' }, dark: { bg: '#222744', fg: '#AEB8F5' } },
  pink: { light: { bg: '#F6E2EE', fg: '#7D2357' }, dark: { bg: '#3A2030', fg: '#F2A8D2' } },
  gold: { light: { bg: '#FBEFD0', fg: '#6B4E08' }, dark: { bg: '#2E2816', fg: '#F2C14E' } },
  green: { light: { bg: '#E2F0DA', fg: '#2F5A17' }, dark: { bg: '#1F2E1A', fg: '#A8D88E' } },
  purple: { light: { bg: '#E6E1F5', fg: '#4A2F8A' }, dark: { bg: '#2A2340', fg: '#C3B0F5' } },
  blue: { light: { bg: '#DCEBF7', fg: '#184D78' }, dark: { bg: '#182A3A', fg: '#9CCBF2' } },
  neutral: { light: { bg: '#EFEBE1', fg: '#3F5A62' }, dark: { bg: '#24282C', fg: '#A3ABB2' } },
} as const;

export type TintName = keyof typeof tints;
export const tintNames = Object.keys(tints) as TintName[];

/** Built-in category ids (supabase seed of public.categories). */
const builtIn: Record<string, TintName> = {
  food: 'orange', online_grocery: 'teal', offline_grocery: 'teal', travel: 'indigo', shopping: 'pink',
  bills: 'gold', health: 'green', entertainment: 'purple', home: 'blue', other: 'neutral',
};

/** Custom categories share the coloured tints; neutral stays for "Other" and unknowns. */
const hashed = tintNames.filter((name) => name !== 'neutral');

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}

export function categoryTintName(categoryId: string | null | undefined): TintName {
  if (!categoryId) return 'neutral';
  return builtIn[categoryId] ?? hashed[hash(categoryId) % hashed.length];
}

export function categoryTint(categoryId: string | null | undefined, scheme: ColorScheme): CategoryTint {
  return tints[categoryTintName(categoryId)][scheme];
}

/** Every tint, for tests (contrast) and previews. */
export const allTints = tints;
