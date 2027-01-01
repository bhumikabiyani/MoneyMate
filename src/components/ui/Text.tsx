import React from 'react';
import { Text as RNText, type TextProps } from 'react-native';
import { fontFamily, maxFontScale, typeScale, type TextVariant } from '../../theme/tokens';

export type TextTone = 'ink' | 'muted' | 'faint' | 'primary' | 'onPrimary' | 'owed' | 'owe' | 'gold' | 'hero' | 'heroMuted';

const toneClass: Record<TextTone, string> = {
  ink: 'text-ink', muted: 'text-muted', faint: 'text-faint', primary: 'text-primary', onPrimary: 'text-on-primary',
  owed: 'text-owed', owe: 'text-owe', gold: 'text-gold-ink', hero: 'text-hero-ink', heroMuted: 'text-hero-muted',
};

/**
 * Text in the type scale (src/theme/tokens.ts). Amounts use tabular numerals so
 * columns of money line up and count-ups don't jitter.
 */
export function Text({ variant = 'body', tone = 'ink', weight, numeric, className = '', style, ...props }: TextProps & {
  variant?: TextVariant; tone?: TextTone; weight?: keyof typeof fontFamily; numeric?: boolean; className?: string;
}) {
  const type = typeScale[variant];
  const tabular = numeric ?? variant.startsWith('amount');
  return <RNText maxFontSizeMultiplier={maxFontScale} {...props} className={`${toneClass[tone]} ${className}`}
    style={[{
      fontFamily: fontFamily[weight ?? type.family], fontSize: type.fontSize, lineHeight: type.lineHeight,
      letterSpacing: type.letterSpacing, textTransform: type.uppercase ? 'uppercase' : undefined,
      fontVariant: tabular ? ['tabular-nums'] : undefined,
    }, style]} />;
}
