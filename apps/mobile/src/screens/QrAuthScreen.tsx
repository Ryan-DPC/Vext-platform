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
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { apiClient } from '../services/api';
import { QrInspectedSession } from '../types/vext';
import { parseQrLoginPayload } from '../utils/qrAuth';
import { ApprovalModal } from '../components/ApprovalModal';
import { SixDigitCodeInput } from '../components/SixDigitCodeInput';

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

  // Code shown on the computer, typed here
  const [typedCode, setTypedCode] = useState('');
  const [codeChecking, setCodeChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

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

  // Typed codes resolve to the same session as the QR code, then go through the same approval.
  const submitTypedCode = useCallback(
    async (raw?: string) => {
      const digits = (raw ?? typedCode).replace(/\D/g, '');
      if (digits.length !== 6 || codeChecking || pendingSession) return;
      setCodeChecking(true);
      setCodeError(null);
      setApprovalError(null);
      try {
        const session = await apiClient.inspectQrSession({ pairingCode: digits });
        try {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch {
          // Haptics optional
        }
        setPendingSession(session);
      } catch (err: any) {
        setCodeError(err?.status === 404 ? t.auth.codeInvalid : err?.message || t.auth.codeInvalid);
      } finally {
        setCodeChecking(false);
      }
    },
    [typedCode, codeChecking, pendingSession, t]
  );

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
      setTypedCode('');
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
      setTypedCode('');
      showBanner('info', t.auth.declined);
    }
  };

  const handleExpired = () => {
    setPendingSession(null);
    setApprovalError(null);
    scanLockRef.current = false;
    setTypedCode('');
    showBanner('info', t.approval.expired);
  };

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
          <View style={styles.idleCard}>
            <View style={styles.permIconCircle}>
              <Ionicons name="desktop-outline" size={30} color={colors.pink} />
            </View>
            <Text style={styles.permTitle}>{t.auth.codeTitle}</Text>
            <Text style={styles.permDesc}>{t.auth.codeIdle}</Text>
            <View style={styles.codeInputWrap}>
              <SixDigitCodeInput
                value={typedCode}
                onChange={(val) => {
                  setTypedCode(val);
                  setCodeError(null);
                }}
                onComplete={(val) => {
                  void submitTypedCode(val);
                }}
                disabled={codeChecking || Boolean(pendingSession)}
                accent="pink"
                invalid={Boolean(codeError)}
              />
            </View>
            {codeError ? <Text style={styles.codeErrorText}>{codeError}</Text> : null}
            <TouchableOpacity
              style={[styles.btnPrimary, (codeChecking || typedCode.length !== 6) && styles.btnDisabled]}
              onPress={() => void submitTypedCode()}
              disabled={codeChecking || typedCode.length !== 6}
            >
              {codeChecking ? (
                <ActivityIndicator color={colors.onAccent} />
              ) : (
                <Text style={styles.btnPrimaryText}>{t.auth.submitCode}</Text>
              )}
            </TouchableOpacity>
          </View>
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
  codeInputWrap: {
    marginTop: 18,
    marginBottom: 6
  },
  codeErrorText: {
    color: colors.red,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8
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
  codeScroll: {
    paddingTop: 24,
    paddingBottom: 28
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
