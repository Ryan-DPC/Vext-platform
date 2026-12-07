import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { colors } from './src/theme/colors';
import { LoginScreen } from './src/screens/LoginScreen';
import { RegisterScreen } from './src/screens/RegisterScreen';
import { VerifyEmailScreen } from './src/screens/VerifyEmailScreen';
import { QrAuthScreen } from './src/screens/QrAuthScreen';
import { SocialScreen } from './src/screens/SocialScreen';
import { ChatScreen, ChatTarget } from './src/screens/ChatScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { BottomTabBar, MobileTab } from './src/components/BottomTabBar';
import { apiClient } from './src/services/api';

type AuthRoute =
  | { name: 'login' }
  | { name: 'register' }
  | { name: 'verify'; email: string };

const MainNavigator: React.FC = () => {
  const { isLoading, isAuthenticated } = useAuth();
  const [authRoute, setAuthRoute] = useState<AuthRoute>({ name: 'login' });
  const [activeTab, setActiveTab] = useState<MobileTab>('qr');
  const [chatTarget, setChatTarget] = useState<ChatTarget | null>(null);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);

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

  if (isLoading) {
    return (
      <View style={styles.splash}>
        <Image source={require('./assets/logo.png')} style={styles.splashLogo} />
        <ActivityIndicator size="large" color={colors.pink} />
        <Text style={styles.splashText}>Chargement de VEXT Mobile...</Text>
      </View>
    );
  }

  if (!isAuthenticated) {
    if (authRoute.name === 'register') {
      return (
        <RegisterScreen
          onBackToLogin={() => setAuthRoute({ name: 'login' })}
          onRegistered={(email) => setAuthRoute({ name: 'verify', email })}
        />
      );
    }

    if (authRoute.name === 'verify') {
      return (
        <VerifyEmailScreen
          email={authRoute.email}
          onBackToLogin={() => setAuthRoute({ name: 'login' })}
        />
      );
    }

    return (
      <LoginScreen
        onGoRegister={() => setAuthRoute({ name: 'register' })}
        onRequireVerification={(email) => setAuthRoute({ name: 'verify', email })}
      />
    );
  }

  if (chatTarget) {
    return <ChatScreen target={chatTarget} onBack={() => setChatTarget(null)} />;
  }

  return (
    <View style={styles.shell}>
      <View style={styles.screenArea}>
        {activeTab === 'qr' ? (
          <QrAuthScreen />
        ) : activeTab === 'social' ? (
          <SocialScreen
            onOpenFriendChat={(friend) => setChatTarget({ type: 'friend', friend })}
            onOpenGroupChat={(group) => setChatTarget({ type: 'group', group })}
            onRequestsCountChange={setPendingRequestsCount}
          />
        ) : (
          <ProfileScreen />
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
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="light" />
        <MainNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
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
    fontWeight: '600'
  }
});
