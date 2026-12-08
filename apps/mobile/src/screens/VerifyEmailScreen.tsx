import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
import { BackButton } from '../components/BackButton';
import { PendingVerification } from '../types/vext';

const POLL_MS = 3000;

type WaitState = 'waiting' | 'signing-in' | 'expired' | 'manual';

interface VerifyEmailScreenProps {
  pending: PendingVerification;
  onBackToLogin: () => void;
}

/**
 * Shown after sign-up (or a login with an unconfirmed address): waits for the e-mailed link to be
 * clicked, then signs this device in by itself.
 */
export const VerifyEmailScreen: React.FC<VerifyEmailScreenProps> = ({ pending, onBackToLogin }) => {
  const insets = useSafeAreaInsets();
  const { checkVerification, resendVerificationLink } = useAuth();
  const styles = useStyles();
  const { colors, t } = usePrefs();

  const canWait = Boolean(pending.verificationId && pending.pollSecret);
  const [state, setState] = useState<WaitState>(canWait ? 'waiting' : 'manual');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(60);
  const busyRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const id = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const check = useCallback(async () => {
    if (!canWait || busyRef.current || stateRef.current !== 'waiting') return;
    busyRef.current = true;
    try {
      const status = await checkVerification(pending);
      if (status === 'verified') {
        // AuthContext now holds a session: App switches to the main screens.
        setState('signing-in');
      } else if (status === 'expired') {
        setState('expired');
      } else if (status === 'claimed' || status === 'invalid') {
        setState('manual');
      }
    } catch {
      // Network blips: keep waiting.
    } finally {
      busyRef.current = false;
    }
  }, [canWait, checkVerification, pending]);

  // Poll while the app is in the foreground, and check at once when the user comes back
  // from their mail app.
  useEffect(() => {
    if (!canWait) return;
    void check();
    const id = setInterval(() => {
      if (AppState.currentState === 'active') void check();
    }, POLL_MS);
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [canWait, check]);

  const handleResend = async () => {
    if (cooldown > 0 || resending || !pending.email) return;
    setError('');
    setSuccessMsg('');
    setResending(true);
    try {
      const res = await resendVerificationLink(pending.email);
      if (res.alreadyVerified) {
        setSuccessMsg(t.verify.alreadyVerified);
        if (canWait) void check();
        return;
      }
      setSuccessMsg(res.message || t.verify.resent);
      setCooldown(60);
    } catch (err: any) {
      setError(err?.message || t.verify.resendError);
    } finally {
      setResending(false);
    }
  };

  return (
    <View style={styles.flex}>
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top + 4, 16) }]}>
        <BackButton onPress={onBackToLogin} accessibilityLabel={t.register.backToLogin} />
      </View>

      <ScrollView contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons
              name={state === 'signing-in' ? 'checkmark-circle-outline' : 'mail-unread-outline'}
              size={30}
              color={state === 'signing-in' ? colors.green : colors.pink}
            />
          </View>
          <Text style={styles.title}>{t.verify.title}</Text>
          {pending.email ? (
            <Text style={styles.subtitle}>
              {t.verify.subtitle}
              {'\n'}
              <Text style={styles.email}>{pending.email}</Text>
            </Text>
          ) : (
            <Text style={styles.subtitle}>{t.verify.subtitleNoEmail}</Text>
          )}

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

          <View style={styles.waitBox} accessibilityLiveRegion="polite">
            {state === 'waiting' ? (
              <>
                <Text style={styles.waitText}>{t.verify.waiting}</Text>
                <View style={styles.waitHintRow}>
                  <ActivityIndicator size="small" color={colors.pink} />
                  <Text style={styles.waitHint}>{t.verify.waitingHint}</Text>
                </View>
              </>
            ) : state === 'signing-in' ? (
              <View style={styles.waitHintRow}>
                <ActivityIndicator size="small" color={colors.green} />
                <Text style={styles.waitText}>{t.verify.signingIn}</Text>
              </View>
            ) : (
              <Text style={styles.waitText}>{state === 'expired' ? t.verify.expired : t.verify.manual}</Text>
            )}
          </View>

          {state !== 'waiting' && state !== 'signing-in' ? (
            <TouchableOpacity style={styles.btnPrimary} onPress={onBackToLogin}>
              <Text style={styles.btnPrimaryText}>{t.register.backToLogin}</Text>
            </TouchableOpacity>
          ) : null}

          {pending.email && state !== 'signing-in' ? (
            <>
              <Text style={styles.spamHint}>{t.verify.spamHint}</Text>
              <TouchableOpacity
                style={styles.resendBtn}
                onPress={handleResend}
                disabled={cooldown > 0 || resending}
              >
                <Text style={[styles.resendText, (cooldown > 0 || resending) && styles.resendDisabled]}>
                  {cooldown > 0 ? t.verify.resendIn(cooldown) : t.verify.resend}
                </Text>
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      </ScrollView>
    </View>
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
  waitBox: {
    width: '100%',
    backgroundColor: colors.bgPrimary,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginVertical: 8,
    gap: 10
  },
  waitText: {
    color: colors.textPrimary,
    fontFamily: fonts.semiBold,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    flexShrink: 1
  },
  waitHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10
  },
  waitHint: {
    flex: 1,
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 18
  },
  spamHint: {
    marginTop: 18,
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 12.5,
    textAlign: 'center'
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
    marginTop: 6,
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
