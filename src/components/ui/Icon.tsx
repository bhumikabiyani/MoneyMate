import React from 'react';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeProvider';
import type { Palette } from '../../theme/tokens';


/** Import glyphs from lucide-react-native by name (keeps the bundle small).
 *  A Lucide outline icon in a theme colour (1.75 stroke, 24 px by default). Decorative unless labelled. */
export function Icon({ icon: Glyph, size = 24, color = 'ink', strokeWidth = 1.75 }: {
  icon: LucideIcon; size?: number; color?: keyof Palette; strokeWidth?: number;
}) {
  const { colors } = useTheme();
  return <Glyph size={size} color={colors[color]} strokeWidth={strokeWidth} accessible={false} />;
}
