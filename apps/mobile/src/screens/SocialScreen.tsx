import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  RefreshControl,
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
import { apiClient } from '../services/api';
import { mobileSocket } from '../services/socket';
import { Friend, FriendRequest, Group, UserSearchResult } from '../types/vext';
import { sortFriendsByPresence } from '../utils/qrAuth';
import { Avatar } from '../components/Avatar';

type SocialTab = 'friends' | 'requests' | 'groups' | 'add';

interface SocialScreenProps {
  onOpenFriendChat: (friend: Friend) => void;
  onOpenGroupChat: (group: Group) => void;
  onRequestsCountChange?: (count: number) => void;
}

export const SocialScreen: React.FC<SocialScreenProps> = ({
  onOpenFriendChat,
  onOpenGroupChat,
  onRequestsCountChange
}) => {
  const insets = useSafeAreaInsets();
  const { serverUrl, wsConnected } = useAuth();

  const [tab, setTab] = useState<SocialTab>('friends');
  const [friends, setFriends] = useState<Friend[]>([]);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [filterText, setFilterText] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Add friend search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create group modal
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [friendList, reqList, groupList] = await Promise.all([
        apiClient.getFriends(),
        apiClient.getFriendRequests(),
        apiClient.getMyGroups()
      ]);
      setFriends(sortFriendsByPresence(friendList));
      setRequests(reqList);
      setGroups(groupList);
      onRequestsCountChange?.(reqList.length);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Impossible de charger le social.' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onRequestsCountChange]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Real-time WebSocket listeners
  useEffect(() => {
    const unsubStatus = mobileSocket.on('friend:status-changed', (data: any) => {
      if (!data?.userId) return;
      setFriends((prev) =>
        sortFriendsByPresence(
          prev.map((f) => {
            if (f.id !== data.userId) return f;
            const status = f.is_bot && data.status === 'offline' ? 'online' : data.status;
            return {
              ...f,
              status,
              currentGame: status === 'in-game' ? data.gameName || f.currentGame || null : null,
              platform: status === 'in-game' ? data.platform ?? null : null,
              details: status === 'in-game' ? data.details ?? null : null
            };
          })
        )
      );
    });

    const unsubReqSent = mobileSocket.on('friend:request-sent', () => {
      void loadAll();
    });

    const unsubReqAcc = mobileSocket.on('friend:request-accepted-notification', () => {
      void loadAll();
    });

    return () => {
      unsubStatus();
      unsubReqSent();
      unsubReqAcc();
    };
  }, [loadAll]);

  // Debounced user search for Add Friend tab
  useEffect(() => {
    if (tab !== 'add') return;
    const clean = searchQuery.trim();
    if (!clean) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const users = await apiClient.searchUsers(clean);
          setSearchResults(users.slice(0, 12));
        } catch {
          setSearchResults([]);
        } finally {
          setSearching(false);
        }
      })();
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery, tab]);

  const onRefresh = () => {
    setRefreshing(true);
    void loadAll();
  };

  const handleAccept = async (requestId: string) => {
    try {
      await apiClient.acceptFriendRequest(requestId);
      setFeedback({ type: 'success', text: 'Demande d\'ami acceptée !' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Erreur lors de l\'acceptation.' });
    }
  };

  const handleReject = async (requestId: string) => {
    try {
      await apiClient.rejectFriendRequest(requestId);
      setFeedback({ type: 'success', text: 'Demande refusée.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Erreur lors du refus.' });
    }
  };

  const handleSendFriendRequest = async (target: UserSearchResult) => {
    try {
      await apiClient.sendFriendRequest(target.id);
      setSentIds((prev) => ({ ...prev, [target.id]: true }));
      setFeedback({ type: 'success', text: `Demande envoyée à ${target.username}` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Impossible d\'envoyer la demande.' });
    }
  };

  const handleCreateGroup = async () => {
    if (!newGroupName.trim()) return;
    setCreatingGroup(true);
    try {
      await apiClient.createGroup(newGroupName, newGroupDesc);
      setNewGroupName('');
      setNewGroupDesc('');
      setShowGroupModal(false);
      setFeedback({ type: 'success', text: 'Groupe créé avec succès.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Erreur création de groupe.' });
    } finally {
      setCreatingGroup(false);
    }
  };

  const onlineCount = useMemo(
    () => friends.filter((f) => f.status !== 'offline').length,
    [friends]
  );

  const filteredFriends = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter((f) => f.username.toLowerCase().includes(q));
  }, [friends, filterText]);

  const filteredGroups = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, filterText]);

  const subTabs: { key: SocialTab; label: string; count?: number }[] = [
    { key: 'friends', label: 'Amis', count: friends.length },
    { key: 'requests', label: 'Demandes', count: requests.length },
    { key: 'groups', label: 'Groupes', count: groups.length },
    { key: 'add', label: 'Ajouter' }
  ];

  return (
    <View style={[styles.root, { paddingTop: Math.max(insets.top + 10, 20) }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Social Hub</Text>
          <Text style={styles.subtitle}>
            {onlineCount} en ligne · {friends.length} ami{friends.length > 1 ? 's' : ''}
          </Text>
        </View>

        <View style={[styles.wsPill, wsConnected ? styles.wsOnline : styles.wsOffline]}>
          <View
            style={[
              styles.wsDot,
              { backgroundColor: wsConnected ? colors.green : colors.textMuted }
            ]}
          />
          <Text style={styles.wsText}>{wsConnected ? 'Temps réel' : 'Hors WS'}</Text>
        </View>
      </View>

      {/* Sub-navigation Tabs */}
      <View style={styles.tabsRow}>
        {subTabs.map((item) => {
          const active = tab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.tabBtn, active && styles.tabBtnActive]}
              onPress={() => {
                setTab(item.key);
                setFeedback(null);
              }}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text>
              {item.count !== undefined && item.count > 0 ? (
                <View
                  style={[
                    styles.tabBadge,
                    item.key === 'requests' && styles.tabBadgeAlert
                  ]}
                >
                  <Text style={styles.tabBadgeText}>{item.count}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </View>

      {feedback ? (
        <View
          style={[
            styles.feedbackBanner,
            feedback.type === 'success' ? styles.fbSuccess : styles.fbError
          ]}
        >
          <Text style={styles.fbText}>{feedback.text}</Text>
          <TouchableOpacity onPress={() => setFeedback(null)}>
            <Ionicons name="close" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Filter box for friends/groups */}
      {tab === 'friends' || tab === 'groups' ? (
        <View style={styles.searchWrap}>
          <Ionicons name="search" size={16} color={colors.textMuted} />
          <TextInput
            value={filterText}
            onChangeText={setFilterText}
            placeholder={tab === 'friends' ? 'Filtrer mes amis...' : 'Filtrer mes groupes...'}
            placeholderTextColor={colors.textMuted}
            style={styles.searchInput}
          />
        </View>
      ) : null}

      {loading ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={colors.pink} />
        </View>
      ) : tab === 'friends' ? (
        <FlatList
          data={filteredFriends}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.pink}
            />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="people-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>Aucun ami trouvé</Text>
              <Text style={styles.emptySub}>
                Utilisez l'onglet « Ajouter » pour rechercher des joueurs VEXT.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.listCard}
              onPress={() => onOpenFriendChat(item)}
              activeOpacity={0.8}
            >
              <Avatar
                uri={item.profile_pic}
                username={item.username}
                status={item.status}
                serverUrl={serverUrl}
              />
              <View style={styles.cardBody}>
                <Text style={styles.cardName} numberOfLines={1}>
                  {item.username}
                </Text>
                {item.currentGame ? (
                  <View style={styles.gamePill}>
                    <Ionicons name="game-controller" size={11} color={colors.pink} />
                    <Text style={styles.gamePillText} numberOfLines={1}>
                      En jeu : {item.currentGame}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.cardStatus}>
                    {item.status === 'online' ? 'En ligne' : 'Hors ligne'}
                  </Text>
                )}
              </View>
              <View style={styles.chatIconBtn}>
                <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.cyan} />
              </View>
            </TouchableOpacity>
          )}
        />
      ) : tab === 'requests' ? (
        <FlatList
          data={requests}
          keyExtractor={(item) => item.request_id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.pink}
            />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="mail-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>Aucune demande en attente</Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.listCard}>
              <Avatar uri={item.profile_pic} username={item.username} serverUrl={serverUrl} />
              <View style={styles.cardBody}>
                <Text style={styles.cardName}>{item.username}</Text>
                <Text style={styles.cardStatus}>Souhaite vous ajouter</Text>
              </View>
              <View style={styles.reqActions}>
                <TouchableOpacity
                  style={styles.acceptBtn}
                  onPress={() => handleAccept(item.request_id)}
                >
                  <Ionicons name="checkmark" size={18} color={colors.green} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.rejectBtn}
                  onPress={() => handleReject(item.request_id)}
                >
                  <Ionicons name="close" size={18} color={colors.red} />
                </TouchableOpacity>
              </View>
            </View>
          )}
        />
      ) : tab === 'groups' ? (
        <View style={styles.flex}>
          <TouchableOpacity
            style={styles.createGroupBtn}
            onPress={() => setShowGroupModal(true)}
          >
            <Ionicons name="add-circle" size={18} color="#ffffff" />
            <Text style={styles.createGroupText}>Nouveau groupe</Text>
          </TouchableOpacity>

          <FlatList
            data={filteredGroups}
            keyExtractor={(item) => item.id}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={colors.pink}
              />
            }
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons name="chatbubbles-outline" size={40} color={colors.textMuted} />
                <Text style={styles.emptyTitle}>Aucun groupe</Text>
                <Text style={styles.emptySub}>Créez un groupe pour discuter avec vos amis.</Text>
              </View>
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.listCard}
                onPress={() => onOpenGroupChat(item)}
                activeOpacity={0.8}
              >
                <View style={styles.groupIcon}>
                  <Ionicons name="people" size={20} color={colors.pink} />
                </View>
                <View style={styles.cardBody}>
                  <Text style={styles.cardName}>{item.name}</Text>
                  <Text style={styles.cardStatus}>
                    {item.members.length} membre{item.members.length > 1 ? 's' : ''}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            )}
          />
        </View>
      ) : (
        <View style={styles.flex}>
          <View style={styles.searchWrap}>
            <Ionicons name="person-add-outline" size={16} color={colors.cyan} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Rechercher Pseudo#1234..."
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.searchInput}
            />
            {searching ? <ActivityIndicator size="small" color={colors.pink} /> : null}
          </View>

          <FlatList
            data={searchResults}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons name="search-outline" size={38} color={colors.textMuted} />
                <Text style={styles.emptyTitle}>
                  {searchQuery.trim() ? 'Aucun joueur trouvé' : 'Rechercher un joueur'}
                </Text>
                <Text style={styles.emptySub}>
                  Tapez un pseudo VEXT pour lui envoyer une demande d'ami.
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const sent = Boolean(sentIds[item.id]);
              return (
                <View style={styles.listCard}>
                  <Avatar uri={item.profile_pic} username={item.username} serverUrl={serverUrl} />
                  <View style={styles.cardBody}>
                    <Text style={styles.cardName}>{item.username}</Text>
                    <Text style={styles.cardStatus}>ELO {item.elo ?? 1600}</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.addBtn, sent && styles.addBtnSent]}
                    disabled={sent}
                    onPress={() => handleSendFriendRequest(item)}
                  >
                    <Text style={styles.addBtnText}>{sent ? 'Envoyée' : 'Ajouter'}</Text>
                  </TouchableOpacity>
                </View>
              );
            }}
          />
        </View>
      )}

      {/* Create Group Modal */}
      <Modal
        visible={showGroupModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowGroupModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Créer un groupe</Text>
            <TextInput
              value={newGroupName}
              onChangeText={setNewGroupName}
              placeholder="Nom du groupe"
              placeholderTextColor={colors.textMuted}
              style={styles.modalInput}
            />
            <TextInput
              value={newGroupDesc}
              onChangeText={setNewGroupDesc}
              placeholder="Description (optionnel)"
              placeholderTextColor={colors.textMuted}
              style={[styles.modalInput, styles.modalTextarea]}
              multiline
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => setShowGroupModal(false)}
              >
                <Text style={styles.modalCancelText}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSubmit, (!newGroupName.trim() || creatingGroup) && { opacity: 0.5 }]}
                disabled={!newGroupName.trim() || creatingGroup}
                onPress={handleCreateGroup}
              >
                {creatingGroup ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <Text style={styles.modalSubmitText}>Créer</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1
  },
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
  title: {
    fontSize: 22,
    fontWeight: '900',
    color: colors.textPrimary
  },
  subtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2
  },
  wsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1
  },
  wsOnline: {
    backgroundColor: 'rgba(46, 204, 113, 0.1)',
    borderColor: 'rgba(46, 204, 113, 0.35)'
  },
  wsOffline: {
    backgroundColor: colors.bgCard,
    borderColor: colors.border
  },
  wsDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  wsText: {
    color: colors.textPrimary,
    fontSize: 11,
    fontWeight: '700'
  },
  tabsRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border
  },
  tabBtnActive: {
    backgroundColor: 'rgba(255, 126, 179, 0.18)',
    borderColor: colors.borderPink
  },
  tabText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '700'
  },
  tabTextActive: {
    color: colors.textPrimary
  },
  tabBadge: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 1
  },
  tabBadgeAlert: {
    backgroundColor: colors.pink
  },
  tabBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800'
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1
  },
  fbSuccess: {
    backgroundColor: 'rgba(46, 204, 113, 0.12)',
    borderColor: 'rgba(46, 204, 113, 0.3)'
  },
  fbError: {
    backgroundColor: 'rgba(255, 71, 87, 0.14)',
    borderColor: 'rgba(255, 71, 87, 0.35)'
  },
  fbText: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 12,
    marginRight: 8
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 44,
    marginBottom: 12
  },
  searchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  listContent: {
    gap: 10,
    paddingBottom: 24
  },
  listCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.bgCard,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12
  },
  cardBody: {
    flex: 1
  },
  cardName: {
    color: colors.textPrimary,
    fontSize: 15,
    fontWeight: '700'
  },
  cardStatus: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 2
  },
  gamePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 3
  },
  gamePillText: {
    color: colors.pink,
    fontSize: 12,
    fontWeight: '700'
  },
  chatIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(122, 252, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  reqActions: {
    flexDirection: 'row',
    gap: 8
  },
  acceptBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(46, 204, 113, 0.18)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  rejectBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 71, 87, 0.18)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  createGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.pink,
    borderRadius: 14,
    paddingVertical: 11,
    marginBottom: 12
  },
  createGroupText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 13
  },
  groupIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 126, 179, 0.12)',
    borderWidth: 1,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center'
  },
  addBtn: {
    backgroundColor: 'rgba(122, 252, 255, 0.14)',
    borderWidth: 1,
    borderColor: colors.borderCyan,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8
  },
  addBtnSent: {
    opacity: 0.5
  },
  addBtnText: {
    color: colors.cyan,
    fontWeight: '700',
    fontSize: 12
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: 20,
    gap: 8
  },
  emptyTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '700'
  },
  emptySub: {
    color: colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 3, 10, 0.78)',
    justifyContent: 'center',
    padding: 22
  },
  modalCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.borderPink,
    padding: 20
  },
  modalTitle: {
    color: colors.textPrimary,
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 14
  },
  modalInput: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    color: colors.textPrimary,
    fontSize: 14,
    marginBottom: 12
  },
  modalTextarea: {
    minHeight: 80,
    textAlignVertical: 'top'
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4
  },
  modalCancel: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center'
  },
  modalCancelText: {
    color: colors.textSecondary,
    fontWeight: '700'
  },
  modalSubmit: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.pink,
    alignItems: 'center'
  },
  modalSubmitText: {
    color: '#ffffff',
    fontWeight: '800'
  }
});
