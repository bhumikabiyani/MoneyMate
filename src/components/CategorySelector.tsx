import React from 'react';
import { View } from 'react-native';
import Animated, { FadeIn, LinearTransition, useReducedMotion } from 'react-native-reanimated';
import { Chip } from './ui/Chip';
import { Text } from './ui/Text';
import { CategoryGlyph } from './ui/CategoryGlyph';
import { useTheme } from '../theme/ThemeProvider';
import { Category } from '../types';

interface CategorySelectorProps {
  categories: Pick<Category, 'id' | 'name' | 'icon'>[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** Shows a "+ New category" chip at the end of the list. */
  onAddCustomPress?: () => void;
  label?: string;
  error?: string;
  disabled?: boolean;
}

/** Category chips that wrap onto as many rows as needed; the selected one fills with primary. */
export const CategorySelector: React.FC<CategorySelectorProps> = ({
  categories, selectedId, onSelect, onAddCustomPress, label, error, disabled,
}) => {
  const reduced = useReducedMotion();
  const { colors } = useTheme();
  return (
    <View className="mb-4">
      {label && <Text variant="overline" tone="muted" className="mb-2">{label}</Text>}
      <View className="flex-row flex-wrap gap-2">
        {categories.map((category) => (
          <Animated.View key={category.id} entering={reduced ? undefined : FadeIn} layout={reduced ? undefined : LinearTransition}>
            <Chip label={category.name} selected={category.id === selectedId} disabled={disabled}
              leading={<CategoryGlyph categoryId={category.id} icon={category.icon} size={16}
                color={category.id === selectedId ? colors.onPrimary : undefined} />}
              accessibilityLabel={`${category.name} category`} onPress={() => onSelect(category.id)} />
          </Animated.View>
        ))}
        {onAddCustomPress && <Chip label="+ New category" dashed disabled={disabled} onPress={onAddCustomPress} />}
      </View>
      {error && <Text variant="caption" tone="owe" accessibilityRole="alert" className="mt-1.5 ml-1">{error}</Text>}
    </View>
  );
};
