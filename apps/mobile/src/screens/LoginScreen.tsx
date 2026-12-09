import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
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

// Decoded once at module load instead of on every render.
const LOGO_SOURCE = require('../../assets/logo.png');

// Delay before signing in after an AutoFill, so iOS can finish filling both fields.
const AUTOFILL_SUBMIT_DELAY_MS = 150;

export const LoginScreen: React.FC<LoginScreenProps> = React.memo(({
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

  // Latest values mirrored in refs so the submit handler stays stable and an AutoFill
  // submit scheduled from a change event never reads a stale render's state.
  const identifierValueRef = useRef('');
  const passwordValueRef = useRef('');
  const submittingRef = useRef(false);
  const autoSubmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (autoSubmitTimerRef.current) clearTimeout(autoSubmitTimerRef.current);
    },
    []
  );

  // Returning the same array when nothing changes lets React bail out of the update,
  // so typing never schedules an extra render for the error state.
  const clearFieldError = useCallback((field: LoginField) => {
    setInvalid((prev) => (prev.includes(field) ? prev.filter((f) => f !== field) : prev));
  }, []);

  const handleLogin = useCallback(async () => {
    if (submittingRef.current) return;
    if (autoSubmitTimerRef.current) {
      clearTimeout(autoSubmitTimerRef.current);
      autoSubmitTimerRef.current = null;
    }

    const currentIdentifier = identifierValueRef.current;
    const currentPassword = passwordValueRef.current;

    const missing: LoginField[] = [];
    if (!currentIdentifier.trim()) missing.push('identifier');
    if (!currentPassword) missing.push('password');
    if (missing.length) {
      setInvalid(missing);
      setError(t.login.missingFields);
      return;
    }

    submittingRef.current = true;
    // Close the keyboard before the screen can unmount on success, so no keyboard
    // transition is still running when the signed-in screens mount.
    Keyboard.dismiss();
    setError('');
    setInvalid([]);
    setLoading(true);
    try {
      await login(currentIdentifier, currentPassword);
    } catch (err: any) {
      // The login route only answers 403 for an unverified e-mail; older servers drop the
      // requiresVerification flag, so the status alone is enough.
      if ((err instanceof ApiError || err?.name === 'ApiError') && (err.requiresVerification || err.status === 403)) {
        const email = err.email || (currentIdentifier.includes('@') ? currentIdentifier.trim() : '');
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
      submittingRef.current = false;
      setLoading(false);
    }
  }, [login, onRequireVerification, t]);

  const handleIdentifierChange = useCallback(
    (value: string) => {
      identifierValueRef.current = value;
      setIdentifier(value);
      clearFieldError('identifier');
    },
    [clearFieldError]
  );

  const handlePasswordChange = useCallback(
    (value: string) => {
      const previous = passwordValueRef.current;
      passwordValueRef.current = value;
      setPassword(value);
      clearFieldError('password');

      // iOS Password AutoFill inserts the whole password in a single change, while typing
      // adds one character at a time. Sign in right away in that case, like native apps do.
      // The short delay lets the username AutoFill event land first.
      const insertedAtOnce = value.length - previous.length > 1;
      if (Platform.OS === 'ios' && insertedAtOnce) {
        if (autoSubmitTimerRef.current) clearTimeout(autoSubmitTimerRef.current);
        autoSubmitTimerRef.current = setTimeout(() => {
          autoSubmitTimerRef.current = null;
          if (identifierValueRef.current.trim() && passwordValueRef.current) {
            void handleLogin();
          }
        }, AUTOFILL_SUBMIT_DELAY_MS);
      }
    },
    [clearFieldError, handleLogin]
  );

  const focusPassword = useCallback(() => passwordRef.current?.focus(), []);

  const togglePasswordVisibility = useCallback(() => setShowPassword((prev) => !prev), []);

  const passwordToggle = useMemo(
    () => (
      <TouchableOpacity
        onPress={togglePasswordVisibility}
        hitSlop={8}
        accessibilityLabel={showPassword ? t.login.hidePassword : t.login.showPassword}
      >
        <Ionicons
          name={showPassword ? 'eye-off-outline' : 'eye-outline'}
          size={20}
          color={colors.textSecondary}
        />
      </TouchableOpacity>
    ),
    [togglePasswordVisibility, showPassword, t, colors.textSecondary]
  );

  const contentContainerStyle = useMemo(
    () => [
      styles.container,
      { paddingTop: Math.max(insets.top + 24, 44), paddingBottom: insets.bottom + 24 }
    ],
    [styles.container, insets.top, insets.bottom]
  );

  const identifierInvalid = invalid.includes('identifier');
  const passwordInvalid = invalid.includes('password');

  // KeyboardAvoidingView is used instead of ScrollView.automaticallyAdjustKeyboardInsets:
  // on Fabric that prop desyncs touch targets from the visible layout and leaks keyboard
  // insets into recycled scroll views when the screen unmounts with the keyboard open.
  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={contentContainerStyle}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Image source={LOGO_SOURCE} style={styles.logo} fadeDuration={0} />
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
            invalid={identifierInvalid}
            value={identifier}
            onChangeText={handleIdentifierChange}
            placeholder={t.login.identifierPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="username"
            autoComplete="username"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={focusPassword}
          />

          <AuthField
            ref={passwordRef}
            label={t.login.password}
            icon="lock-closed-outline"
            invalid={passwordInvalid}
            value={password}
            onChangeText={handlePasswordChange}
            placeholder="••••••••"
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            textContentType="password"
            autoComplete="current-password"
            returnKeyType="go"
            onSubmitEditing={handleLogin}
            trailing={passwordToggle}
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
            <TouchableOpacity onPress={onGoRegister} hitSlop={10}>
              <Text style={styles.footerLink}>{t.login.createAccount}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
});

LoginScreen.displayName = 'LoginScreen';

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
