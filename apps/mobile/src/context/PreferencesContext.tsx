import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance } from 'react-native';
import { darkColors, lightColors, Palette } from '../theme/colors';
import { Language, strings, Strings } from '../i18n/strings';
import { mobileStorage } from '../services/storage';

export type ThemeMode = 'dark' | 'light';

interface PreferencesValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  colors: Palette;
  language: Language;
  setLanguage: (language: Language) => void;
  t: Strings;
}

const palettes: Record<ThemeMode, Palette> = { dark: darkColors, light: lightColors };

// Used until the user picks something in Settings; their choice is then
// saved on the device and restored on every launch.
const DEFAULT_THEME: ThemeMode = 'light';
const DEFAULT_LANGUAGE: Language = 'en';

const PreferencesContext = createContext<PreferencesValue | null>(null);

export const PreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(DEFAULT_THEME);
  const [language, setLanguageState] = useState<Language>(DEFAULT_LANGUAGE);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [storedTheme, storedLanguage] = await Promise.all([
          mobileStorage.getTheme(),
          mobileStorage.getLanguage()
        ]);
        if (cancelled) return;
        if (storedTheme === 'dark' || storedTheme === 'light') setThemeState(storedTheme);
        if (storedLanguage === 'fr' || storedLanguage === 'en') setLanguageState(storedLanguage);
      } catch {
        // Storage unavailable: keep defaults rather than blocking the app.
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Native chrome (keyboard, alerts, pickers) follows the chosen theme.
  useEffect(() => {
    try {
      Appearance.setColorScheme(theme);
    } catch {
      // Not supported on every platform
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    void mobileStorage.setTheme(next);
  }, []);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    void mobileStorage.setLanguage(next);
  }, []);

  const value = useMemo<PreferencesValue>(
    () => ({
      theme,
      setTheme,
      colors: palettes[theme],
      language,
      setLanguage,
      t: strings[language]
    }),
    [theme, setTheme, language, setLanguage]
  );

  // Avoid a theme flash on launch while stored preferences load.
  if (!ready) return null;

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
};

export function usePrefs(): PreferencesValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePrefs must be used inside a PreferencesProvider');
  }
  return ctx;
}

/**
 * Builds a hook returning styles for the active palette. Styles are computed
 * once per palette and cached, so switching theme only costs one rebuild.
 */
export function createThemedStyles<T>(factory: (colors: Palette) => T): () => T {
  const cache = new Map<Palette, T>();
  return function useThemedStyles() {
    const { colors } = usePrefs();
    let styles = cache.get(colors);
    if (!styles) {
      styles = factory(colors);
      cache.set(colors, styles);
    }
    return styles;
  };
}
