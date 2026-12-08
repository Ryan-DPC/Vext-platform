import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { VextUser } from '../types/vext';
import { apiClient } from '../services/api';
import { mobileSocket } from '../services/socket';
import { mobileStorage } from '../services/storage';
import { DEFAULT_API_URL } from '../utils/qrAuth';
import { unregisterPushNotifications } from '../services/notifications';

interface AuthContextValue {
  user: VextUser | null;
  token: string | null;
  serverUrl: string;
  isLoading: boolean;
  isAuthenticated: boolean;
  wsConnected: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: {
    username: string;
    tag: string;
    email: string;
    password: string;
  }) => Promise<{ requiresVerification: boolean; email: string; message: string }>;
  verifyEmail: (email: string, code: string) => Promise<void>;
  resendVerificationCode: (email: string) => Promise<string>;
  refreshProfile: () => Promise<void>;
  updateServerUrl: (url: string) => Promise<string>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<VextUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState<string>(DEFAULT_API_URL);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  const logout = useCallback(async () => {
    // Detach this phone first, while the API still has the auth token.
    await unregisterPushNotifications();
    mobileSocket.disconnect();
    apiClient.setToken(null);
    setToken(null);
    setUser(null);
    await mobileStorage.clearToken();
  }, []);

  useEffect(() => {
    const unsubscribeWs = mobileSocket.onConnectionChange((connected) => {
      setWsConnected(connected);
    });
    apiClient.setUnauthorizedHandler(() => {
      void logout();
    });
    return () => {
      unsubscribeWs();
      apiClient.setUnauthorizedHandler(null);
    };
  }, [logout]);

  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      try {
        setServerUrl(DEFAULT_API_URL);
        apiClient.setBaseUrl(DEFAULT_API_URL);

        const storedToken = await mobileStorage.getToken();
        if (!storedToken || cancelled) return;

        apiClient.setToken(storedToken);
        const profile = await apiClient.getMe();
        if (cancelled) return;

        setToken(storedToken);
        setUser(profile);
        mobileSocket.connect(DEFAULT_API_URL, storedToken);
      } catch {
        if (!cancelled) {
          apiClient.setToken(null);
          await mobileStorage.clearToken();
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const establishSession = useCallback(
    async (newToken: string, initialUser: VextUser) => {
      await mobileStorage.setToken(newToken);
      apiClient.setToken(newToken);
      setToken(newToken);
      setUser(initialUser);
      mobileSocket.connect(apiClient.getBaseUrl(), newToken);

      try {
        const fullProfile = await apiClient.getMe();
        setUser(fullProfile);
      } catch {
        // Keep initial user payload from login/verify response
      }
    },
    []
  );

  const login = useCallback(
    async (identifier: string, password: string) => {
      const res = await apiClient.login(identifier, password);
      await establishSession(res.token, res.user);
    },
    [establishSession]
  );

  const register = useCallback(
    async (input: { username: string; tag: string; email: string; password: string }) => {
      return await apiClient.register(input);
    },
    []
  );

  const verifyEmail = useCallback(
    async (email: string, code: string) => {
      const res = await apiClient.verifyCode(email, code);
      await establishSession(res.token, res.user);
    },
    [establishSession]
  );

  const resendVerificationCode = useCallback(async (email: string) => {
    const res = await apiClient.resendCode(email);
    return res.message;
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    const profile = await apiClient.getMe();
    setUser(profile);
  }, [token]);

  const updateServerUrl = useCallback(
    async (url: string) => {
      const normalized = await mobileStorage.setServerUrl(url);
      setServerUrl(normalized);
      apiClient.setBaseUrl(normalized);
      if (token) {
        mobileSocket.connect(normalized, token);
      }
      return normalized;
    },
    [token]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        serverUrl,
        isLoading,
        isAuthenticated: Boolean(token && user),
        wsConnected,
        login,
        register,
        verifyEmail,
        resendVerificationCode,
        refreshProfile,
        updateServerUrl,
        logout
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
