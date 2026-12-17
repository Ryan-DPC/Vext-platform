import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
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
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../services/api';
import { mobileSocket } from '../services/socket';
import { Friend, FriendRequest, FriendStatus, Group, UserSearchResult } from '../types/vext';
import { sortFriendsByPresence } from '../utils/qrAuth';
import { updateMemberPresenceInGroups, upsertGroupInList } from '../utils/groupHelpers';
import { Avatar } from '../components/Avatar';

export type SocialTab = 'friends' | 'requests' | 'groups' | 'add';

interface SocialScreenProps {
  onOpenFriendChat: (friend: Friend) => void;
  onOpenGroupChat: (group: Group) => void;
  onRequestsCountChange?: (count: number) => void;
  /** Sub-tab to show once (e.g. after tapping a friend-request notification). */
  focusTab?: SocialTab | null;
  onFocusHandled?: () => void;
}

export const SocialScreen: React.FC<SocialScreenProps> = ({
  onOpenFriendChat,
  onOpenGroupChat,
  onRequestsCountChange,
  focusTab,
  onFocusHandled
}) => {
  const { user, serverUrl, wsConnected } = useAuth();
  const styles = useStyles();
  const { colors, t } = usePrefs();

  const [tab, setTab] = useState<SocialTab>(focusTab || 'friends');

  useEffect(() => {
    if (!focusTab) return;
    setTab(focusTab);
    onFocusHandled?.();
  }, [focusTab, onFocusHandled]);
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

  const loadAll = useCallback(async (silent = false) => {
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
      if (!silent) setFeedback({ type: 'error', text: err?.message || t.social.loadError });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onRequestsCountChange, t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Live updates come from the WebSocket; while it is down, refresh periodically, and resync
  // when it reconnects or when the app comes back to the foreground.
  useEffect(() => {
    if (wsConnected) {
      void loadAll(true);
      return;
    }
    const timer = setInterval(() => void loadAll(true), 15000);
    return () => clearInterval(timer);
  }, [wsConnected, loadAll]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void loadAll(true);
    });
    return () => sub.remove();
  }, [loadAll]);

  // Real-time WebSocket listeners
  useEffect(() => {
    const forgetSentRequests = (userIds: unknown[]) => {
      setSentIds((prev) => {
        const next = { ...prev };
        userIds.forEach((id) => {
          if (typeof id === 'string') delete next[id];
        });
        return next;
      });
    };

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
      setGroups((prev) =>
        updateMemberPresenceInGroups(
          prev,
          String(data.userId),
          data.status as FriendStatus,
          data.gameName
        )
      );
    });

    const unsubReqSent = mobileSocket.on('friend:request-sent', () => {
      void loadAll(true);
    });

    const unsubReqAcc = mobileSocket.on('friend:request-accepted-notification', () => {
      void loadAll(true);
    });

    const unsubReqRejected = mobileSocket.on('friend:request-rejected', (data: any) => {
      if (data?.requestId) {
        setRequests((prev) => prev.filter((r) => r.request_id !== data.requestId));
      }
      // The requester may send a new request to that user from the Add tab.
      forgetSentRequests([data?.fromUserId]);
      void loadAll(true);
    });

    const unsubRemoved = mobileSocket.on('friend:removed', (data: any) => {
      const ids = new Set([data?.fromUserId, data?.friendId].filter(Boolean));
      setFriends((prev) => prev.filter((f) => !ids.has(f.id)));
      forgetSentRequests([...ids]);
      void loadAll(true);
    });

    const unsubGroupJoined = mobileSocket.on('group:member-joined', (data: any) => {
      if (data?.group?.id) {
        setGroups((prev) => upsertGroupInList(prev, data.group));
        return;
      }
      if (data?.groupId) {
        void loadAll(true);
      }
    });

    const unsubGroupLeft = mobileSocket.on('group:member-left', (data: any) => {
      const groupId = data?.groupId ? String(data.groupId) : data?.group?.id ? String(data.group.id) : '';
      if (!groupId) return;

      if (data?.userId && user?.id && String(data.userId) === String(user.id)) {
        setGroups((prev) => prev.filter((g) => g.id !== groupId));
        return;
      }
      if (data?.group?.id) {
        setGroups((prev) => upsertGroupInList(prev, data.group));
        return;
      }
      void loadAll(true);
    });

    const unsubGroupDeleted = mobileSocket.on('group:deleted', (data: any) => {
      if (!data?.groupId) return;
      const groupId = String(data.groupId);
      setGroups((prev) => prev.filter((g) => g.id !== groupId));
    });

    return () => {
      unsubStatus();
      unsubReqSent();
      unsubReqAcc();
      unsubReqRejected();
      unsubRemoved();
      unsubGroupJoined();
      unsubGroupLeft();
      unsubGroupDeleted();
    };
  }, [loadAll, user?.id]);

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
      setFeedback({ type: 'success', text: t.social.requestAccepted });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || t.social.acceptError });
    }
  };

  const handleReject = async (requestId: string) => {
    try {
      await apiClient.rejectFriendRequest(requestId);
      setFeedback({ type: 'success', text: t.social.requestDeclined });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || t.social.declineError });
    }
  };

  const handleSendFriendRequest = async (target: UserSearchResult) => {
    try {
      await apiClient.sendFriendRequest(target.id);
      setSentIds((prev) => ({ ...prev, [target.id]: true }));
      setFeedback({ type: 'success', text: t.social.requestSentTo(target.username) });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || t.social.sendError });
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
      setFeedback({ type: 'success', text: t.social.groupCreated });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || t.social.groupCreateError });
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleRemoveFriend = (friend: Friend) => {
    Alert.alert(
      t.social.removeFriendTitle,
      t.social.removeFriendConfirm(friend.username),
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.social.remove,
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await apiClient.removeFriend(friend.id);
                setFriends((prev) => prev.filter((f) => f.id !== friend.id));
                setFeedback({ type: 'success', text: t.social.friendRemoved(friend.username) });
              } catch (err: any) {
                setFeedback({ type: 'error', text: err?.message || t.social.removeFriendError });
              }
            })();
          }
        }
      ]
    );
  };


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
    { key: 'friends', label: t.social.friends, count: friends.length },
    { key: 'requests', label: t.social.requests, count: requests.length },
    { key: 'groups', label: t.social.groups, count: groups.length }
  ];

  const selectTab = (next: SocialTab) => {
    setTab(next);
    setFeedback(null);
  };

  // iOS-style grouped list: one card, rows separated by hairlines
  const groupedRow = (index: number, total: number) => [
    styles.row,
    index === 0 && styles.rowFirst,
    index === total - 1 && styles.rowLast
  ];

  const RowDivider = ({ index, total }: { index: number; total: number }) =>
    index < total - 1 ? <View style={styles.rowDivider} /> : null;

  return (
    <View style={styles.root}>
      {/* Sub-navigation Tabs */}
      <View style={styles.tabsRow} accessibilityRole="tablist">
        {subTabs.map((item) => {
          const active = tab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.tabBtn, active && styles.tabBtnActive]}
              onPress={() => selectTab(item.key)}
              activeOpacity={0.7}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text>
              {item.count !== undefined && item.count > 0 ? (
                <View
                  style={[
                    styles.tabBadge,
                    item.key === 'requests' && styles.tabBadgeAlert
                  ]}
                >
                  <Text
                    style={[
                      styles.tabBadgeText,
                      item.key === 'requests' && styles.tabBadgeTextAlert
                    ]}
                  >
                    {item.count}
                  </Text>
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

      {/* Filter box for friends/groups, with a contextual "+" action */}
      {tab === 'friends' || tab === 'groups' ? (
        <View style={styles.searchRow}>
          <View style={styles.searchWrap}>
            <Ionicons name="search" size={16} color={colors.textMuted} />
            <TextInput
              value={filterText}
              onChangeText={setFilterText}
              placeholder={tab === 'friends' ? t.social.filterFriends : t.social.filterGroups}
              placeholderTextColor={colors.textMuted}
              style={styles.searchInput}
            />
          </View>
          <TouchableOpacity
            style={styles.plusBtn}
            onPress={() => (tab === 'friends' ? selectTab('add') : setShowGroupModal(true))}
            accessibilityLabel={tab === 'friends' ? t.social.addFriend : t.social.newGroup}
            activeOpacity={0.7}
          >
            <Ionicons
              name={tab === 'friends' ? 'person-add-outline' : 'add'}
              size={tab === 'friends' ? 18 : 22}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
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
              <Text style={styles.emptyTitle}>{t.social.noFriends}</Text>
              <Text style={styles.emptySub}>{t.social.noFriendsHint}</Text>
            </View>
          }
          renderItem={({ item, index }) => (
            <TouchableOpacity
              style={groupedRow(index, filteredFriends.length)}
              onPress={() => onOpenFriendChat(item)}
              onLongPress={() => handleRemoveFriend(item)}
              activeOpacity={0.6}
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
                      {t.presence.inGame(item.currentGame)}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.cardStatus}>
                    {item.status === 'online' ? t.presence.online : t.presence.offline}
                  </Text>
                )}
              </View>
              <View style={styles.friendRowActions}>
                <Ionicons name="chatbubble-ellipses-outline" size={20} color={colors.cyan} />
                <TouchableOpacity
                  onPress={() => handleRemoveFriend(item)}
                  style={styles.removeFriendBtn}
                  hitSlop={8}
                  accessibilityLabel={t.social.removeFriend}
                >
                  <Ionicons name="person-remove-outline" size={16} color={colors.red} />
                </TouchableOpacity>
              </View>
              <RowDivider index={index} total={filteredFriends.length} />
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
              <Text style={styles.emptyTitle}>{t.social.noRequests}</Text>
            </View>
          }
          renderItem={({ item, index }) => (
            <View style={groupedRow(index, requests.length)}>
              <RowDivider index={index} total={requests.length} />
              <Avatar uri={item.profile_pic} username={item.username} serverUrl={serverUrl} />
              <View style={styles.cardBody}>
                <Text style={styles.cardName}>{item.username}</Text>
                <Text style={styles.cardStatus}>{t.social.wantsToAdd}</Text>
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
                <Text style={styles.emptyTitle}>{t.social.noGroups}</Text>
                <Text style={styles.emptySub}>{t.social.noGroupsHint}</Text>
              </View>
            }
            renderItem={({ item, index }) => (
              <TouchableOpacity
                style={groupedRow(index, filteredGroups.length)}
                onPress={() => onOpenGroupChat(item)}
                activeOpacity={0.6}
              >
                <View style={styles.groupIcon}>
                  <Ionicons name="people" size={20} color={colors.pink} />
                </View>
                <View style={styles.cardBody}>
                  <Text style={styles.cardName}>{item.name}</Text>
                  <Text style={styles.cardStatus}>
                    {t.social.members(item.members.length)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                <RowDivider index={index} total={filteredGroups.length} />
              </TouchableOpacity>
            )}
          />
        </View>
      ) : (
        <View style={styles.flex}>
          <View style={styles.searchRow}>
            <View style={styles.searchWrap}>
              <Ionicons name="person-add-outline" size={16} color={colors.cyan} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={t.social.searchPlaceholder}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.searchInput}
              />
              {searching ? <ActivityIndicator size="small" color={colors.pink} /> : null}
            </View>
            <TouchableOpacity onPress={() => selectTab('friends')} hitSlop={8}>
              <Text style={styles.cancelText}>{t.common.cancel}</Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={searchResults}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons name="search-outline" size={38} color={colors.textMuted} />
                <Text style={styles.emptyTitle}>
                  {searchQuery.trim() ? t.social.noPlayers : t.social.findPlayer}
                </Text>
                <Text style={styles.emptySub}>{t.social.findPlayerHint}</Text>
              </View>
            }
            renderItem={({ item, index }) => {
              const sent = Boolean(sentIds[item.id]);
              return (
                <View style={groupedRow(index, searchResults.length)}>
                  <RowDivider index={index} total={searchResults.length} />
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
                    <Text style={styles.addBtnText}>{sent ? t.social.sent : t.social.add}</Text>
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
            <Text style={styles.modalTitle}>{t.social.createGroupTitle}</Text>
            <TextInput
              value={newGroupName}
              onChangeText={setNewGroupName}
              placeholder={t.social.groupName}
              placeholderTextColor={colors.textMuted}
              style={styles.modalInput}
            />
            <TextInput
              value={newGroupDesc}
              onChangeText={setNewGroupDesc}
              placeholder={t.social.groupDescription}
              placeholderTextColor={colors.textMuted}
              style={[styles.modalInput, styles.modalTextarea]}
              multiline
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => setShowGroupModal(false)}
              >
                <Text style={styles.modalCancelText}>{t.common.cancel}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSubmit, (!newGroupName.trim() || creatingGroup) && { opacity: 0.5 }]}
                disabled={!newGroupName.trim() || creatingGroup}
                onPress={handleCreateGroup}
              >
                {creatingGroup ? (
                  <ActivityIndicator color={colors.onAccent} size="small" />
                ) : (
                  <Text style={styles.modalSubmitText}>{t.social.create}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  flex: {
    flex: 1
  },
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: 18
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: colors.bgSurface,
    borderRadius: 14,
    padding: 3,
    gap: 4,
    marginBottom: 14
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent'
  },
  tabBtnActive: {
    backgroundColor: colors.bgCard,
    borderColor: colors.borderStrong
  },
  tabText: {
    color: colors.textSecondary,
    fontSize: 13,
    fontFamily: fonts.semiBold
  },
  tabTextActive: {
    color: colors.textPrimary
  },
  tabBadge: {
    backgroundColor: colors.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 1
  },
  tabBadgeAlert: {
    backgroundColor: colors.pink
  },
  tabBadgeText: {
    color: colors.textPrimary,
    fontSize: 10,
    fontFamily: fonts.bold
  },
  tabBadgeTextAlert: {
    color: colors.onAccent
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
    backgroundColor: colors.greenSoft,
    borderColor: colors.greenBorder
  },
  fbError: {
    backgroundColor: colors.redSoft,
    borderColor: colors.redBorder
  },
  fbText: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 12,
    marginRight: 8
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14
  },
  searchWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 44
  },
  plusBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cancelText: {
    color: colors.cyan,
    fontFamily: fonts.medium,
    fontSize: 14
  },
  searchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 14
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  listContent: {
    flexGrow: 1,
    paddingBottom: 24
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.bgCard,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  rowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16
  },
  rowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16
  },
  rowDivider: {
    position: 'absolute',
    left: 70,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderStrong
  },
  cardBody: {
    flex: 1
  },
  cardName: {
    color: colors.textPrimary,
    fontSize: 15,
    fontFamily: fonts.semiBold
  },
  cardStatus: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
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
    fontFamily: fonts.semiBold
  },
  friendRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  removeFriendBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.redSoft,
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
    backgroundColor: colors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  rejectBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.redSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  groupIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center'
  },
  addBtn: {
    backgroundColor: colors.accentSecondarySoft,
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
    fontFamily: fonts.semiBold,
    fontSize: 12
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingBottom: 48,
    gap: 8
  },
  emptyTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontFamily: fonts.semiBold
  },
  emptySub: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: colors.overlayDark,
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
    fontFamily: fonts.bold,
    marginBottom: 14
  },
  modalInput: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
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
    fontFamily: fonts.semiBold
  },
  modalSubmit: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.pink,
    alignItems: 'center'
  },
  modalSubmitText: {
    color: colors.onAccent,
    fontFamily: fonts.bold
  }
})
);
