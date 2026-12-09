import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { AuthField } from '../components/AuthField';
import { BackButton } from '../components/BackButton';

interface RegisterScreenProps {
  onBackToLogin: () => void;
  onRegistered: (pending: PendingVerification) => void;
}

type RegisterField = 'username' | 'tag' | 'email' | 'password';

export const RegisterScreen: React.FC<RegisterScreenProps> = ({
  onBackToLogin,
  onRegistered
}) => {
  const insets = useSafeAreaInsets();
  const { register } = useAuth();
  const styles = useStyles();
  const { colors, t } = usePrefs();
  const tagRef = useRef<TextInputInstance | null>(null);
  const emailRef = useRef<TextInputInstance | null>(null);
  const passwordRef = useRef<TextInputInstance | null>(null);

  const [username, setUsername] = useState('');
  const [tag, setTag] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [invalidField, setInvalidField] = useState<RegisterField | null>(null);

  const fail = (field: RegisterField, message: string) => {
    setInvalidField(field);
    setError(message);
  };

  const clearFieldError = (field: RegisterField) => {
    if (invalidField === field) setInvalidField(null);
  };

  const handleRegister = async () => {
    const cleanUser = username.trim();
    const cleanTag = tag.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (cleanUser.length < 2 || cleanUser.length > 32) {
      fail('username', t.register.usernameError);
      return;
    }
    if (!/^[a-zA-Z0-9]{3,4}$/.test(cleanTag)) {
      fail('tag', t.register.tagError);
      return;
    }
    if (!cleanEmail.includes('@')) {
      fail('email', t.register.emailError);
      return;
    }
    if (password.length < 6) {
      fail('password', t.register.passwordError);
      return;
    }

    setError('');
    setInvalidField(null);
    setLoading(true);
    try {
      const res = await register({
        username: cleanUser,
        tag: cleanTag,
        email: cleanEmail,
        password
      });
      onRegistered({ ...res, email: res.email || cleanEmail });
    } catch (err: any) {
      setError(err?.message || t.register.failed);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top + 4, 16) }]}>
        <BackButton onPress={onBackToLogin} accessibilityLabel={t.register.backToLogin} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={styles.title}>{t.register.title}</Text>
          <Text style={styles.subtitle}>{t.register.subtitle}</Text>
        </View>

        <View style={styles.card}>
          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>{t.register.usernameTag}</Text>
          <View style={styles.rowInputs}>
            <AuthField
              containerStyle={styles.flex1}
              icon="person-outline"
              invalid={invalidField === 'username'}
              value={username}
              onChangeText={(t) => {
                setUsername(t);
                clearFieldError('username');
              }}
              placeholder={t.register.username}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="nickname"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => tagRef.current?.focus()}
            />
            <AuthField
              ref={tagRef}
              containerStyle={styles.tagWrap}
              prefix={<Text style={styles.hash}>#</Text>}
              invalid={invalidField === 'tag'}
              value={tag}
              onChangeText={(t) => {
                setTag(t.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4));
                clearFieldError('tag');
              }}
              placeholder="0001"
              maxLength={4}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => emailRef.current?.focus()}
            />
          </View>

          <AuthField
            ref={emailRef}
            label={t.register.email}
            icon="mail-outline"
            invalid={invalidField === 'email'}
            value={email}
            onChangeText={(t) => {
              setEmail(t);
              clearFieldError('email');
            }}
            placeholder={t.register.emailPlaceholder}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            autoComplete="email"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />

          <AuthField
            ref={passwordRef}
            label={t.login.password}
            icon="lock-closed-outline"
            invalid={invalidField === 'password'}
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              clearFieldError('password');
            }}
            placeholder={t.register.passwordPlaceholder}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            textContentType="newPassword"
            autoComplete="new-password"
            passwordRules="minlength: 6;"
            returnKeyType="go"
            onSubmitEditing={handleRegister}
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
            onPress={handleRegister}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color={colors.onAccent} />
            ) : (
              <Text style={styles.btnPrimaryText}>{t.register.submit}</Text>
            )}
          </TouchableOpacity>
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
  flex1: {
    flex: 1
  },
  topBar: {
    paddingHorizontal: 6
  },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 22
  },
  header: {
    alignItems: 'center',
    marginBottom: 22
  },
  title: {
    fontSize: 26,
    fontFamily: fonts.bold,
    color: colors.textPrimary
  },
  subtitle: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 13,
    marginTop: 6,
    textAlign: 'center'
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
  label: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.textSecondary,
    marginBottom: 6,
    marginTop: 6
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10
  },
  tagWrap: {
    width: 106
  },
  hash: {
    color: colors.pink,
    fontFamily: fonts.bold,
    fontSize: 16
  },
  btnPrimary: {
    marginTop: 12,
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
  }
})
);
