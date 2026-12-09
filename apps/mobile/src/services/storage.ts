import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { DEFAULT_API_URL, normalizeServerUrl } from '../utils/qrAuth';

const TOKEN_KEY = 'vext_mobile_auth_token';
const SERVER_URL_KEY = 'vext_mobile_server_url';
const THEME_KEY = 'vext_mobile_theme';
const LANGUAGE_KEY = 'vext_mobile_language';

async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // ignore storage errors on web
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function removeItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors on web
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export const mobileStorage = {
  getToken: () => getItem(TOKEN_KEY),
  setToken: (token: string) => setItem(TOKEN_KEY, token),
  clearToken: () => removeItem(TOKEN_KEY),

  getTheme: () => getItem(THEME_KEY),
  setTheme: (theme: string) => setItem(THEME_KEY, theme),
  getLanguage: () => getItem(LANGUAGE_KEY),
  setLanguage: (language: string) => setItem(LANGUAGE_KEY, language),

  async getServerUrl(): Promise<string> {
    const stored = await getItem(SERVER_URL_KEY);
    if (stored) return normalizeServerUrl(stored);
    const envUrl = typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_API_URL : undefined;
    return normalizeServerUrl(envUrl || DEFAULT_API_URL);
  },

  async setServerUrl(url: string): Promise<string> {
    const normalized = normalizeServerUrl(url);
    await setItem(SERVER_URL_KEY, normalized);
    return normalized;
  }
};
