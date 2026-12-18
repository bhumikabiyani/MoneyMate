// Design tokens (src/theme/tokens.ts): CSS defaults stay in step, text colours meet WCAG AA.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { palettes, paletteVars } from '../src/theme/tokens.ts';

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('theme tokens', () => {
  test('global.css light defaults match the light palette', () => {
    const css = readFileSync(new URL('../global.css', import.meta.url), 'utf8');
    for (const [name, value] of Object.entries(paletteVars(palettes.light))) {
      assert.ok(css.includes(`${name}: ${value};`), `${name} in global.css`);
    }
  });

  for (const [scheme, p] of Object.entries(palettes)) {
    test(`${scheme}: text pairs reach 4.5:1`, () => {
      const pairs = [
        ['ink', 'canvas'], ['ink', 'surface'], ['ink', 'raised'], ['muted', 'canvas'], ['muted', 'surface'],
        ['primary', 'surface'], ['onPrimary', 'primary'], ['onPrimarySoft', 'primarySoft'], ['onGoldSoft', 'goldSoft'],
        ['owed', 'surface'], ['owe', 'surface'], ['owe', 'canvas'], ['onHero', 'hero'], ['heroMuted', 'hero'],
      ];
      for (const [fg, bg] of pairs) {
        const ratio = contrast(p[fg], p[bg]);
        assert.ok(ratio >= 4.5, `${scheme} ${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
      }
    });
  }
});
