import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { apiClient } from '../services/api';
import { QrInspectedSession, QuickCodePayload } from '../types/vext';
import { formatThreeThreeCode, parseQrLoginPayload } from '../utils/qrAuth';
import { SixDigitCodeInput } from '../components/SixDigitCodeInput';
import { ApprovalModal } from '../components/ApprovalModal';

type QrScreenMode = 'scanner' | 'code';

export const QrAuthScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<QrScreenMode>('scanner');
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
  const [revokedManually, setRevokedManually] = useState(false);

  // Desktop -> Mobile manual 3-3 pairing code state
  const [desktopCode, setDesktopCode] = useState('');

  const showBanner = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setBanner({ type, text });
  }, []);

  const fetchQuickCode = useCallback(async () => {
    setRevokedManually(false);
    setQuickLoading(true);
    try {
      const payload = await apiClient.generateQuickCode();
      setQuickCode(payload);
      setSecondsLeft(payload.expiresIn || 90);
      setCopied(false);
    } catch (err: any) {
      setRevokedManually(true);
      showBanner('error', err?.message || 'Impossible de générer un code 3 - 3.');
    } finally {
      setQuickLoading(false);
    }
  }, [showBanner]);

  // Countdown tick for mobile 3-3 quick code
  useEffect(() => {
    if (!quickCode || secondsLeft <= 0) return;
    const id = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [quickCode, secondsLeft]);

  // Auto-generate quick code when user enters 3-3 tab if none active
  useEffect(() => {
    if (mode === 'code' && !revokedManually && (!quickCode || secondsLeft <= 0) && !quickLoading) {
      void fetchQuickCode();
    }
  }, [mode, revokedManually, quickCode, secondsLeft, quickLoading, fetchQuickCode]);

  const handleBarcodeScanned = async (result: BarcodeScanningResult) => {
    if (scanLockRef.current || pendingSession || inspecting) return;
    scanLockRef.current = true;

    const parsed = parseQrLoginPayload(result.data);
    if (!parsed) {
      showBanner('error', 'Ce QR code n\'est pas un QR code de connexion VEXT.');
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
      showBanner('error', err?.message || 'QR code invalide ou expiré.');
      setTimeout(() => {
        scanLockRef.current = false;
      }, 1600);
    } finally {
      setInspecting(false);
    }
  };

  const handleInspectDesktopCode = async (digitsOverride?: string) => {
    const target = (digitsOverride ?? desktopCode).replace(/\D/g, '');
    if (target.length !== 6) {
      showBanner('error', 'Veuillez saisir les 6 chiffres du code affiché sur le PC.');
      return;
    }

    setInspecting(true);
    setBanner(null);
    setApprovalError(null);
    try {
      const session = await apiClient.inspectQrSession({ pairingCode: target });
      setPendingSession(session);
    } catch (err: any) {
      showBanner('error', err?.message || 'Code 3 - 3 introuvable ou expiré.');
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
      setDesktopCode('');
      scanLockRef.current = false;
      showBanner('success', 'Connexion approuvée ! Votre appareil est maintenant connecté.');
    } catch (err: any) {
      setApprovalError(err?.message || 'Impossible de valider la connexion.');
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
      setDesktopCode('');
      scanLockRef.current = false;
      showBanner('info', 'Demande de connexion refusée.');
    }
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
    setRevokedManually(true);
    setQuickLoading(true);
    try {
      await apiClient.revokeQuickCode();
      setQuickCode(null);
      setSecondsLeft(0);
      showBanner('info', 'Code rapide révoqué.');
    } catch (err: any) {
      showBanner('error', err?.message || 'Erreur lors de la révocation.');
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

  return (
    <View style={[styles.root, { paddingTop: Math.max(insets.top + 10, 20) }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Connexion rapide</Text>
          <Text style={styles.headerSubtitle}>QR Code ou Code à 6 chiffres (3 - 3)</Text>
        </View>
        <View style={styles.shieldPill}>
          <Ionicons name="shield-checkmark" size={14} color={colors.cyan} />
          <Text style={styles.shieldText}>VEXT Auth</Text>
        </View>
      </View>

      {/* Segmented Mode Control */}
      <View style={styles.segmentBar}>
        <TouchableOpacity
          style={[styles.segmentBtn, mode === 'scanner' && styles.segmentBtnActive]}
          onPress={() => setMode('scanner')}
        >
          <Ionicons
            name="qr-code-outline"
            size={18}
            color={mode === 'scanner' ? colors.textPrimary : colors.textSecondary}
          />
          <Text style={[styles.segmentText, mode === 'scanner' && styles.segmentTextActive]}>
            Scanner QR
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.segmentBtn, mode === 'code' && styles.segmentBtnActive]}
          onPress={() => setMode('code')}
        >
          <Ionicons
            name="keypad-outline"
            size={18}
            color={mode === 'code' ? colors.textPrimary : colors.textSecondary}
          />
          <Text style={[styles.segmentText, mode === 'code' && styles.segmentTextActive]}>
            Code 3 - 3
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
              <Text style={styles.permTitle}>Accès à la caméra requis</Text>
              <Text style={styles.permDesc}>
                Autorisez la caméra pour scanner instantanément le QR code affiché sur le launcher PC VEXT.
              </Text>
              <TouchableOpacity style={styles.btnPrimary} onPress={requestPermission}>
                <Text style={styles.btnPrimaryText}>Autoriser la caméra</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnGhost} onPress={() => setMode('code')}>
                <Text style={styles.btnGhostText}>Utiliser le code 3 - 3 à la place</Text>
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
                      <ActivityIndicator color="#ffffff" size="small" />
                      <Text style={styles.inspectingText}>Lecture de la session...</Text>
                    </View>
                  ) : null}

                  <TouchableOpacity
                    style={[styles.torchBtn, torchOn && styles.torchBtnActive]}
                    onPress={() => setTorchOn((prev) => !prev)}
                  >
                    <Ionicons
                      name={torchOn ? 'flash' : 'flash-outline'}
                      size={20}
                      color={torchOn ? colors.bgPrimary : '#ffffff'}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={styles.scanHint}>
                Placez le QR code du launcher PC dans le cadre pour vous connecter instantanément.
              </Text>

              <TouchableOpacity style={styles.manualLinkBtn} onPress={() => setMode('code')}>
                <Ionicons name="keypad-outline" size={16} color={colors.cyan} />
                <Text style={styles.manualLinkText}>
                  Saisir le code 3 - 3 manuellement
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.codeScroll} showsVerticalScrollIndicator={false}>
          {/* Section 1: Mobile -> Desktop Steam-Guard style 3-3 code */}
          <View style={styles.quickCard}>
            <View style={styles.cardTopRow}>
              <View style={styles.cardBadgePink}>
                <Ionicons name="key-outline" size={14} color={colors.pink} />
                <Text style={styles.cardBadgePinkText}>Mobile → PC</Text>
              </View>
              <Text style={styles.countdownText}>
                {secondsLeft > 0 ? `${secondsLeft}s` : 'Expiré'}
              </Text>
            </View>

            <Text style={styles.cardTitle}>Votre code rapide 3 - 3</Text>
            <Text style={styles.cardSubtitle}>
              Tapez ce code sur l'onglet « Code 3 - 3 » du launcher PC pour vous connecter sans mot de passe.
            </Text>

            <TouchableOpacity
              style={styles.bigCodeDisplay}
              onPress={handleCopyQuickCode}
              activeOpacity={0.85}
              disabled={!quickCode || secondsLeft <= 0}
            >
              {quickLoading && !quickCode ? (
                <ActivityIndicator color={colors.pink} />
              ) : (
                <View style={styles.bigCodeRow}>
                  <Text style={styles.bigCodeDigits}>{splitLeft}</Text>
                  <Text style={styles.bigCodeSep}>—</Text>
                  <Text style={styles.bigCodeDigits}>{splitRight}</Text>
                </View>
              )}
              <Text style={styles.tapCopyHint}>
                {copied
                  ? '✓ Code copié dans le presse-papiers'
                  : quickCode && secondsLeft > 0
                    ? `Touchez pour copier (${formatThreeThreeCode(quickCode.code)})`
                    : 'Appuyez sur Nouveau code'}
              </Text>
            </TouchableOpacity>

            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
            </View>

            <View style={styles.quickActionsRow}>
              <TouchableOpacity
                style={styles.btnSecondary}
                onPress={fetchQuickCode}
                disabled={quickLoading}
              >
                <Ionicons name="refresh" size={16} color={colors.cyan} />
                <Text style={styles.btnSecondaryText}>Nouveau code</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.btnOutlineDanger}
                onPress={handleRevokeQuickCode}
                disabled={quickLoading || !quickCode}
              >
                <Ionicons name="close-circle-outline" size={16} color={colors.red} />
                <Text style={styles.btnOutlineDangerText}>Révoquer</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Section 2: Desktop -> Mobile manual 3-3 pairing */}
          <View style={styles.pairCard}>
            <View style={styles.cardTopRow}>
              <View style={styles.cardBadgeCyan}>
                <Ionicons name="desktop-outline" size={14} color={colors.cyan} />
                <Text style={styles.cardBadgeCyanText}>PC → Mobile</Text>
              </View>
            </View>

            <Text style={styles.cardTitle}>Connecter un PC via son code 3 - 3</Text>
            <Text style={styles.cardSubtitle}>
              Saisissez le code à 6 chiffres affiché sous le QR code du launcher PC.
            </Text>

            <View style={styles.pairInputWrap}>
              <SixDigitCodeInput
                value={desktopCode}
                onChange={setDesktopCode}
                onComplete={(digits) => {
                  void handleInspectDesktopCode(digits);
                }}
                disabled={inspecting}
                accent="cyan"
              />
            </View>

            <TouchableOpacity
              style={[
                styles.btnPrimary,
                (inspecting || desktopCode.replace(/\D/g, '').length !== 6) && styles.btnDisabled
              ]}
              onPress={() => handleInspectDesktopCode()}
              disabled={inspecting || desktopCode.replace(/\D/g, '').length !== 6}
            >
              {inspecting ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.btnPrimaryText}>VÉRIFIER L'APPAREIL</Text>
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
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: 18
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: colors.textPrimary
  },
  headerSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2
  },
  shieldPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(122, 252, 255, 0.1)',
    borderWidth: 1,
    borderColor: colors.borderCyan,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999
  },
  shieldText: {
    color: colors.cyan,
    fontSize: 11,
    fontWeight: '700'
  },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: colors.bgCard,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 4,
    gap: 6,
    marginBottom: 14
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 12
  },
  segmentBtnActive: {
    backgroundColor: 'rgba(255, 126, 179, 0.2)',
    borderWidth: 1,
    borderColor: colors.borderPink
  },
  segmentText: {
    color: colors.textSecondary,
    fontWeight: '700',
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
    backgroundColor: 'rgba(46, 204, 113, 0.12)',
    borderColor: 'rgba(46, 204, 113, 0.35)'
  },
  bannerError: {
    backgroundColor: 'rgba(255, 71, 87, 0.14)',
    borderColor: 'rgba(255, 71, 87, 0.35)'
  },
  bannerInfo: {
    backgroundColor: 'rgba(122, 252, 255, 0.1)',
    borderColor: colors.borderCyan
  },
  bannerText: {
    flex: 1,
    color: colors.textPrimary,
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
    backgroundColor: 'rgba(255, 126, 179, 0.12)',
    borderWidth: 1,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16
  },
  permTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 8
  },
  permDesc: {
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
    height: 360,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: colors.borderCyan,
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
    borderColor: colors.pink
  },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 12 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 12 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 12 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 12 },
  torchBtn: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(15, 10, 21, 0.72)',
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
    backgroundColor: 'rgba(15, 10, 21, 0.85)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999
  },
  inspectingText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700'
  },
  scanHint: {
    marginTop: 14,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: 10
  },
  manualLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.borderCyan
  },
  manualLinkText: {
    color: colors.cyan,
    fontSize: 13,
    fontWeight: '700'
  },
  codeScroll: {
    gap: 16,
    paddingBottom: 28
  },
  quickCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.borderPink,
    padding: 18
  },
  pairCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10
  },
  cardBadgePink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 126, 179, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  cardBadgePinkText: {
    color: colors.pink,
    fontSize: 11,
    fontWeight: '800'
  },
  cardBadgeCyan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(122, 252, 255, 0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  cardBadgeCyanText: {
    color: colors.cyan,
    fontSize: 11,
    fontWeight: '800'
  },
  countdownText: {
    color: colors.cyan,
    fontWeight: '800',
    fontSize: 13
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary
  },
  cardSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 18,
    marginTop: 4
  },
  bigCodeDisplay: {
    marginTop: 14,
    backgroundColor: colors.bgPrimary,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 18,
    paddingHorizontal: 14,
    alignItems: 'center'
  },
  bigCodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  bigCodeDigits: {
    fontSize: 34,
    fontWeight: '900',
    letterSpacing: 4,
    color: colors.pink
  },
  bigCodeSep: {
    fontSize: 28,
    fontWeight: '900',
    color: colors.cyan
  },
  tapCopyHint: {
    marginTop: 8,
    fontSize: 12,
    color: colors.textSecondary
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    marginTop: 12,
    overflow: 'hidden'
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.cyan,
    borderRadius: 2
  },
  quickActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14
  },
  btnSecondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(122, 252, 255, 0.1)',
    borderWidth: 1,
    borderColor: colors.borderCyan
  },
  btnSecondaryText: {
    color: colors.cyan,
    fontWeight: '700',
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
    backgroundColor: 'rgba(255, 71, 87, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 71, 87, 0.35)'
  },
  btnOutlineDangerText: {
    color: colors.red,
    fontWeight: '700',
    fontSize: 13
  },
  pairInputWrap: {
    marginVertical: 16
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
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 14,
    letterSpacing: 0.8
  },
  btnDisabled: {
    opacity: 0.45
  },
  btnGhost: {
    marginTop: 12,
    paddingVertical: 10
  },
  btnGhostText: {
    color: colors.cyan,
    fontWeight: '700',
    fontSize: 13
  }
});
