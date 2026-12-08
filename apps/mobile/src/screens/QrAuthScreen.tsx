import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { apiClient } from '../services/api';
import { QrInspectedSession, QuickCodePayload } from '../types/vext';
import { parseQrLoginPayload } from '../utils/qrAuth';
import { ApprovalModal } from '../components/ApprovalModal';

type QrScreenMode = 'scanner' | 'code';

export const QrAuthScreen: React.FC = () => {
  const [mode, setMode] = useState<QrScreenMode>('scanner');
  const styles = useStyles();
  const { colors, t } = usePrefs();
  const [permission, requestPermission] = useCameraPermissions();

  // Scanner state
  const [torchOn, setTorchOn] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const scanLockRef = useRef(false);

  // Shared approval modal state
  const [pendingSession, setPendingSession] = useState<QrInspectedSession | null>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Feedback banner
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Mobile -> Desktop 3-3 Quick Code state
  const [quickCode, setQuickCode] = useState<QuickCodePayload | null>(null);
  const [quickLoading, setQuickLoading] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [copied, setCopied] = useState(false);

  const showBanner = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setBanner({ type, text });
  }, []);

  // Banners dismiss themselves; errors stay a little longer so they can be read.
  useEffect(() => {
    if (!banner) return;
    const id = setTimeout(() => setBanner(null), banner.type === 'error' ? 6000 : 4000);
    return () => clearTimeout(id);
  }, [banner]);

  const selectMode = (next: QrScreenMode) => {
    if (next === mode) return;
    try {
      void Haptics.selectionAsync();
    } catch {
      // Haptics optional
    }
    setMode(next);
  };

  // A code is only created when the user asks for one (no auto-generation on tab entry).
  const fetchQuickCode = useCallback(async () => {
    setQuickLoading(true);
    try {
      const payload = await apiClient.generateQuickCode();
      setQuickCode(payload);
      setSecondsLeft(payload.expiresIn || 90);
      setCopied(false);
    } catch (err: any) {
      showBanner('error', err?.message || t.auth.codeError);
    } finally {
      setQuickLoading(false);
    }
  }, [showBanner, t]);

  // Countdown tick for mobile 3-3 quick code
  useEffect(() => {
    if (!quickCode || secondsLeft <= 0) return;
    const id = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [quickCode, secondsLeft]);

  const handleBarcodeScanned = async (result: BarcodeScanningResult) => {
    if (scanLockRef.current || pendingSession || inspecting) return;
    scanLockRef.current = true;

    const parsed = parseQrLoginPayload(result.data);
    if (!parsed) {
      showBanner('error', t.auth.notVextQr);
      setTimeout(() => {
        scanLockRef.current = false;
      }, 2000);
      return;
    }

    try {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      // Haptics optional
    }

    setInspecting(true);
    setBanner(null);
    setApprovalError(null);
    try {
      const session = await apiClient.inspectQrSession({ challengeId: parsed.challengeId });
      setPendingSession(session);
    } catch (err: any) {
      showBanner('error', err?.message || t.auth.invalidQr);
      setTimeout(() => {
        scanLockRef.current = false;
      }, 1600);
    } finally {
      setInspecting(false);
    }
  };

  const handleApprove = async () => {
    if (!pendingSession) return;
    setApprovalLoading(true);
    setApprovalError(null);
    try {
      await apiClient.approveQrSession(pendingSession.challengeId);
      try {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {
        // Haptics optional
      }
      setPendingSession(null);
      scanLockRef.current = false;
      showBanner('success', t.auth.approved);
    } catch (err: any) {
      setApprovalError(err?.message || t.auth.approveError);
    } finally {
      setApprovalLoading(false);
    }
  };

  const handleReject = async () => {
    if (!pendingSession) return;
    setApprovalLoading(true);
    try {
      await apiClient.rejectQrSession(pendingSession.challengeId);
    } catch {
      // Even if session already expired, close modal cleanly
    } finally {
      setApprovalLoading(false);
      setPendingSession(null);
      scanLockRef.current = false;
      showBanner('info', t.auth.declined);
    }
  };

  const handleExpired = () => {
    setPendingSession(null);
    setApprovalError(null);
    scanLockRef.current = false;
    showBanner('info', t.approval.expired);
  };

  const handleCopyQuickCode = async () => {
    if (!quickCode) return;
    await Clipboard.setStringAsync(quickCode.formattedCode);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // Haptics optional
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRevokeQuickCode = async () => {
    setQuickLoading(true);
    try {
      await apiClient.revokeQuickCode();
      setQuickCode(null);
      setSecondsLeft(0);
      showBanner('info', t.auth.revoked);
    } catch (err: any) {
      showBanner('error', err?.message || t.auth.revokeError);
    } finally {
      setQuickLoading(false);
    }
  };

  const splitLeft = quickCode ? quickCode.code.slice(0, 3) : '---';
  const splitRight = quickCode ? quickCode.code.slice(3, 6) : '---';
  const progressPct =
    quickCode && quickCode.expiresIn > 0
      ? Math.max(0, Math.min(100, (secondsLeft / quickCode.expiresIn) * 100))
      : 0;
  const codeActive = Boolean(quickCode) && secondsLeft > 0;
  const timerColor =
    secondsLeft <= 5 ? colors.red : secondsLeft <= 10 ? colors.amber : colors.pink;

  return (
    <View style={styles.root}>
      {/* Segmented Mode Control */}
      <View style={styles.segmentBar} accessibilityRole="tablist">
        <TouchableOpacity
          style={[styles.segmentBtn, mode === 'scanner' && styles.segmentBtnActive]}
          onPress={() => selectMode('scanner')}
          activeOpacity={0.7}
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'scanner' }}
        >
          <Ionicons
            name="qr-code-outline"
            size={18}
            color={mode === 'scanner' ? colors.textPrimary : colors.textSecondary}
          />
          <Text style={[styles.segmentText, mode === 'scanner' && styles.segmentTextActive]}>
            {t.auth.scanQr}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.segmentBtn, mode === 'code' && styles.segmentBtnActive]}
          onPress={() => selectMode('code')}
          activeOpacity={0.7}
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'code' }}
        >
          <Ionicons
            name="keypad-outline"
            size={18}
            color={mode === 'code' ? colors.textPrimary : colors.textSecondary}
          />
          <Text style={[styles.segmentText, mode === 'code' && styles.segmentTextActive]}>
            {t.auth.code}
          </Text>
        </TouchableOpacity>
      </View>

      {banner ? (
        <View
          style={[
            styles.banner,
            banner.type === 'success'
              ? styles.bannerSuccess
              : banner.type === 'error'
                ? styles.bannerError
                : styles.bannerInfo
          ]}
        >
          <Ionicons
            name={
              banner.type === 'success'
                ? 'checkmark-circle'
                : banner.type === 'error'
                  ? 'alert-circle'
                  : 'information-circle'
            }
            size={18}
            color={
              banner.type === 'success'
                ? colors.green
                : banner.type === 'error'
                  ? colors.red
                  : colors.cyan
            }
          />
          <Text style={styles.bannerText}>{banner.text}</Text>
          <TouchableOpacity onPress={() => setBanner(null)}>
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {mode === 'scanner' ? (
        <ScrollView contentContainerStyle={styles.scannerScroll} showsVerticalScrollIndicator={false}>
          {!permission ? (
            <View style={styles.cameraCardPlaceholder}>
              <ActivityIndicator color={colors.pink} size="large" />
            </View>
          ) : !permission.granted ? (
            <View style={styles.permissionCard}>
              <View style={styles.permIconCircle}>
                <Ionicons name="camera-outline" size={34} color={colors.pink} />
              </View>
              <Text style={styles.permTitle}>{t.auth.cameraRequired}</Text>
              <Text style={styles.permDesc}>{t.auth.cameraDescription}</Text>
              <TouchableOpacity
                style={styles.btnPrimary}
                onPress={() => {
                  if (permission.canAskAgain === false) {
                    void Linking.openSettings();
                  } else {
                    void requestPermission();
                  }
                }}
              >
                <Text style={styles.btnPrimaryText}>
                  {permission.canAskAgain === false ? t.auth.openSettings : t.auth.allowCamera}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnGhost} onPress={() => setMode('code')}>
                <Text style={styles.btnGhostText}>{t.auth.useCodeInstead}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.cameraSection}>
              <View style={styles.cameraFrame}>
                <CameraView
                  style={styles.camera}
                  facing="back"
                  enableTorch={torchOn}
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={pendingSession || inspecting ? undefined : handleBarcodeScanned}
                />

                {/* Viewfinder Overlay */}
                <View style={styles.overlay} pointerEvents="box-none">
                  <View style={styles.reticle}>
                    <View style={[styles.corner, styles.tl]} />
                    <View style={[styles.corner, styles.tr]} />
                    <View style={[styles.corner, styles.bl]} />
                    <View style={[styles.corner, styles.br]} />
                  </View>

                  {inspecting ? (
                    <View style={styles.inspectingBadge}>
                      <ActivityIndicator color={colors.white} size="small" />
                      <Text style={styles.inspectingText}>{t.auth.readingSession}</Text>
                    </View>
                  ) : null}

                  <TouchableOpacity
                    style={[styles.torchBtn, torchOn && styles.torchBtnActive]}
                    onPress={() => setTorchOn((prev) => !prev)}
                    accessibilityLabel={t.auth.torch}
                  >
                    <Ionicons
                      name={torchOn ? 'flash' : 'flash-outline'}
                      size={20}
                      color={torchOn ? colors.bgPrimary : colors.white}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.stepsCard}>
                <Text style={styles.stepsTitle}>{t.auth.connectTitle}</Text>
                {t.auth.steps.map((step, index) => (
                  <View key={index} style={styles.stepRow}>
                    <View style={styles.stepBadge}>
                      <Text style={styles.stepBadgeText}>{index + 1}</Text>
                    </View>
                    <Text style={styles.stepText}>{step}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.codeScroll} showsVerticalScrollIndicator={false}>
          {/* Mobile -> Desktop Steam-Guard style 3-3 code */}
          {!quickCode ? (
            <View style={styles.idleCard}>
              <View style={styles.permIconCircle}>
                <Ionicons name="keypad-outline" size={30} color={colors.pink} />
              </View>
              <Text style={styles.permTitle}>{t.auth.connectTitle}</Text>
              <Text style={styles.permDesc}>{t.auth.codeIdle}</Text>
              <TouchableOpacity
                style={[styles.btnPrimary, quickLoading && styles.btnDisabled]}
                onPress={fetchQuickCode}
                disabled={quickLoading}
              >
                {quickLoading ? (
                  <ActivityIndicator color={colors.onAccent} />
                ) : (
                  <Text style={styles.btnPrimaryText}>{t.auth.generateCode}</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.codeSection}>
              <TouchableOpacity
                style={styles.codeTap}
                onPress={handleCopyQuickCode}
                activeOpacity={0.7}
                disabled={!codeActive}
              >
                <View style={[styles.bigCodeRow, !codeActive && styles.bigCodeExpired]}>
                  <Text style={styles.bigCodeDigits}>{splitLeft}</Text>
                  <Text style={styles.bigCodeSep}>—</Text>
                  <Text style={styles.bigCodeDigits}>{splitRight}</Text>
                </View>
                <Text style={[styles.tapCopyHint, !codeActive && { color: colors.red }]}>
                  {!codeActive ? t.auth.expired : copied ? t.auth.copied : t.auth.tapToCopy}
                </Text>
              </TouchableOpacity>

              <View style={styles.timerRow}>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${progressPct}%`, backgroundColor: timerColor }
                    ]}
                  />
                </View>
                <Text
                  style={[
                    styles.countdownText,
                    { color: codeActive && secondsLeft > 10 ? colors.textSecondary : timerColor }
                  ]}
                >
                  {codeActive ? `${secondsLeft} s` : t.auth.expiredShort}
                </Text>
              </View>

              <Text style={styles.codeHelp}>{t.auth.codeHelp}</Text>

              <View style={styles.quickActionsRow}>
                <TouchableOpacity
                  style={styles.btnSecondary}
                  onPress={fetchQuickCode}
                  disabled={quickLoading}
                >
                  {quickLoading ? (
                    <ActivityIndicator color={colors.cyan} size="small" />
                  ) : (
                    <Ionicons name="refresh" size={16} color={colors.cyan} />
                  )}
                  <Text style={styles.btnSecondaryText}>{t.auth.newCode}</Text>
                </TouchableOpacity>

                {codeActive ? (
                  <TouchableOpacity
                    style={styles.btnOutlineDanger}
                    onPress={handleRevokeQuickCode}
                    disabled={quickLoading}
                  >
                    <Ionicons name="close-circle-outline" size={16} color={colors.red} />
                    <Text style={styles.btnOutlineDangerText}>{t.auth.revoke}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          )}
        </ScrollView>
      )}

      <ApprovalModal
        visible={Boolean(pendingSession)}
        session={pendingSession}
        loading={approvalLoading}
        error={approvalError}
        onApprove={handleApprove}
        onReject={handleReject}
        onExpired={handleExpired}
      />
    </View>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: 18
  },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: colors.bgSurface,
    borderRadius: 14,
    padding: 3,
    gap: 4,
    marginBottom: 14
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 9,
    borderRadius: 11
  },
  segmentBtnActive: {
    backgroundColor: colors.bgCard,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong
  },
  segmentText: {
    color: colors.textSecondary,
    fontFamily: fonts.semiBold,
    fontSize: 13
  },
  segmentTextActive: {
    color: colors.textPrimary
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12
  },
  bannerSuccess: {
    backgroundColor: colors.greenSoft,
    borderColor: colors.greenBorder
  },
  bannerError: {
    backgroundColor: colors.redSoft,
    borderColor: colors.redBorder
  },
  bannerInfo: {
    backgroundColor: colors.accentSecondarySoft,
    borderColor: colors.borderCyan
  },
  bannerText: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 13
  },
  scannerScroll: {
    paddingBottom: 24
  },
  cameraCardPlaceholder: {
    height: 360,
    borderRadius: 26,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center'
  },
  permissionCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    alignItems: 'center'
  },
  permIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16
  },
  permTitle: {
    fontSize: 19,
    fontFamily: fonts.bold,
    color: colors.textPrimary,
    marginBottom: 8
  },
  permDesc: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 20
  },
  cameraSection: {
    alignItems: 'center'
  },
  cameraFrame: {
    width: '100%',
    height: 320,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: '#000000',
    position: 'relative'
  },
  camera: {
    flex: 1
  },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center'
  },
  reticle: {
    width: 210,
    height: 210,
    position: 'relative'
  },
  corner: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderColor: colors.white
  },
  tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 12 },
  tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 12 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 12 },
  br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 12 },
  torchBtn: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.overlayDark,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  torchBtnActive: {
    backgroundColor: colors.cyan,
    borderColor: colors.cyan
  },
  inspectingBadge: {
    position: 'absolute',
    bottom: 20,
    left: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.overlayDark,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999
  },
  inspectingText: {
    color: colors.white,
    fontSize: 12,
    fontFamily: fonts.semiBold
  },
  stepsCard: {
    width: '100%',
    marginTop: 16,
    backgroundColor: colors.bgCard,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 10
  },
  stepsTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textPrimary,
    marginBottom: 2
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.pink
  },
  stepText: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 19,
    color: colors.textSecondary
  },
  idleCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    alignItems: 'center'
  },
  btnDisabled: {
    opacity: 0.6
  },
  bigCodeExpired: {
    opacity: 0.35
  },
  codeScroll: {
    paddingTop: 24,
    paddingBottom: 28
  },
  codeSection: {
    paddingHorizontal: 4
  },
  codeTap: {
    alignItems: 'center',
    paddingVertical: 12
  },
  bigCodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16
  },
  bigCodeDigits: {
    fontSize: 54,
    fontFamily: fonts.bold,
    letterSpacing: 1,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums']
  },
  bigCodeSep: {
    fontSize: 32,
    fontFamily: fonts.medium,
    color: colors.textMuted
  },
  tapCopyHint: {
    marginTop: 8,
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textSecondary
  },
  timerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 28
  },
  countdownText: {
    minWidth: 36,
    textAlign: 'right',
    color: colors.textSecondary,
    fontFamily: fonts.medium,
    fontSize: 13,
    fontVariant: ['tabular-nums']
  },
  codeHelp: {
    marginTop: 14,
    textAlign: 'center',
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.textSecondary
  },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    overflow: 'hidden'
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.pink,
    borderRadius: 2
  },
  quickActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 32
  },
  btnSecondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.accentSecondarySoft,
    borderWidth: 1,
    borderColor: colors.borderCyan
  },
  btnSecondaryText: {
    color: colors.cyan,
    fontFamily: fonts.semiBold,
    fontSize: 13
  },
  btnOutlineDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.redSoft,
    borderWidth: 1,
    borderColor: colors.redBorder
  },
  btnOutlineDangerText: {
    color: colors.red,
    fontFamily: fonts.semiBold,
    fontSize: 13
  },
  btnPrimary: {
    width: '100%',
    backgroundColor: colors.pink,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnPrimaryText: {
    color: colors.onAccent,
    fontFamily: fonts.bold,
    fontSize: 15
  },
  btnGhost: {
    marginTop: 12,
    paddingVertical: 10
  },
  btnGhostText: {
    color: colors.cyan,
    fontFamily: fonts.semiBold,
    fontSize: 13
  }
})
);
