import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { useAuth } from '../context/AuthContext';
import { SixDigitCodeInput } from '../components/SixDigitCodeInput';
import { BackButton } from '../components/BackButton';

interface VerifyEmailScreenProps {
  email: string;
  onBackToLogin: () => void;
}

export const VerifyEmailScreen: React.FC<VerifyEmailScreenProps> = ({
  email,
  onBackToLogin
}) => {
  const insets = useSafeAreaInsets();
  const { verifyEmail, resendVerificationCode } = useAuth();
  const styles = useStyles();
  const { colors, t } = usePrefs();

  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [cooldown, setCooldown] = useState(60);
  const [codeInvalid, setCodeInvalid] = useState(false);

  useEffect(() => {
    const id = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const handleVerify = async (submittedCode?: string) => {
    const target = (submittedCode ?? code).replace(/\D/g, '');
    if (target.length !== 6) {
      setError(t.verify.needSixDigits);
      setCodeInvalid(true);
      return;
    }

    setError('');
    setCodeInvalid(false);
    setSuccessMsg('');
    setLoading(true);
    try {
      await verifyEmail(email, target);
    } catch (err: any) {
      setError(err?.message || t.verify.invalid);
      setCodeInvalid(true);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || loading) return;
    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      const msg = await resendVerificationCode(email);
      setSuccessMsg(msg || t.verify.resent);
      setCooldown(60);
      setCode('');
    } catch (err: any) {
      setError(err?.message || t.verify.resendError);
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
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons name="mail-open-outline" size={30} color={colors.pink} />
          </View>
          <Text style={styles.title}>{t.verify.title}</Text>
          <Text style={styles.subtitle}>
            {t.verify.subtitle}{'\n'}
            <Text style={styles.email}>{email}</Text>
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {successMsg ? (
            <View style={styles.successBox}>
              <Ionicons name="checkmark-circle" size={16} color={colors.green} />
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          ) : null}

          <View style={styles.codeWrap}>
            <SixDigitCodeInput
              value={code}
              onChange={(val) => {
                setCode(val);
                setError('');
                setCodeInvalid(false);
              }}
              onComplete={(val) => {
                void handleVerify(val);
              }}
              disabled={loading}
              accent="pink"
              invalid={codeInvalid}
            />
          </View>

          <TouchableOpacity
            style={[styles.btnPrimary, (loading || code.length !== 6) && styles.btnDisabled]}
            onPress={() => handleVerify()}
            disabled={loading || code.length !== 6}
          >
            {loading ? (
              <ActivityIndicator color={colors.onAccent} />
            ) : (
              <Text style={styles.btnPrimaryText}>{t.verify.submit}</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.resendBtn}
            onPress={handleResend}
            disabled={cooldown > 0 || loading}
          >
            <Text style={[styles.resendText, cooldown > 0 && styles.resendDisabled]}>
              {cooldown > 0 ? t.verify.resendIn(cooldown) : t.verify.resend}
            </Text>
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
  topBar: {
    paddingHorizontal: 6
  },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 22
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    alignItems: 'center'
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14
  },
  title: {
    fontSize: 22,
    fontFamily: fonts.bold,
    color: colors.textPrimary
  },
  subtitle: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 8,
    marginBottom: 18
  },
  email: {
    color: colors.pink,
    fontFamily: fonts.semiBold
  },
  errorBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.redSoft,
    borderRadius: 12,
    padding: 10,
    marginBottom: 14
  },
  errorText: {
    flex: 1,
    color: colors.red,
    fontFamily: fonts.regular,
    fontSize: 13
  },
  successBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.greenSoft,
    borderRadius: 12,
    padding: 10,
    marginBottom: 14
  },
  successText: {
    flex: 1,
    color: colors.green,
    fontFamily: fonts.regular,
    fontSize: 13
  },
  codeWrap: {
    marginVertical: 14
  },
  btnPrimary: {
    width: '100%',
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
    opacity: 0.5
  },
  resendBtn: {
    marginTop: 18,
    paddingVertical: 6
  },
  resendText: {
    color: colors.cyan,
    fontFamily: fonts.semiBold,
    fontSize: 13
  },
  resendDisabled: {
    color: colors.textMuted
  }
})
);
