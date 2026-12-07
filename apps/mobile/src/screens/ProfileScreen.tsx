import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { useAuth } from '../context/AuthContext';
import { DEFAULT_API_URL } from '../utils/qrAuth';
import { Avatar } from '../components/Avatar';

export const ProfileScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { user, serverUrl, wsConnected, refreshProfile, updateServerUrl, logout } = useAuth();

  const [serverDraft, setServerDraft] = useState(serverUrl);
  const [refreshing, setRefreshing] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  if (!user) return null;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshProfile();
      setStatusMsg('Profil synchronisé.');
      setTimeout(() => setStatusMsg(''), 2000);
    } finally {
      setRefreshing(false);
    }
  };

  const handleApplyServer = async (target?: string) => {
    const saved = await updateServerUrl(target ?? serverDraft);
    setServerDraft(saved);
    setStatusMsg(`Serveur mis à jour : ${saved}`);
    setTimeout(() => setStatusMsg(''), 2500);
  };

  const chfBalance = Number(user.balances?.chf ?? 0).toFixed(2);
  const vtxTokens = Number(user.tokens ?? 0);

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top + 14, 24) }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <Text style={styles.pageTitle}>Profil & Paramètres</Text>
        <TouchableOpacity style={styles.refreshBtn} onPress={handleRefresh} disabled={refreshing}>
          {refreshing ? (
            <ActivityIndicator size="small" color={colors.cyan} />
          ) : (
            <Ionicons name="refresh" size={18} color={colors.cyan} />
          )}
        </TouchableOpacity>
      </View>

      {statusMsg ? (
        <View style={styles.statusBanner}>
          <Ionicons name="checkmark-circle" size={16} color={colors.green} />
          <Text style={styles.statusBannerText}>{statusMsg}</Text>
        </View>
      ) : null}

      {/* Profile Hero Card */}
      <View style={styles.heroCard}>
        <Avatar
          uri={user.profile_pic || user.profile_picture}
          username={user.username}
          size={72}
          status="online"
          serverUrl={serverUrl}
        />
        <Text style={styles.username}>{user.username}</Text>
        <Text style={styles.email}>{user.email || 'Compte vérifié VEXT'}</Text>

        <View style={styles.wsBadge}>
          <View
            style={[styles.wsDot, { backgroundColor: wsConnected ? colors.green : colors.amber }]}
          />
          <Text style={styles.wsText}>
            {wsConnected ? 'WebSocket connecté' : 'Reconnexion WebSocket...'}
          </Text>
        </View>

        <View style={styles.statsGrid}>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{user.elo ?? 1600}</Text>
            <Text style={styles.statLabel}>ELO</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>Niv. {user.level ?? 1}</Text>
            <Text style={styles.statLabel}>{user.xp ?? 0} XP</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statVal}>{user.games_owned ?? 0}</Text>
            <Text style={styles.statLabel}>Jeux</Text>
          </View>
        </View>
      </View>

      {/* Wallet Card */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Portefeuille VEXT</Text>
        <View style={styles.walletRow}>
          <View style={styles.walletItem}>
            <Text style={styles.walletLabel}>Solde CHF</Text>
            <Text style={styles.walletAmount}>{chfBalance} CHF</Text>
          </View>
          <View style={styles.walletDivider} />
          <View style={styles.walletItem}>
            <Text style={styles.walletLabel}>Jetons VTX</Text>
            <Text style={[styles.walletAmount, { color: colors.cyan }]}>{vtxTokens} VTX</Text>
          </View>
        </View>
      </View>

      {/* Server Config */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Serveur API VEXT</Text>
        <Text style={styles.cardDesc}>
          Pointez vers la production ou votre IP locale pour tester en développement.
        </Text>
        <TextInput
          value={serverDraft}
          onChangeText={setServerDraft}
          placeholder={DEFAULT_API_URL}
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <View style={styles.serverBtns}>
          <TouchableOpacity
            style={styles.btnReset}
            onPress={() => handleApplyServer(DEFAULT_API_URL)}
          >
            <Text style={styles.btnResetText}>Réinitialiser (VPS)</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.btnApply} onPress={() => handleApplyServer()}>
            <Text style={styles.btnApplyText}>Enregistrer</Text>
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity style={styles.logoutBtn} onPress={logout} activeOpacity={0.85}>
        <Ionicons name="log-out-outline" size={20} color={colors.red} />
        <Text style={styles.logoutText}>Se déconnecter</Text>
      </TouchableOpacity>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary
  },
  content: {
    paddingHorizontal: 18,
    paddingBottom: 32,
    gap: 16
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: colors.textPrimary
  },
  refreshBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(46, 204, 113, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(46, 204, 113, 0.35)',
    padding: 10,
    borderRadius: 12
  },
  statusBannerText: {
    color: colors.green,
    fontSize: 13,
    fontWeight: '600'
  },
  heroCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.borderPink,
    padding: 20,
    alignItems: 'center'
  },
  username: {
    marginTop: 12,
    fontSize: 20,
    fontWeight: '800',
    color: colors.textPrimary
  },
  email: {
    marginTop: 3,
    fontSize: 13,
    color: colors.textSecondary
  },
  wsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border
  },
  wsDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  wsText: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '700'
  },
  statsGrid: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
    marginTop: 16
  },
  statBox: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    alignItems: 'center'
  },
  statVal: {
    color: colors.pink,
    fontSize: 16,
    fontWeight: '800'
  },
  statLabel: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: 2
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18
  },
  cardTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '800'
  },
  cardDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 4,
    marginBottom: 12,
    lineHeight: 17
  },
  walletRow: {
    flexDirection: 'row',
    marginTop: 12,
    backgroundColor: colors.bgPrimary,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 14
  },
  walletItem: {
    flex: 1,
    alignItems: 'center'
  },
  walletDivider: {
    width: 1,
    backgroundColor: colors.border
  },
  walletLabel: {
    color: colors.textMuted,
    fontSize: 12
  },
  walletAmount: {
    color: colors.pink,
    fontSize: 18,
    fontWeight: '800',
    marginTop: 4
  },
  input: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: colors.textPrimary,
    fontSize: 13,
    marginBottom: 10
  },
  serverBtns: {
    flexDirection: 'row',
    gap: 10
  },
  btnReset: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center'
  },
  btnResetText: {
    color: colors.textSecondary,
    fontWeight: '700',
    fontSize: 12
  },
  btnApply: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(122, 252, 255, 0.14)',
    borderWidth: 1,
    borderColor: colors.borderCyan,
    alignItems: 'center'
  },
  btnApplyText: {
    color: colors.cyan,
    fontWeight: '700',
    fontSize: 12
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 71, 87, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 71, 87, 0.35)',
    borderRadius: 16,
    paddingVertical: 14
  },
  logoutText: {
    color: colors.red,
    fontWeight: '800',
    fontSize: 15
  }
});
