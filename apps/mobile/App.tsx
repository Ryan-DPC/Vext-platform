import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { Camera } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import {
  createThemedStyles,
  PreferencesProvider,
  usePrefs
} from './src/context/PreferencesContext';
import { lightColors } from './src/theme/colors';
import { fontAssets, fonts } from './src/theme/typography';
import { LoginScreen } from './src/screens/LoginScreen';
import { RegisterScreen } from './src/screens/RegisterScreen';
import { VerifyEmailScreen } from './src/screens/VerifyEmailScreen';
import { QrAuthScreen } from './src/screens/QrAuthScreen';
import { SocialScreen, SocialTab } from './src/screens/SocialScreen';
import { ChatScreen, ChatTarget } from './src/screens/ChatScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { BottomTabBar, MobileTab } from './src/components/BottomTabBar';
import { AppHeader } from './src/components/AppHeader';
import { apiClient } from './src/services/api';
import { PendingVerification } from './src/types/vext';
import {
  PushData,
  registerForPushNotifications,
  subscribeToNotificationTaps
} from './src/services/notifications';

// Keep the native splash (logo on lavender) up until fonts, preferences and the
// session are loaded, so startup goes straight from splash to the right screen.
void SplashScreen.preventAutoHideAsync().catch(() => {});

type AuthRoute =
  | { name: 'login' }
  | { name: 'register' }
  | { name: 'verify'; pending: PendingVerification };

const MainNavigator: React.FC = () => {
  const { isLoading, isAuthenticated } = useAuth();
  const styles = useStyles();
  const { colors, t, language } = usePrefs();
  const [authRoute, setAuthRoute] = useState<AuthRoute>({ name: 'login' });
  const [activeTab, setActiveTab] = useState<MobileTab>('social');
  const [chatTarget, setChatTarget] = useState<ChatTarget | null>(null);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [socialFocus, setSocialFocus] = useState<SocialTab | null>(null);
  const clearSocialFocus = useCallback(() => setSocialFocus(null), []);

  useEffect(() => {
    void (async () => {
      try {
        const current = await Camera.getCameraPermissionsAsync();
        if (current.status === 'undetermined') {
          await Camera.requestCameraPermissionsAsync();
        }
      } catch {
        // Ignore on unsupported platforms (e.g. web)
      }
    })();
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setChatTarget(null);
      setPendingRequestsCount(0);
      return;
    }
    void apiClient
      .getFriendRequests()
      .then((reqs) => setPendingRequestsCount(reqs.length))
      .catch(() => {});
  }, [isAuthenticated]);

  // Push notifications: register this phone once signed in (again if the language changes,
  // so the server writes notifications in the right language).
  useEffect(() => {
    if (!isAuthenticated) return;
    void registerForPushNotifications(language);
  }, [isAuthenticated, language]);

  // Tapping a notification opens the matching screen. Taps that arrive before the session
  // is restored wait in pendingPush until the user is authenticated.
  const [pendingPush, setPendingPush] = useState<Partial<PushData> | null>(null);
  useEffect(() => subscribeToNotificationTaps(setPendingPush), []);
  useEffect(() => {
    if (!isAuthenticated || !pendingPush) return;
    const data = pendingPush;
    setPendingPush(null);

    if (data.type === 'chat' && 'userId' in data && data.userId) {
      setChatTarget({
        type: 'friend',
        friend: { id: data.userId, username: data.username || '', status: 'offline' }
      });
      // Refresh with the full friend profile (avatar, presence) when available.
      void apiClient
        .getFriends()
        .then((friends) => {
          const friend = friends.find((f) => f.id === data.userId);
          if (friend) setChatTarget((cur) => (cur?.type === 'friend' && cur.friend.id === friend.id ? { type: 'friend', friend } : cur));
        })
        .catch(() => {});
    } else if (data.type === 'group' && 'groupId' in data && data.groupId) {
      void apiClient
        .getMyGroups()
        .then((groups) => {
          const group = groups.find((g) => g.id === data.groupId);
          if (group) setChatTarget({ type: 'group', group });
          else setActiveTab('social');
        })
        .catch(() => setActiveTab('social'));
    } else if (data.type === 'friend-request' || data.type === 'friend-accepted') {
      setChatTarget(null);
      setActiveTab('social');
      setSocialFocus(data.type === 'friend-request' ? 'requests' : 'friends');
    }
  }, [isAuthenticated, pendingPush]);

  useEffect(() => {
    if (!isLoading) void SplashScreen.hideAsync().catch(() => {});
  }, [isLoading]);

  if (isLoading) {
    return (
      <View style={styles.splash}>
        <Image source={require('./assets/logo.png')} style={styles.splashLogo} />
        <ActivityIndicator size="large" color={colors.pink} />
        <Text style={styles.splashText}>{t.app.loading}</Text>
      </View>
    );
  }

  if (!isAuthenticated) {
    if (authRoute.name === 'register') {
      return (
        <RegisterScreen
          onBackToLogin={() => setAuthRoute({ name: 'login' })}
          onRegistered={(pending) => setAuthRoute({ name: 'verify', pending })}
        />
      );
    }

    if (authRoute.name === 'verify') {
      return (
        <VerifyEmailScreen
          pending={authRoute.pending}
          onBackToLogin={() => setAuthRoute({ name: 'login' })}
        />
      );
    }

    return (
      <LoginScreen
        onGoRegister={() => setAuthRoute({ name: 'register' })}
        onRequireVerification={(pending) => setAuthRoute({ name: 'verify', pending })}
      />
    );
  }

  if (chatTarget) {
    return <ChatScreen target={chatTarget} onBack={() => setChatTarget(null)} />;
  }

  return (
    <View style={styles.shell}>
      <AppHeader />
      <View style={styles.screenArea}>
        {activeTab === 'social' ? (
          <SocialScreen
            onOpenFriendChat={(friend) => setChatTarget({ type: 'friend', friend })}
            onOpenGroupChat={(group) => setChatTarget({ type: 'group', group })}
            onRequestsCountChange={setPendingRequestsCount}
            focusTab={socialFocus}
            onFocusHandled={clearSocialFocus}
          />
        ) : activeTab === 'auth' ? (
          <QrAuthScreen />
        ) : (
          <SettingsScreen />
        )}
      </View>
      <BottomTabBar
        activeTab={activeTab}
        onSelect={setActiveTab}
        pendingRequestsCount={pendingRequestsCount}
      />
    </View>
  );
};

export default function App() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);

  if (!fontsLoaded && !fontError) {
    return <View style={fontGateStyle} />;
  }

  return (
    <SafeAreaProvider>
      <PreferencesProvider>
        <AuthProvider>
          <ThemedStatusBar />
          <MainNavigator />
        </AuthProvider>
      </PreferencesProvider>
    </SafeAreaProvider>
  );
}

const ThemedStatusBar: React.FC = () => {
  const { theme } = usePrefs();
  return <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />;
};

const fontGateStyle = { flex: 1, backgroundColor: lightColors.bgPrimary };

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  shell: {
    flex: 1,
    backgroundColor: colors.bgPrimary
  },
  screenArea: {
    flex: 1
  },
  splash: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16
  },
  splashLogo: {
    width: 78,
    height: 78,
    borderRadius: 20
  },
  splashText: {
    color: colors.textSecondary,
    fontSize: 14,
    fontFamily: fonts.medium
  }
})
);
