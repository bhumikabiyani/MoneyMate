import React, { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { vars } from 'nativewind';
import { paletteVars, palettes, type ColorScheme, type Palette } from './tokens';

export type ThemePreference = 'system' | ColorScheme;

type ThemeValue = {
  scheme: ColorScheme;
  colors: Palette;
  preference: ThemePreference;
  setPreference(preference: ThemePreference): void;
};

/**
 * Dark mode switches on once every screen is on theme tokens; until then a dark
 * phone would mix themed components with screens that still paint fixed light colours.
 */
export const DARK_MODE_ENABLED = false;

/** Device-local display preference (not account data, not sensitive). */
const STORAGE_KEY = 'moneymate.themePreference';
const schemeVars = { light: vars(paletteVars(palettes.light)), dark: vars(paletteVars(palettes.dark)) };

const ThemeContext = createContext<ThemeValue>({
  scheme: 'light', colors: palettes.light, preference: 'system', setPreference: () => undefined,
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');

  useEffect(() => {
    let current = true;
    AsyncStorage.getItem(STORAGE_KEY).then((stored) => {
      if (current && (stored === 'light' || stored === 'dark' || stored === 'system')) setPreferenceState(stored);
    }).catch(() => undefined);
    return () => { current = false; };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    void AsyncStorage.setItem(STORAGE_KEY, next).catch(() => undefined);
  }, []);

  const wanted: ColorScheme = preference === 'system' ? (system === 'dark' ? 'dark' : 'light') : preference;
  const scheme: ColorScheme = DARK_MODE_ENABLED ? wanted : 'light';
  const value = useMemo(() => ({ scheme, colors: palettes[scheme], preference, setPreference }), [scheme, preference, setPreference]);

  return <ThemeContext.Provider value={value}>
    <View style={[{ flex: 1, backgroundColor: palettes[scheme].canvas }, schemeVars[scheme]]}>{children}</View>
  </ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

/**
 * Re-applies the theme variables. React Native modals render in a separate native
 * window, so a sheet's root view sets them again to be safe.
 */
export function ThemeScope({ children, style }: { children: ReactNode; style?: object }) {
  const { scheme } = useTheme();
  return <View style={[schemeVars[scheme], style]}>{children}</View>;
}
