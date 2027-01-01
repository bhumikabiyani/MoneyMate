import React from 'react';
import { View } from 'react-native';
import { Text } from './ui/Text';

interface AvatarProps {
  emoji?: string;
  name?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const sizes = { sm: 40, md: 56, lg: 80, xl: 112 } as const;

// Three soft fills from the palette, picked by name so a person keeps their colour.
const fills = [
  { bg: 'bg-primary-soft', tone: 'primary' as const },
  { bg: 'bg-gold-soft', tone: 'gold' as const },
  { bg: 'bg-raised', tone: 'ink' as const },
];

export const Avatar: React.FC<AvatarProps> = ({ emoji, name, size = 'md', className = '' }) => {
  const px = sizes[size];
  const box = { width: px, height: px, borderRadius: px / 2 };
  if (emoji) {
    return <View style={box} className={`bg-raised items-center justify-center ${className}`}>
      <Text style={{ fontSize: px * 0.48, lineHeight: px * 0.62, includeFontPadding: false }}>{emoji}</Text>
    </View>;
  }
  const initials = name ? name.split(' ').map((part) => part[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() : '?';
  let hash = 0;
  for (const char of name ?? '?') hash = (hash * 31 + char.charCodeAt(0)) | 0;
  const fill = fills[Math.abs(hash) % fills.length];
  return <View style={box} className={`${fill.bg} items-center justify-center ${className}`}>
    <Text tone={fill.tone} weight="extrabold" style={{ fontSize: px * 0.36, lineHeight: px * 0.46 }}>{initials}</Text>
  </View>;
};
