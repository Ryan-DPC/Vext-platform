import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { QrInspectedSession } from '../types/vext';
import { isCompleteSixDigitCode } from '../utils/qrAuth';
import { SixDigitCodeInput } from './SixDigitCodeInput';

/** ready: a passkey is enrolled; setup: it can be enrolled; unsupported: no biometrics on this phone. */
export type PasskeyState = 'ready' | 'setup' | 'unsupported';

interface ApprovalModalProps {
  visible: boolean;
  session: QrInspectedSession | null;
  loading: boolean;
  error?: string | null;
  passkeyState: PasskeyState;
  /** Called with the number shown on the desktop after the QR scan. */
  onSubmitCode: (code: string) => void;
  onUsePasskey: () => void;
  /** Enrolls a passkey (the account password is re-checked by the server), then approves with it. */
  onEnrollPasskey: (password: string) => void;
  onReject: () => void;
  /** Called once when the request reaches its expiry time. */
  onExpired: () => void;
}

const secondsUntil = (iso: string) => {
  const ms = new Date(iso).getTime() - Date.now();
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 1000)) : 0;
};

const platformIcon = (platform: string): keyof typeof Ionicons.glyphMap => {
  const p = platform.toLowerCase();
  if (p.includes('win')) return 'logo-windows';
  if (p.includes('mac') || p.includes('darwin') || p.includes('os x')) return 'logo-apple';
  if (p.includes('linux')) return 'logo-tux';
  return 'desktop-outline';
};

const tapFeedback = () => {
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // Haptics optional
  }
};

