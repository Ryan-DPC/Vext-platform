import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInputInstance,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { useAuth } from '../context/AuthContext';
import { PendingVerification } from '../types/vext';
import { ApiError } from '../services/api';
import { AuthField } from '../components/AuthField';

interface LoginScreenProps {
  onGoRegister: () => void;
  onRequireVerification: (pending: PendingVerification) => void;
}

type LoginField = 'identifier' | 'password';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onGoRegister,
  onRequireVerification
}) => {
  const insets = useSafeAreaInsets();
  const { login } = useAuth();
  const styles = useStyles();
  const { colors, t } = usePrefs();
  const passwordRef = useRef<TextInputInstance | null>(null);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<LoginField[]>([]);

  const clearFieldError = (field: LoginField) => {
    if (invalid.includes(field)) setInvalid((prev) => prev.filter((f) => f !== field));
  };

  const handleLogin = async () => {
    const missing: LoginField[] = [];
    if (!identifier.trim()) missing.push('identifier');
    if (!password) missing.push('password');
    if (missing.length) {
      setInvalid(missing);
      setError(t.login.missingFields);
      return;
    }

    setError('');
    setInvalid([]);
    setLoading(true);
    try {
      await login(identifier, password);
    } catch (err: any) {
      // The login route only answers 403 for an unverified e-mail; older servers drop the
      // requiresVerification flag, so the status alone is enough.
      if ((err instanceof ApiError || err?.name === 'ApiError') && (err.requiresVerification || err.status === 403)) {
        const email = err.email || (identifier.includes('@') ? identifier.trim() : '');
        // Newer servers hand this device a secret to wait for the e-mail link; older ones only
        // return the address.
        if (email || (err.verificationId && err.pollSecret)) {
          onRequireVerification({ email, verificationId: err.verificationId, pollSecret: err.pollSecret });
          return;
        }
        // Nothing to wait on: ask to confirm from the e-mail, then sign in again.
        setInvalid(['identifier']);
        setError(t.login.verifyWithEmail);
        return;
      }
      setError(err?.message || t.login.failed);
    } finally {
      setLoading(false);
    }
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
          <Text style={styles.title}>VEXT</Text>
          <Text style={styles.subtitle}>
            {t.login.subtitle}
          </Text>
        </View>

        <View style={styles.card}>
          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <AuthField
            label={t.login.identifier}
            icon="person-outline"
            invalid={invalid.includes('identifier')}
            value={identifier}
            onChangeText={(t) => {
              setIdentifier(t);
              clearFieldError('identifier');
            }}
            placeholder={t.login.identifierPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="username"
            autoComplete="username"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />

          <AuthField
            ref={passwordRef}
            label={t.login.password}
            icon="lock-closed-outline"
            invalid={invalid.includes('password')}
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              clearFieldError('password');
            }}
            placeholder="••••••••"
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            textContentType="password"
            autoComplete="current-password"
            returnKeyType="go"
            onSubmitEditing={handleLogin}
            trailing={
              <TouchableOpacity
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={8}
                accessibilityLabel={showPassword ? t.login.hidePassword : t.login.showPassword}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            }
          />

          <TouchableOpacity
            style={[styles.btnPrimary, loading && styles.btnDisabled]}
            onPress={handleLogin}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color={colors.onAccent} />
            ) : (
              <Text style={styles.btnPrimaryText}>{t.login.submit}</Text>
            )}
          </TouchableOpacity>

          <View style={styles.footerRow}>
            <Text style={styles.footerText}>{t.login.newHere}</Text>
            <TouchableOpacity onPress={onGoRegister}>
              <Text style={styles.footerLink}>{t.login.createAccount}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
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
    fontFamily: fonts.bold,
    color: colors.textPrimary,
    letterSpacing: 0.2
  },
  subtitle: {
    marginTop: 6,
    fontFamily: fonts.regular,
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
    backgroundColor: colors.redSoft,
    borderWidth: 1,
    borderColor: colors.redBorder,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14
  },
  errorText: {
    flex: 1,
    color: colors.red,
    fontFamily: fonts.regular,
    fontSize: 13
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
    color: colors.onAccent,
    fontFamily: fonts.bold,
    fontSize: 16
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
    fontFamily: fonts.regular,
    fontSize: 13
  },
  footerLink: {
    color: colors.cyan,
    fontFamily: fonts.semiBold,
    fontSize: 13
  }
})
);
