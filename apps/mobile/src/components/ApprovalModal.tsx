import React from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { QrInspectedSession } from '../types/vext';

interface ApprovalModalProps {
  visible: boolean;
  session: QrInspectedSession | null;
  loading: boolean;
  error?: string | null;
  onApprove: () => void;
  onReject: () => void;
}

export const ApprovalModal: React.FC<ApprovalModalProps> = ({
  visible,
  session,
  loading,
  error,
  onApprove,
  onReject
}) => {
  if (!session) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onReject}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.iconCircle}>
            <Ionicons name="desktop-outline" size={30} color={colors.cyan} />
          </View>

          <Text style={styles.title}>Autoriser la connexion ?</Text>
          <Text style={styles.subtitle}>
            Un appareil demande l'accès à votre compte VEXT.
          </Text>

          <View style={styles.metaCard}>
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>Appareil</Text>
              <Text style={styles.metaValue}>{session.deviceName}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>Plateforme</Text>
              <Text style={styles.metaValue}>{session.platform}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>Adresse IP</Text>
              <Text style={styles.metaValue}>{session.ipAddress}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>Code 3 - 3</Text>
              <Text style={[styles.metaValue, styles.codeValue]}>{session.formattedCode}</Text>
            </View>
          </View>

          <View style={styles.noticeBox}>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.pink} />
            <Text style={styles.noticeText}>
              N'approuvez cette demande que si vous êtes bien à l'origine de cette connexion.
            </Text>
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.btnApprove, loading && styles.btnDisabled]}
              onPress={onApprove}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <>
                  <Ionicons name="checkmark-circle" size={20} color="#ffffff" />
                  <Text style={styles.btnApproveText}>Autoriser la connexion</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.btnReject}
              onPress={onReject}
              disabled={loading}
              activeOpacity={0.8}
            >
              <Text style={styles.btnRejectText}>Refuser</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 3, 10, 0.8)',
    justifyContent: 'flex-end'
  },
  sheet: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderColor: colors.borderPink,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 34
  },
  handle: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignSelf: 'center',
    marginBottom: 18
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(122, 252, 255, 0.1)',
    borderWidth: 1,
    borderColor: colors.borderCyan,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 14
  },
  title: {
    fontSize: 21,
    fontWeight: '800',
    color: colors.textPrimary,
    textAlign: 'center'
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 18
  },
  metaCard: {
    backgroundColor: colors.bgPrimary,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 6,
    marginBottom: 14
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.06)'
  },
  metaLabel: {
    fontSize: 13,
    color: colors.textMuted
  },
  metaValue: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    maxWidth: '62%'
  },
  codeValue: {
    color: colors.pink,
    fontSize: 15,
    letterSpacing: 1.5
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(255, 126, 179, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 126, 179, 0.2)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14
  },
  noticeText: {
    flex: 1,
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 71, 87, 0.14)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12
  },
  errorText: {
    flex: 1,
    color: colors.red,
    fontSize: 13
  },
  actions: {
    gap: 10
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
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 15
  },
  btnReject: {
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 71, 87, 0.4)',
    backgroundColor: 'rgba(255, 71, 87, 0.08)'
  },
  btnRejectText: {
    color: colors.red,
    fontWeight: '700',
    fontSize: 14
  },
  btnDisabled: {
    opacity: 0.65
  }
});
