import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { PendingVerification, VerificationStatus, VextUser } from '../types/vext';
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
  }) => Promise<PendingVerification>;
  /** Checks the e-mail link; signs this device in (once) when it was clicked. */
  checkVerification: (pending: PendingVerification) => Promise<VerificationStatus>;
  resendVerificationLink: (email: string) => Promise<{ message: string; alreadyVerified: boolean }>;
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
    await apiClient.logout();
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
    apiClient.setSessionRenewedHandler((renewedToken, renewedRefreshToken) => {
      setToken(renewedToken);
      void mobileStorage.setSession(renewedToken, renewedRefreshToken);
    });
    mobileSocket.setTokenProvider(() => apiClient.getFreshToken());
    return () => {
      unsubscribeWs();
      apiClient.setUnauthorizedHandler(null);
      apiClient.setSessionRenewedHandler(null);
      mobileSocket.setTokenProvider(null);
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

        apiClient.setSession(storedToken, await mobileStorage.getRefreshToken());
        // Retry briefly on network errors (e.g. Wi-Fi still waking up); a 401 fails at once.
        let profile: VextUser | null = null;
        for (let attempt = 0; attempt < 3 && !profile; attempt++) {
          try {
            profile = await apiClient.getMe();
          } catch (err: any) {
            if (err?.status === 401 || attempt === 2 || cancelled) throw err;
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
        }
        if (cancelled || !profile) return;

        // getMe may have renewed the access token: connect with the current one.
        const currentToken = (await apiClient.getFreshToken()) ?? storedToken;
        setToken(currentToken);
        setUser(profile);
        mobileSocket.connect(DEFAULT_API_URL, currentToken);
      } catch (err: any) {
        // Only forget the session when the server rejects it; a network error at launch
        // (no connection, server restarting) must not log the user out.
        if (!cancelled && err?.status === 401) {
          apiClient.setSession(null, null);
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
    async (newToken: string, initialUser: VextUser, refreshToken?: string) => {
      await mobileStorage.setSession(newToken, refreshToken ?? null);
      apiClient.setSession(newToken, refreshToken ?? null);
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
      await establishSession(res.token, res.user, res.refreshToken);
    },
    [establishSession]
  );

  const register = useCallback(
    async (input: { username: string; tag: string; email: string; password: string }) => {
      const res = await apiClient.register(input);
      return {
        email: res.email || input.email.trim().toLowerCase(),
        verificationId: res.verificationId,
        pollSecret: res.pollSecret
      };
    },
    []
  );

  const checkVerification = useCallback(
    async (pending: PendingVerification): Promise<VerificationStatus> => {
      if (!pending.verificationId || !pending.pollSecret) return 'invalid';
      const res = await apiClient.verificationStatus(pending.verificationId, pending.pollSecret);
      if (res.status === 'verified' && res.token && res.user) {
        await establishSession(res.token, res.user, res.refreshToken);
      }
      return res.status;
    },
    [establishSession]
  );

  const resendVerificationLink = useCallback(async (email: string) => {
    const res = await apiClient.resendVerificationLink(email);
    return { message: res.message, alreadyVerified: Boolean(res.alreadyVerified) };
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

  // Memoized so consumers (including the login screen) only re-render when auth state
  // actually changes, not on every provider render.
  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      serverUrl,
      isLoading,
      isAuthenticated: Boolean(token && user),
      wsConnected,
      login,
      register,
      checkVerification,
      resendVerificationLink,
      refreshProfile,
      updateServerUrl,
      logout
    }),
    [
      user,
      token,
      serverUrl,
      isLoading,
      wsConnected,
      login,
      register,
      checkVerification,
      resendVerificationLink,
      refreshProfile,
      updateServerUrl,
      logout
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
