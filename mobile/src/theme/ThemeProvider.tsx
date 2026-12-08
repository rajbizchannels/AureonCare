import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';
import { prefs } from '@/lib/storage';
import { palettes, tints, type Palette, type Scheme, type Tint } from './tokens';
import { parsePreference, resolveScheme, type ThemePreference } from './scheme';

/**
 * Light, dark, or whatever the device is set to.
 *
 * The person's choice (More → Appearance) is kept in preferences; "System"
 * is the default and follows `useColorScheme()`, so the app changes with the
 * phone's own schedule. A fixed choice is also pushed to the native
 * Appearance override, so alerts, the keyboard and other system UI match
 * the app rather than the phone.
 */

export interface Theme {
  colors: Palette;
  tint: Tint;
  scheme: Scheme;
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
}

const fallback: Theme = {
  colors: palettes.dark,
  tint: tints.dark,
  scheme: 'dark',
  preference: 'system',
  setPreference: () => undefined,
};

const ThemeContext = createContext<Theme>(fallback);

const applyNativeOverride = (preference: ThemePreference): void => {
  if (Platform.OS === 'web' || typeof Appearance.setColorScheme !== 'function') return;
  try {
    Appearance.setColorScheme(preference === 'system' ? null : preference);
  } catch {
    // An override is a nicety; the app's own colours do not depend on it.
  }
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void prefs.get('appearance').then((raw) => {
      if (!alive) return;
      const stored = parsePreference(raw);
      applyNativeOverride(stored);
      setPreferenceState(stored);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    applyNativeOverride(next);
    setPreferenceState(next);
    void prefs.set('appearance', next === 'system' ? null : next);
  }, []);

  const scheme = resolveScheme(preference, system);
  const value = useMemo<Theme>(
    () => ({ colors: palettes[scheme], tint: tints[scheme], scheme, preference, setPreference }),
    [scheme, preference, setPreference]
  );

  // A stored "Light" on a dark phone would otherwise flash dark for a frame.
  if (!loaded) return null;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = (): Theme => useContext(ThemeContext);

/**
 * Styles that follow the scheme, built at most once per scheme.
 *
 *   const useStyles = makeStyles((c, t) => StyleSheet.create({
 *     title: { color: c.text },
 *   }));
 *   // in the component:
 *   const styles = useStyles();
 *
 * The factory runs lazily and its result is cached per scheme at module
 * level, so a screen pays for `StyleSheet.create` once per scheme, not per
 * render, and every instance shares the same style objects.
 */
export function makeStyles<T>(factory: (colors: Palette, tint: Tint, scheme: Scheme) => T): () => T {
  const cache: Partial<Record<Scheme, T>> = {};
  return function useStyles(): T {
    const { scheme } = useContext(ThemeContext);
    let styles = cache[scheme];
    if (styles === undefined) {
      styles = factory(palettes[scheme], tints[scheme], scheme);
      cache[scheme] = styles;
    }
    return styles;
  };
}