export const ApprovalModal: React.FC<ApprovalModalProps> = ({
  visible,
  session,
  loading,
  error,
  passkeyState,
  onSubmitCode,
  onUsePasskey,
  onEnrollPasskey,
  onReject,
  onExpired
}) => {
  const styles = useStyles();
  const { colors, t } = usePrefs();
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [code, setCode] = useState('');
  const [passwordStep, setPasswordStep] = useState(false);
  const [password, setPassword] = useState('');
  const translateY = useRef(new Animated.Value(400)).current;
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  // Sheet slides up on its own while the backdrop fades in (Modal animationType="fade").
  useEffect(() => {
    if (!visible) return;
    translateY.setValue(400);
    Animated.timing(translateY, {
      toValue: 0,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true
    }).start();
  }, [visible, translateY]);

  // Each new request starts from an empty code and without the password step.
  useEffect(() => {
    setCode('');
    setPassword('');
    setPasswordStep(false);
  }, [session?.challengeId]);

  // A wrong code is cleared so the next attempt starts fresh.
  useEffect(() => {
    if (error) setCode('');
  }, [error]);

  // Live countdown to the request's expiry; closes the sheet when it runs out.
  useEffect(() => {
    if (!visible || !session) return;
    setSecondsLeft(secondsUntil(session.expiresAt));
    const id = setInterval(() => {
      const left = secondsUntil(session.expiresAt);
      setSecondsLeft(left);
      if (left <= 0) {
        clearInterval(id);
        onExpiredRef.current();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [visible, session]);

  if (!session) return null;

  const timerColor =
    secondsLeft <= 10 ? colors.red : secondsLeft <= 20 ? colors.amber : colors.textMuted;

  const submitCode = (value: string) => {
    if (loading || !isCompleteSixDigitCode(value)) return;
    tapFeedback();
    onSubmitCode(value);
  };

  const handlePasskeyPress = () => {
    if (loading) return;
    tapFeedback();
    if (passkeyState === 'ready') {
      onUsePasskey();
    } else if (passkeyState === 'setup') {
      setPasswordStep(true);
    }
  };

  const submitPassword = () => {
    if (loading || !password) return;
    tapFeedback();
    onEnrollPasskey(password);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onReject}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Animated.View style={[styles.sheet, { transform: [{ translateY }] }]}>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.headerRow}>
              <View style={styles.iconCircle}>
                <Ionicons name={platformIcon(session.platform)} size={26} color={colors.cyan} />
              </View>
              <View style={styles.headerText}>
                <Text style={styles.title}>{t.approval.title}</Text>
                <Text style={styles.subtitle}>{t.approval.subtitle}</Text>
              </View>
            </View>

            <View style={styles.metaCard}>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>{t.approval.device}</Text>
                <Text style={styles.metaValue} numberOfLines={1}>
                  {session.deviceName}
                </Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>{t.approval.platform}</Text>
                <Text style={styles.metaValue} numberOfLines={1}>
                  {session.platform}
                </Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>{t.approval.ip}</Text>
                <Text style={styles.metaValue} numberOfLines={1}>
                  {session.ipAddress}
                </Text>
              </View>
            </View>

            {passwordStep ? (
              <View style={styles.codeCard}>
                <Text style={styles.sectionTitle}>{t.approval.passkeyPasswordTitle}</Text>
                <Text style={styles.codeHint}>{t.approval.passkeyPasswordHint}</Text>
                <TextInput
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t.approval.passwordPlaceholder}
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="current-password"
                  textContentType="password"
                  returnKeyType="done"
                  onSubmitEditing={submitPassword}
                  editable={!loading}
                />
              </View>
            ) : (
              <View style={styles.codeCard}>
                <Text style={styles.codeHint}>{t.approval.enterCode}</Text>
                <View style={styles.codeInputWrap}>
                  <SixDigitCodeInput
                    value={code}
                    onChange={setCode}
                    onComplete={submitCode}
                    disabled={loading}
                    accent="pink"
                    invalid={Boolean(error)}
                  />
                </View>
                <View style={styles.timerRow}>
                  <Ionicons name="time-outline" size={14} color={timerColor} />
                  <Text style={[styles.timerText, { color: timerColor }]}>
                    {t.approval.expiresIn(secondsLeft)} · {t.approval.attemptsLeft(session.attemptsLeft)}
                  </Text>
                </View>
              </View>
            )}

            {error ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={16} color={colors.red} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <View style={styles.actions}>
              {passwordStep ? (
                <>
                  <TouchableOpacity
                    style={[styles.btnApprove, (loading || !password) && styles.btnDisabled]}
                    onPress={submitPassword}
                    disabled={loading || !password}
                    activeOpacity={0.85}
                  >
                    {loading ? (
                      <ActivityIndicator color={colors.onAccent} />
                    ) : (
                      <>
                        <Ionicons name="finger-print" size={20} color={colors.onAccent} />
                        <Text style={styles.btnApproveText}>{t.approval.passkeyEnroll}</Text>
                      </>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.btnReject, loading && styles.btnDisabled]}
                    onPress={() => setPasswordStep(false)}
                    disabled={loading}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.btnRejectText}>{t.approval.cancel}</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <TouchableOpacity
                    style={[styles.btnApprove, (loading || !isCompleteSixDigitCode(code)) && styles.btnDisabled]}
                    onPress={() => submitCode(code)}
                    disabled={loading || !isCompleteSixDigitCode(code)}
                    activeOpacity={0.85}
                  >
                    {loading ? (
                      <ActivityIndicator color={colors.onAccent} />
                    ) : (
                      <>
                        <Ionicons name="checkmark-circle" size={20} color={colors.onAccent} />
                        <Text style={styles.btnApproveText}>{t.approval.confirmCode}</Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <View style={styles.orRow}>
                    <View style={styles.orLine} />
                    <Text style={styles.orText}>{t.approval.or}</Text>
                    <View style={styles.orLine} />
                  </View>

                  {passkeyState === 'unsupported' ? (
                    <Text style={styles.passkeyHint}>{t.approval.passkeyUnavailable}</Text>
                  ) : (
                    <TouchableOpacity
                      style={[styles.btnPasskey, loading && styles.btnDisabled]}
                      onPress={handlePasskeyPress}
                      disabled={loading}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="finger-print" size={20} color={colors.cyan} />
                      <Text style={styles.btnPasskeyText}>
                        {passkeyState === 'ready' ? t.approval.usePasskey : t.approval.setupPasskey}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[styles.btnReject, loading && styles.btnDisabled]}
                    onPress={onReject}
                    disabled={loading}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.btnRejectText}>{t.approval.decline}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

            <View style={styles.noticeBox}>
              <Ionicons name="shield-checkmark-outline" size={18} color={colors.pink} />
              <Text style={styles.noticeText}>{t.approval.notice}</Text>
            </View>
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlayDark,
      justifyContent: 'flex-end'
    },
    sheet: {
      maxHeight: '92%',
      backgroundColor: colors.bgCard,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderTopWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 22,
      paddingTop: 24,
      paddingBottom: 34
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginBottom: 18
    },
    headerText: {
      flex: 1
    },
    iconCircle: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: colors.accentSecondarySoft,
      borderWidth: 1,
      borderColor: colors.borderCyan,
      alignItems: 'center',
      justifyContent: 'center'
    },
    title: {
      fontSize: 19,
      fontFamily: fonts.bold,
      color: colors.textPrimary
    },
    subtitle: {
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 18,
      color: colors.textSecondary,
      marginTop: 3
    },
    codeCard: {
      alignItems: 'center',
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.borderPink,
      borderRadius: 18,
      paddingVertical: 16,
      paddingHorizontal: 16,
      marginBottom: 12
    },
    sectionTitle: {
      fontSize: 16,
      fontFamily: fonts.bold,
      color: colors.textPrimary,
      marginBottom: 6
    },
    codeHint: {
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 18,
      color: colors.textSecondary,
      textAlign: 'center'
    },
    codeInputWrap: {
      marginTop: 12
    },
    passwordInput: {
      width: '100%',
      marginTop: 12,
      backgroundColor: colors.bgPrimary,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontFamily: fonts.regular,
      fontSize: 15,
      color: colors.textPrimary
    },
    timerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 10
    },
    timerText: {
      fontFamily: fonts.medium,
      fontSize: 12,
      fontVariant: ['tabular-nums']
    },
    metaCard: {
      backgroundColor: colors.bgPrimary,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 16,
      paddingVertical: 4,
      marginBottom: 12
    },
    metaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderStrong
    },
    metaLabel: {
      fontFamily: fonts.regular,
      fontSize: 13,
      color: colors.textMuted
    },
    metaValue: {
      flexShrink: 1,
      fontSize: 13,
      fontFamily: fonts.semiBold,
      color: colors.textPrimary,
      textAlign: 'right'
    },
    noticeBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 4,
      marginTop: 16
    },
    noticeText: {
      flex: 1,
      fontFamily: fonts.regular,
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 17
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.redSoft,
      borderRadius: 10,
      padding: 10,
      marginBottom: 12
    },
    errorText: {
      flex: 1,
      color: colors.red,
      fontFamily: fonts.regular,
      fontSize: 13
    },
    actions: {
      gap: 8
    },
    btnApprove: {
      backgroundColor: colors.pink,
      borderRadius: 14,
      paddingVertical: 15,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8
    },
    btnApproveText: {
      color: colors.onAccent,
      fontFamily: fonts.bold,
      fontSize: 15
    },
    orRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginVertical: 2
    },
    orLine: {
      flex: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderStrong
    },
    orText: {
      fontFamily: fonts.medium,
      fontSize: 12,
      color: colors.textMuted
    },
    btnPasskey: {
      borderRadius: 14,
      paddingVertical: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      borderWidth: 1,
      borderColor: colors.borderCyan,
      backgroundColor: colors.accentSecondarySoft
    },
    btnPasskeyText: {
      color: colors.textPrimary,
      fontFamily: fonts.semiBold,
      fontSize: 15
    },
    passkeyHint: {
      fontFamily: fonts.regular,
      fontSize: 12,
      color: colors.textMuted,
      textAlign: 'center',
      paddingVertical: 6
    },
    btnReject: {
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.bgSurface
    },
    btnRejectText: {
      color: colors.textPrimary,
      fontFamily: fonts.semiBold,
      fontSize: 15
    },
    btnDisabled: {
      opacity: 0.6
    }
  })
);
