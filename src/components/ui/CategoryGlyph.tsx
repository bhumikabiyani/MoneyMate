import React from 'react';
import {
  Car, Clapperboard, HeartPulse, House, ReceiptText, ShoppingBag, ShoppingBasket, ShoppingCart, Tag, Utensils, type LucideIcon,
} from 'lucide-react-native';
import { Text } from './Text';
import { useTheme } from '../../theme/ThemeProvider';
import { categoryTint } from '../../theme/categoryTints';

/**
 * Built-in categories draw a Lucide outline glyph (the design's icon set); a custom
 * category keeps the emoji its creator chose. Ids from the seed of public.categories.
 */
const glyphs: Record<string, LucideIcon> = {
  food: Utensils, online_grocery: ShoppingBasket, offline_grocery: ShoppingCart, shopping: ShoppingBag,
  travel: Car, entertainment: Clapperboard, bills: ReceiptText, health: HeartPulse, home: House, other: Tag,
};

export const hasGlyph = (categoryId?: string | null) => !!categoryId && categoryId in glyphs;

/** The category's mark at `size`: a glyph in its tint's foreground (or `color`), else its emoji. Decorative. */
export function CategoryGlyph({ categoryId, icon, size = 20, color }: {
  categoryId?: string | null; icon?: string | null; size?: number; /** Overrides the tint colour, e.g. on a selected chip. */ color?: string;
}) {
  const { scheme } = useTheme();
  const Glyph = categoryId ? glyphs[categoryId] : undefined;
  if (Glyph) return <Glyph size={size} color={color ?? categoryTint(categoryId, scheme).fg} strokeWidth={1.9} accessible={false} />;
  return <Text accessible={false} style={{ fontSize: size * 0.95, lineHeight: size * 1.3 }}>{icon || '🏷️'}</Text>;
}
