import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../services/api';
import { DEFAULT_API_URL } from '../utils/qrAuth';

interface LoginScreenProps {
  onGoRegister: () => void;
  onRequireVerification: (email: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onGoRegister,
  onRequireVerification
}) => {
  const insets = useSafeAreaInsets();
  const { login, serverUrl, updateServerUrl } = useAuth();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverDraft, setServerDraft] = useState(serverUrl);
  const [serverSavedMsg, setServerSavedMsg] = useState('');

  const handleLogin = async () => {
    if (!identifier.trim() || !password) {
      setError('Veuillez remplir votre identifiant et mot de passe.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      await login(identifier, password);
    } catch (err: any) {
      if (err instanceof ApiError && err.requiresVerification) {
        onRequireVerification(err.email || identifier.trim());
        return;
      }
      setError(err?.message || 'Échec de connexion.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveServer = async (targetUrl?: string) => {
    const saved = await updateServerUrl(targetUrl ?? serverDraft);
    setServerDraft(saved);
    setServerSavedMsg(`Serveur actif : ${saved}`);
    setTimeout(() => setServerSavedMsg(''), 2500);
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: Math.max(insets.top + 24, 44), paddingBottom: insets.bottom + 24 }
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Image source={require('../../assets/logo.png')} style={styles.logo} />
          <Text style={styles.title}>VEXT MOBILE</Text>
          <Text style={styles.subtitle}>
            Connectez-vous pour gérer vos accès QR, votre code 3 - 3 et vos amis.
          </Text>
        </View>

        <View style={styles.card}>
          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Identifiant ou E-mail</Text>
          <View style={styles.inputWrap}>
            <Ionicons name="person-outline" size={18} color={colors.textSecondary} />
            <TextInput
              value={identifier}
              onChangeText={setIdentifier}
              placeholder="Pseudo#1234 ou email@vext.io"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
          </View>

          <Text style={styles.label}>Mot de passe</Text>
          <View style={styles.inputWrap}>
            <Ionicons name="lock-closed-outline" size={18} color={colors.textSecondary} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor={colors.textMuted}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              style={styles.input}
              onSubmitEditing={handleLogin}
            />
            <TouchableOpacity onPress={() => setShowPassword((prev) => !prev)} hitSlop={8}>
              <Ionicons
                name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                size={20}
                color={colors.textSecondary}
              />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.btnPrimary, loading && styles.btnDisabled]}
            onPress={handleLogin}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.btnPrimaryText}>SE CONNECTER</Text>
            )}
          </TouchableOpacity>

          <View style={styles.footerRow}>
            <Text style={styles.footerText}>Nouveau sur VEXT ? </Text>
            <TouchableOpacity onPress={onGoRegister}>
              <Text style={styles.footerLink}>Créer un compte</Text>
            </TouchableOpacity>
          </View>
        </View>

        <TouchableOpacity
          style={styles.serverToggle}
          onPress={() => setShowServerConfig((prev) => !prev)}
        >
          <Ionicons name="server-outline" size={16} color={colors.cyan} />
          <Text style={styles.serverToggleText}>
            {showServerConfig ? 'Masquer la config serveur' : 'Configurer le serveur API'}
          </Text>
        </TouchableOpacity>

        {showServerConfig ? (
          <View style={styles.serverCard}>
            <Text style={styles.serverHint}>URL du backend VEXT (sans /api)</Text>
            <TextInput
              value={serverDraft}
              onChangeText={setServerDraft}
              placeholder={DEFAULT_API_URL}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.serverInput}
            />
            <View style={styles.serverActions}>
              <TouchableOpacity style={styles.btnServerSecondary} onPress={() => handleSaveServer(DEFAULT_API_URL)}>
                <Text style={styles.btnServerSecondaryText}>VPS Défaut</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnServerPrimary} onPress={() => handleSaveServer()}>
                <Text style={styles.btnServerPrimaryText}>Appliquer</Text>
              </TouchableOpacity>
            </View>
            {serverSavedMsg ? <Text style={styles.savedMsg}>{serverSavedMsg}</Text> : null}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.bgPrimary
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: 22,
    justifyContent: 'center'
  },
  header: {
    alignItems: 'center',
    marginBottom: 26
  },
  logo: {
    width: 78,
    height: 78,
    borderRadius: 20,
    marginBottom: 14
  },
  title: {
    fontSize: 26,
    fontWeight: '900',
    color: colors.textPrimary,
    letterSpacing: 1.5
  },
  subtitle: {
    marginTop: 6,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 71, 87, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 71, 87, 0.3)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14
  },
  errorText: {
    flex: 1,
    color: colors.red,
    fontSize: 13
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 6,
    marginTop: 6
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 50,
    marginBottom: 10
  },
  input: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15
  },
  btnPrimary: {
    marginTop: 10,
    backgroundColor: colors.pink,
    borderRadius: 14,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnPrimaryText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 15,
    letterSpacing: 1
  },
  btnDisabled: {
    opacity: 0.65
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 18
  },
  footerText: {
    color: colors.textSecondary,
    fontSize: 13
  },
  footerLink: {
    color: colors.cyan,
    fontWeight: '700',
    fontSize: 13
  },
  serverToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 18,
    paddingVertical: 8
  },
  serverToggleText: {
    color: colors.cyan,
    fontSize: 13,
    fontWeight: '600'
  },
  serverCard: {
    marginTop: 8,
    backgroundColor: colors.bgCard,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderCyan,
    padding: 14
  },
  serverHint: {
    color: colors.textSecondary,
    fontSize: 12,
    marginBottom: 8
  },
  serverInput: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.textPrimary,
    fontSize: 13,
    marginBottom: 10
  },
  serverActions: {
    flexDirection: 'row',
    gap: 10
  },
  btnServerSecondary: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center'
  },
  btnServerSecondaryText: {
    color: colors.textSecondary,
    fontWeight: '700',
    fontSize: 12
  },
  btnServerPrimary: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(122, 252, 255, 0.16)',
    borderWidth: 1,
    borderColor: colors.borderCyan,
    alignItems: 'center'
  },
  btnServerPrimaryText: {
    color: colors.cyan,
    fontWeight: '700',
    fontSize: 12
  },
  savedMsg: {
    marginTop: 8,
    color: colors.green,
    fontSize: 12,
    textAlign: 'center'
  }
});
