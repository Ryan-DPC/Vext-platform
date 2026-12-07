import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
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
import { Friend, Group } from '../types/vext';
import { Avatar } from '../components/Avatar';

export type ChatTarget =
  | { type: 'friend'; friend: Friend }
  | { type: 'group'; group: Group };

interface ChatScreenProps {
  target: ChatTarget;
  onBack: () => void;
}

interface UnifiedMessage {
  id: string;
  content: string;
  createdAt: string;
  isFromMe: boolean;
  senderName?: string;
}

export const ChatScreen: React.FC<ChatScreenProps> = ({ target, onBack }) => {
  const insets = useSafeAreaInsets();
  const { user, serverUrl } = useAuth();
  const listRef = useRef<FlatList<UnifiedMessage> | null>(null);

  const [messages, setMessages] = useState<UnifiedMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);

    const loadHistory = async () => {
      try {
        if (target.type === 'friend') {
          const rows = await apiClient.getConversation(target.friend.id);
          if (!active) return;
          setMessages(
            rows.map((m) => ({
              id: m.id,
              content: m.content,
              createdAt: m.created_at,
              isFromMe: Boolean(m.is_from_me || m.from_user_id === user?.id),
              senderName: m.from_username
            }))
          );
        } else {
          mobileSocket.joinGroup(target.group.id);
          const rows = await apiClient.getGroupMessages(target.group.id);
          if (!active) return;
          setMessages(
            rows.map((m) => {
              const senderId = String(m.user?.id || m.user?._id || '');
              return {
                id: m.id,
                content: m.content,
                createdAt: m.created_at,
                isFromMe: senderId === user?.id,
                senderName: m.user?.username
              };
            })
          );
        }
      } catch {
        if (active) setMessages([]);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadHistory();

    const unsubDm = mobileSocket.on('chat:message-received', (data: any) => {
      if (target.type !== 'friend') return;
      if (String(data?.from_user_id) !== target.friend.id) return;
      setMessages((prev) => [
        ...prev,
        {
          id: String(data.id || `ws-${Date.now()}`),
          content: String(data.content || ''),
          createdAt: String(data.created_at || new Date().toISOString()),
          isFromMe: false,
          senderName: data.from_username
        }
      ]);
    });

    const unsubGroup = mobileSocket.on('group:message-received', (data: any) => {
      if (target.type !== 'group') return;
      if (String(data?.group_id) !== target.group.id) return;
      const senderId = String(data.user?.id || data.user?._id || '');
      const isMe = senderId === user?.id;

      setMessages((prev) => {
        if (prev.some((m) => m.id === String(data.id))) return prev;
        // Replace optimistic message from me if content matches
        if (isMe) {
          const tempIdx = prev.findIndex((m) => m.id.startsWith('temp-') && m.content === data.content);
          if (tempIdx >= 0) {
            const copy = [...prev];
            copy[tempIdx] = {
              id: String(data.id),
              content: String(data.content || ''),
              createdAt: String(data.created_at || new Date().toISOString()),
              isFromMe: true,
              senderName: data.user?.username
            };
            return copy;
          }
        }
        return [
          ...prev,
          {
            id: String(data.id || `grp-${Date.now()}`),
            content: String(data.content || ''),
            createdAt: String(data.created_at || new Date().toISOString()),
            isFromMe: isMe,
            senderName: data.user?.username
          }
        ];
      });
    });

    return () => {
      active = false;
      unsubDm();
      unsubGroup();
    };
  }, [target, user?.id]);

  const handleSend = async () => {
    const content = draft.trim();
    if (!content) return;
    setDraft('');

    const optimisticId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        content,
        createdAt: new Date().toISOString(),
        isFromMe: true,
        senderName: user?.username
      }
    ]);

    if (target.type === 'friend') {
      const sentViaWs = mobileSocket.sendChatMessage(target.friend.id, content);
      if (!sentViaWs) {
        try {
          await apiClient.sendMessage(target.friend.id, content);
        } catch {
          // keep optimistic display; user can retry if offline
        }
      }
    } else {
      mobileSocket.sendGroupMessage(target.group.id, content);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: Math.max(insets.top + 6, 16) }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={onBack}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </TouchableOpacity>

        {target.type === 'friend' ? (
          <View style={styles.headerInfo}>
            <Avatar
              uri={target.friend.profile_pic}
              username={target.friend.username}
              size={38}
              status={target.friend.status}
              serverUrl={serverUrl}
            />
            <View>
              <Text style={styles.headerTitle}>{target.friend.username}</Text>
              <Text style={styles.headerSub}>
                {target.friend.currentGame
                  ? `En jeu : ${target.friend.currentGame}`
                  : target.friend.status === 'online'
                    ? 'En ligne'
                    : 'Hors ligne'}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.headerInfo}>
            <View style={styles.groupBadge}>
              <Ionicons name="people" size={18} color={colors.pink} />
            </View>
            <View>
              <Text style={styles.headerTitle}>{target.group.name}</Text>
              <Text style={styles.headerSub}>{target.group.members.length} membres</Text>
            </View>
          </View>
        )}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.pink} />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.messagesList}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="chatbubble-outline" size={34} color={colors.textMuted} />
              <Text style={styles.emptyText}>Démarrez la conversation !</Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.msgRow, item.isFromMe ? styles.msgRowMe : styles.msgRowOther]}>
              {!item.isFromMe && target.type === 'group' && item.senderName ? (
                <Text style={styles.senderName}>{item.senderName}</Text>
              ) : null}
              <View style={[styles.bubble, item.isFromMe ? styles.bubbleMe : styles.bubbleOther]}>
                <Text style={styles.bubbleText}>{item.content}</Text>
              </View>
              <Text style={styles.timeText}>
                {new Date(item.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </Text>
            </View>
          )}
        />
      )}

      <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Écrire un message..."
          placeholderTextColor={colors.textMuted}
          style={styles.textInput}
          onSubmitEditing={handleSend}
          returnKeyType="send"
        />
        <TouchableOpacity
          style={[styles.sendBtn, !draft.trim() && { opacity: 0.45 }]}
          disabled={!draft.trim()}
          onPress={handleSend}
        >
          <Ionicons name="send" size={18} color="#ffffff" />
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  groupBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 126, 179, 0.14)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '800'
  },
  headerSub: {
    color: colors.textSecondary,
    fontSize: 12
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  messagesList: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10
  },
  empty: {
    alignItems: 'center',
    paddingVertical: 60,
    gap: 8
  },
  emptyText: {
    color: colors.textSecondary,
    fontSize: 14
  },
  msgRow: {
    maxWidth: '80%'
  },
  msgRowMe: {
    alignSelf: 'flex-end',
    alignItems: 'flex-end'
  },
  msgRowOther: {
    alignSelf: 'flex-start',
    alignItems: 'flex-start'
  },
  senderName: {
    color: colors.pink,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 3,
    marginLeft: 4
  },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16
  },
  bubbleMe: {
    backgroundColor: colors.pinkDark,
    borderBottomRightRadius: 4
  },
  bubbleOther: {
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4
  },
  bubbleText: {
    color: '#ffffff',
    fontSize: 14,
    lineHeight: 20
  },
  timeText: {
    color: colors.textMuted,
    fontSize: 10,
    marginTop: 3
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bgCard
  },
  textInput: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: colors.textPrimary,
    fontSize: 14
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.pink,
    alignItems: 'center',
    justifyContent: 'center'
  }
});
