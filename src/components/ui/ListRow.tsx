import React from 'react';
import { View } from 'react-native';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from '../../theme/ThemeProvider';
import { categoryTint } from '../../theme/categoryTints';
import { CategoryGlyph } from './CategoryGlyph';

/** One row of a grouped list: a leading tile, a title and subtitle, and trailing content. */
export function ListRow({ leading, title, subtitle, trailing, onPress, accessibilityLabel, divider = false }: {
  leading?: React.ReactNode; title: string; subtitle?: string; trailing?: React.ReactNode; onPress?(): void;
  accessibilityLabel?: string; divider?: boolean;
}) {
  const body = <>
    {leading != null && <View className="mr-3">{leading}</View>}
    <View className="flex-1 mr-3">
      <Text variant="bodyStrong" numberOfLines={1}>{title}</Text>
      {subtitle ? <Text variant="caption" tone="muted" numberOfLines={1} className="mt-0.5">{subtitle}</Text> : null}
    </View>
    {trailing}
  </>;
  return <View>
    {divider && <View className="h-px bg-line ml-[68px]" />}
    {onPress
      ? <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} onPress={onPress} scaleTo={0.985}
        className="flex-row items-center px-4 py-3 min-h-[64px]">{body}</PressableScale>
      : <View className="flex-row items-center px-4 py-3 min-h-[64px]">{body}</View>}
  </View>;
}

/** A rounded tile holding an icon or a category emoji. `background` (a raw colour) overrides `tone`. */
export function Tile({ children, tone = 'raised', size = 44, background }: {
  children: React.ReactNode; tone?: 'raised' | 'primary' | 'gold'; size?: number; background?: string;
}) {
  const bg = background ? '' : tone === 'primary' ? 'bg-primary-soft' : tone === 'gold' ? 'bg-gold-soft' : 'bg-raised';
  return <View style={{ width: size, height: size, borderRadius: size * 0.32, ...(background ? { backgroundColor: background } : null) }}
    className={`items-center justify-center ${bg}`}>
    {typeof children === 'string' ? <Text style={{ fontSize: size * 0.45, lineHeight: size * 0.6 }}>{children}</Text> : children}
  </View>;
}

/** A category's mark on its own tint (theme/categoryTints.ts), the same on every screen. */
export function CategoryTile({ categoryId, icon, size = 44 }: { categoryId?: string | null; icon?: string | null; size?: number }) {
  const { scheme } = useTheme();
  return <Tile size={size} background={categoryTint(categoryId, scheme).bg}>
    <CategoryGlyph categoryId={categoryId} icon={icon} size={Math.round(size * 0.48)} />
  </Tile>;
}
