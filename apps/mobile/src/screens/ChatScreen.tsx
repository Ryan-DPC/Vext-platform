import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState
} from 'expo-audio';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../services/api';
import { mobileSocket } from '../services/socket';
import { Friend, Group } from '../types/vext';
import { Avatar } from '../components/Avatar';
import { Strings } from '../i18n/strings';
import { setActiveConversation } from '../services/notifications';
import { ChatImageUpload, prepareChatImage } from '../utils/chatImage';
import { clampVoiceDuration, formatDuration, MAX_VOICE_DURATION_MS, MIN_VOICE_DURATION_MS } from '../utils/chatVoice';
import { STICKERS, QUICK_EMOJIS, stickerSource } from '../constants/stickers';
import { VoiceMessagePlayer } from '../components/VoiceMessagePlayer';
import { ChatMessage, GroupMessage } from '../types/vext';

/** Fallback refresh of the history while the WebSocket is down (real time comes from the socket). */
const HISTORY_POLL_INTERVAL_MS = 30000;
const CHAT_IMAGE_SIZE = 220;
const STICKER_SIZE = 120;

/** Mono AAC in an M4A container: small files that every client can play. */
const VOICE_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000
};

/** Only media served over HTTPS by the platform are rendered. */
function safeMediaUrl(value: unknown): string | undefined {
  return typeof value === 'string' && value.startsWith('https://') ? value : undefined;
}

/** Media fields of a message coming from the API or the WebSocket. */
function mediaFromServer(m: Partial<ChatMessage & GroupMessage>) {
  return {
    imageUrl: safeMediaUrl(m.image_url),
    audioUrl: safeMediaUrl(m.audio_url),
    audioDurationMs: typeof m.audio_duration_ms === 'number' ? m.audio_duration_ms : undefined,
    stickerId: stickerSource(m.sticker_id) ? (m.sticker_id as string) : undefined
  };
}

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
  imageUrl?: string;
  audioUrl?: string;
  audioDurationMs?: number;
  stickerId?: string;
  createdAt: string;
  isFromMe: boolean;
  senderName?: string;
  pending?: boolean;
}

export const ChatScreen: React.FC<ChatScreenProps> = ({ target, onBack }) => {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors, t } = usePrefs();
  const { user, serverUrl, wsConnected } = useAuth();
  const listRef = useRef<FlatList<UnifiedMessage> | null>(null);

  const [messages, setMessages] = useState<UnifiedMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<ChatImageUpload | null>(null);
  const [sendingMedia, setSendingMedia] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [pickerTab, setPickerTab] = useState<'stickers' | 'emojis'>('stickers');
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const recorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 250);

  // No banner for messages of the conversation that is on screen.
  const conversationKey = target.type === 'friend' ? `friend:${target.friend.id}` : `group:${target.group.id}`;
  useEffect(() => {
    setActiveConversation(conversationKey);
    return () => setActiveConversation(null);
  }, [conversationKey]);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener(hideEvt, () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Loads the history from the API. Messages still being sent (temp-*) are kept until the
  // server returns them, so a refresh never makes a just-typed message disappear.
  const refreshHistory = useCallback(async (): Promise<UnifiedMessage[] | null> => {
    try {
      let rows: UnifiedMessage[];
      if (target.type === 'friend') {
        const data = await apiClient.getConversation(target.friend.id);
        rows = data.map((m) => ({
          id: m.id,
          content: m.content,
          ...mediaFromServer(m),
          createdAt: m.created_at,
          isFromMe: Boolean(m.is_from_me || m.from_user_id === user?.id),
          senderName: m.from_username
        }));
      } else {
        const data = await apiClient.getGroupMessages(target.group.id);
        rows = data.map((m) => {
          const senderId = String(m.user?.id || m.user?._id || '');
          return {
            id: m.id,
            content: m.content,
            ...mediaFromServer(m),
            createdAt: m.created_at,
            isFromMe: senderId === user?.id,
            senderName: m.user?.username
          };
        });
      }
      setMessages((prev) => {
        const pending = prev.filter(
          (m) =>
            m.id.startsWith('temp-') &&
            (m.pending || !rows.some((r) => r.isFromMe && r.content === m.content))
        );
        return [...rows, ...pending];
      });
      return rows;
    } catch {
      return null;
    }
  }, [target, user?.id]);

  // Real time comes from the WebSocket. When it is down (network change, server restart…),
  // poll the API instead, and resync whenever the socket comes back or the app returns to the
  // foreground, so nothing is missed.
  useEffect(() => {
    if (wsConnected) {
      if (target.type === 'group') mobileSocket.joinGroup(target.group.id);
      void refreshHistory();
      return;
    }
    const timer = setInterval(() => void refreshHistory(), HISTORY_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [wsConnected, refreshHistory, target]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshHistory();
    });
    return () => sub.remove();
  }, [refreshHistory]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMessages([]);
    void refreshHistory().finally(() => {
      if (active) setLoading(false);
    });

    const unsubDm = mobileSocket.on('chat:message-received', (data: any) => {
      if (target.type !== 'friend') return;
      if (String(data?.from_user_id) !== target.friend.id) return;
      setMessages((prev) => prev.some((m) => m.id === String(data.id)) ? prev : [
        ...prev,
        {
          id: String(data.id || `ws-${Date.now()}`),
          content: String(data.content || ''),
          ...mediaFromServer(data),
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
      const incomingMedia = mediaFromServer(data);

      setMessages((prev) => {
        if (prev.some((m) => m.id === String(data.id))) return prev;
        // Replace optimistic message from me if media or content matches
        if (isMe) {
          const tempIdx = prev.findIndex((m) => {
            if (!m.id.startsWith('temp-')) return false;
            if (incomingMedia.stickerId && m.stickerId === incomingMedia.stickerId) return true;
            if (m.pending && ((incomingMedia.imageUrl && m.imageUrl) || (incomingMedia.audioUrl && m.audioUrl))) {
              return true;
            }
            return !incomingMedia.imageUrl && !incomingMedia.audioUrl && !incomingMedia.stickerId && m.content === data.content;
          });
          if (tempIdx >= 0) {
            const copy = [...prev];
            copy[tempIdx] = {
              id: String(data.id),
              content: String(data.content || ''),
              ...incomingMedia,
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
            ...incomingMedia,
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
  }, [target, user?.id, refreshHistory]);

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      exif: false,
      // Converts HEIC photos to JPEG, a format the server accepts.
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible
    });
    if (result.canceled || !result.assets?.[0]) return;

    const check = prepareChatImage(result.assets[0]);
    if (!check.ok) {
      Alert.alert(t.chat.imageTitle, check.reason === 'size' ? t.chat.imageTooLarge : t.chat.imageFormat);
      return;
    }
    setPendingImage(check.image);
  };

  /**
   * Shows a media message immediately, then swaps in the saved one,
   * or removes it and alerts if sending fails.
   */
  const sendMedia = async (
    optimistic: Partial<UnifiedMessage>,
    send: () => Promise<ChatMessage | GroupMessage>,
    errorTitle: string,
    errorFallback: string
  ) => {
    const optimisticId = `temp-media-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        content: '',
        createdAt: new Date().toISOString(),
        isFromMe: true,
        senderName: user?.username,
        pending: true,
        ...optimistic
      }
    ]);

    setSendingMedia(true);
    try {
      const saved = await send();
      const savedId = String(saved.id);
      setMessages((prev) => {
        // A history refresh may already have brought the saved message.
        if (prev.some((m) => m.id === savedId)) return prev.filter((m) => m.id !== optimisticId);
        return prev.map((m) => {
          if (m.id !== optimisticId) return m;
          const media = mediaFromServer(saved);
          return {
            ...m,
            id: savedId,
            content: String(saved.content || ''),
            imageUrl: media.imageUrl ?? m.imageUrl,
            audioUrl: media.audioUrl ?? m.audioUrl,
            audioDurationMs: media.audioDurationMs ?? m.audioDurationMs,
            stickerId: media.stickerId ?? m.stickerId,
            createdAt: String(saved.created_at || m.createdAt),
            pending: false
          };
        });
      });
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      Alert.alert(errorTitle, err?.message || errorFallback);
    } finally {
      setSendingMedia(false);
    }
  };

  const sendImage = (image: ChatImageUpload, caption: string) =>
    sendMedia(
      { content: caption, imageUrl: image.uri },
      () =>
        target.type === 'friend'
          ? apiClient.sendImageMessage(target.friend.id, image, caption)
          : apiClient.sendGroupImageMessage(target.group.id, image, caption),
      t.chat.imageTitle,
      t.chat.imageFailed
    );

  const sendSticker = (stickerId: string) => {
    setShowStickers(false);
    if (sendingMedia) return;
    void sendMedia(
      { stickerId },
      () =>
        target.type === 'friend'
          ? apiClient.sendStickerMessage(target.friend.id, stickerId)
          : apiClient.sendGroupStickerMessage(target.group.id, stickerId),
      t.chat.stickers,
      t.chat.stickerFailed
    );
  };

  const startVoiceRecording = async () => {
    if (sendingMedia || isRecordingVoice) return;
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(t.chat.voiceTitle, t.chat.voicePermission);
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setShowStickers(false);
      setIsRecordingVoice(true);
    } catch (err: any) {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      Alert.alert(t.chat.voiceTitle, err?.message || t.chat.voiceFailed);
    }
  };

  /** Stops the recorder; returns the file and its duration, or null when discarded. */
  const finishVoiceRecording = async (keep: boolean) => {
    if (!isRecordingVoice) return null;
    const durationMs = recorder.getStatus().durationMillis || recorderState.durationMillis;
    setIsRecordingVoice(false);
    try {
      await recorder.stop();
    } finally {
      // Back to playback mode so the speaker (not the earpiece) is used.
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    }
    if (!keep || !recorder.uri) return null;
    if (durationMs < MIN_VOICE_DURATION_MS) {
      Alert.alert(t.chat.voiceTitle, t.chat.voiceTooShort);
      return null;
    }
    return { uri: recorder.uri, durationMs: clampVoiceDuration(durationMs) };
  };

  const sendVoice = async () => {
    const recording = await finishVoiceRecording(true);
    if (!recording) return;
    const audio = { uri: recording.uri, mimeType: 'audio/mp4', fileName: 'voice.m4a' };
    await sendMedia(
      { audioUrl: recording.uri, audioDurationMs: recording.durationMs },
      () =>
        target.type === 'friend'
          ? apiClient.sendVoiceMessage(target.friend.id, audio, recording.durationMs)
          : apiClient.sendGroupVoiceMessage(target.group.id, audio, recording.durationMs),
      t.chat.voiceTitle,
      t.chat.voiceFailed
    );
  };

  // Recording stops and sends on its own at the maximum duration.
  useEffect(() => {
    if (isRecordingVoice && recorderState.durationMillis >= MAX_VOICE_DURATION_MS) void sendVoice();
  }, [isRecordingVoice, recorderState.durationMillis]);

  // Voice notes stay audible when the phone is on silent, like other messaging apps.
  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
  }, []);

  // Never leave the microphone on when leaving the conversation.
  useEffect(() => {
    return () => {
      if (recorder.isRecording) {
        void recorder.stop().catch(() => undefined);
        void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      }
    };
  }, [recorder]);

  const handleSend = async () => {
    const content = draft.trim();

    if (pendingImage) {
      if (sendingMedia) return;
      const image = pendingImage;
      setPendingImage(null);
      setDraft('');
      await sendImage(image, content);
      return;
    }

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
      const sentViaWs = mobileSocket.sendGroupMessage(target.group.id, content);
      if (!sentViaWs) {
        try {
          const saved = await apiClient.sendGroupMessage(target.group.id, content);
          setMessages((prev) =>
            prev.some((m) => m.id === String(saved.id))
              ? prev.filter((m) => m.id !== optimisticId)
              : prev.map((m) =>
                  m.id === optimisticId
                    ? { ...m, id: String(saved.id), createdAt: String(saved.created_at || m.createdAt) }
                    : m
                )
          );
        } catch {
          // keep optimistic display; user can retry if offline
        }
      }
    }
  };

  const hasDraft = draft.trim().length > 0 || !!pendingImage;
  const canAttachMedia = true;

  const renderMessage = ({ item, index }: { item: UnifiedMessage; index: number }) => {
    const prev = messages[index - 1];
    const next = messages[index + 1];
    const newDay = !prev || dayKey(prev.createdAt) !== dayKey(item.createdAt);
    const joinsPrev = !newDay && isSameSeries(prev, item);
    const joinsNext =
      !!next && dayKey(next.createdAt) === dayKey(item.createdAt) && isSameSeries(item, next);
    const showSender = !item.isFromMe && target.type === 'group' && !!item.senderName && !joinsPrev;
    const isStickerOnly = !!item.stickerId && !item.content;

    return (
      <View>
        {newDay ? <Text style={styles.daySeparator}>{formatDay(item.createdAt, t)}</Text> : null}
        <View
          style={[
            styles.msgRow,
            item.isFromMe ? styles.msgRowMe : styles.msgRowOther,
            { marginTop: newDay ? 0 : joinsPrev ? 2 : 12 }
          ]}
        >
          {showSender ? <Text style={styles.senderName}>{item.senderName}</Text> : null}
          <View
            style={[
              styles.bubble,
              item.isFromMe ? styles.bubbleMe : styles.bubbleOther,
              joinsNext && (item.isFromMe ? styles.bubbleMeJoined : styles.bubbleOtherJoined),
              isStickerOnly && styles.bubbleSticker,
              item.pending && !item.imageUrl && styles.bubblePending
            ]}
          >
            {item.stickerId ? (
              <Image
                source={stickerSource(item.stickerId)!}
                style={styles.sticker}
                resizeMode="contain"
                accessibilityLabel={STICKERS.find((st) => st.id === item.stickerId)?.label}
              />
            ) : null}
            {item.audioUrl ? (
              <VoiceMessagePlayer
                uri={item.audioUrl}
                durationMs={item.audioDurationMs}
                color={item.isFromMe ? colors.onAccent : colors.textPrimary}
                trackColor={item.isFromMe ? 'rgba(26, 10, 18, 0.18)' : colors.border}
              />
            ) : null}
            {item.imageUrl ? (
              <Pressable
                onPress={() => setViewerUrl(item.imageUrl ?? null)}
                disabled={item.pending}
                accessibilityRole="imagebutton"
              >
                <Image
                  source={{ uri: item.imageUrl }}
                  style={[styles.messageImage, item.pending && styles.messageImagePending]}
                  resizeMode="cover"
                />
                {item.pending ? (
                  <ActivityIndicator style={styles.messageImageSpinner} color={colors.onAccent} />
                ) : null}
              </Pressable>
            ) : null}
            {item.content ? (
              <Text
                style={[
                  item.isFromMe ? styles.bubbleTextMe : styles.bubbleTextOther,
                  item.imageUrl && styles.imageCaption
                ]}
              >
                {item.content}
              </Text>
            ) : null}
          </View>
          {!joinsNext ? <Text style={styles.timeText}>{formatTime(item.createdAt, t.locale)}</Text> : null}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: Math.max(insets.top + 6, 16) }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={onBack}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="chevron-back" size={28} color={colors.textPrimary} />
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
                  ? t.presence.inGame(target.friend.currentGame)
                  : target.friend.status === 'online'
                    ? t.presence.online
                    : t.presence.offline}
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
              <Text style={styles.headerSub}>{t.social.members(target.group.members.length)}</Text>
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
          keyboardDismissMode="interactive"
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="chatbubble-outline" size={34} color={colors.textMuted} />
              <Text style={styles.emptyText}>{t.chat.empty}</Text>
            </View>
          }
          renderItem={renderMessage}
        />
      )}

      <View
        style={[
          styles.inputBar,
          { paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 12) }
        ]}
      >
        {pendingImage ? (
          <View style={styles.imageDraft}>
            <Image source={{ uri: pendingImage.uri }} style={styles.imageDraftThumb} resizeMode="cover" />
            <TouchableOpacity
              style={styles.imageDraftRemove}
              onPress={() => setPendingImage(null)}
              accessibilityLabel={t.chat.removeImage}
            >
              <Ionicons name="close" size={14} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        ) : null}
        {showStickers && canAttachMedia ? (
          <View style={styles.stickerPanel}>
            <View style={styles.pickerTabs}>
              <TouchableOpacity
                style={[styles.pickerTab, pickerTab === 'stickers' && styles.pickerTabActive]}
                onPress={() => setPickerTab('stickers')}
              >
                <Text style={[styles.pickerTabText, pickerTab === 'stickers' && styles.pickerTabTextActive]}>
                  {t.chat.stickers}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pickerTab, pickerTab === 'emojis' && styles.pickerTabActive]}
                onPress={() => setPickerTab('emojis')}
              >
                <Text style={[styles.pickerTabText, pickerTab === 'emojis' && styles.pickerTabTextActive]}>
                  {t.chat.emojis}
                </Text>
              </TouchableOpacity>
            </View>
            {pickerTab === 'stickers' ? (
              <View style={styles.stickerGrid}>
                {STICKERS.map((sticker) => (
                  <TouchableOpacity
                    key={sticker.id}
                    style={styles.stickerOption}
                    onPress={() => sendSticker(sticker.id)}
                    accessibilityLabel={sticker.label}
                  >
                    <Image source={sticker.source} style={styles.stickerOptionImage} resizeMode="contain" />
                  </TouchableOpacity>
                ))}
              </View>
            ) : (
              <View style={styles.stickerGrid}>
                {QUICK_EMOJIS.map((emoji) => (
                  <TouchableOpacity
                    key={emoji}
                    style={styles.emojiOption}
                    onPress={() => setDraft((prev) => prev + emoji)}
                  >
                    <Text style={styles.emojiText}>{emoji}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        ) : null}
        {isRecordingVoice ? (
          <View style={styles.inputPill}>
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={() => void finishVoiceRecording(false)}
              accessibilityLabel={t.chat.voiceCancel}
            >
              <Ionicons name="trash-outline" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
            <View style={styles.recordingInfo}>
              <View style={styles.recordingDot} />
              <Text style={styles.recordingText}>
                {t.chat.voiceRecording} {formatDuration(recorderState.durationMillis)} / {formatDuration(MAX_VOICE_DURATION_MS)}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.sendBtn, styles.sendBtnActive]}
              onPress={() => void sendVoice()}
              accessibilityLabel={t.chat.voiceSend}
            >
              <Ionicons name="arrow-up" size={18} color={colors.onAccent} />
            </TouchableOpacity>
          </View>
        ) : (
        <View style={styles.inputPill}>
          {canAttachMedia ? (
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={pickImage}
              disabled={sendingMedia}
              accessibilityLabel={t.chat.attachImage}
            >
              <Ionicons
                name="image-outline"
                size={22}
                color={sendingMedia ? colors.textMuted : colors.textSecondary}
              />
            </TouchableOpacity>
          ) : null}
          {canAttachMedia ? (
            <TouchableOpacity
              style={styles.attachBtn}
              onPress={() => setShowStickers((open) => !open)}
              disabled={sendingMedia}
              accessibilityLabel={t.chat.stickers}
            >
              <Ionicons
                name={showStickers ? 'happy' : 'happy-outline'}
                size={22}
                color={sendingMedia ? colors.textMuted : showStickers ? colors.pink : colors.textSecondary}
              />
            </TouchableOpacity>
          ) : null}
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={pendingImage ? t.chat.captionPlaceholder : t.chat.placeholder}
            placeholderTextColor={colors.textMuted}
            style={styles.textInput}
            multiline
          />
          {!hasDraft && canAttachMedia ? (
            <TouchableOpacity
              style={[styles.sendBtn, styles.sendBtnIdle]}
              disabled={sendingMedia}
              onPress={() => void startVoiceRecording()}
              accessibilityLabel={t.chat.voiceRecord}
            >
              <Ionicons name="mic" size={18} color={sendingMedia ? colors.textMuted : colors.textSecondary} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.sendBtn, hasDraft ? styles.sendBtnActive : styles.sendBtnIdle]}
              disabled={!hasDraft}
              onPress={handleSend}
              accessibilityLabel={t.chat.send}
            >
              <Ionicons
                name="arrow-up"
                size={18}
                color={hasDraft ? colors.onAccent : colors.textMuted}
              />
            </TouchableOpacity>
          )}
        </View>
        )}
      </View>
      <Modal visible={!!viewerUrl} transparent animationType="fade" onRequestClose={() => setViewerUrl(null)}>
        <Pressable style={styles.viewerBackdrop} onPress={() => setViewerUrl(null)}>
          {viewerUrl ? <Image source={{ uri: viewerUrl }} style={styles.viewerImage} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const SERIES_GAP_MS = 5 * 60 * 1000;

const isSameSeries = (a: UnifiedMessage, b: UnifiedMessage) =>
  a.isFromMe === b.isFromMe &&
  a.senderName === b.senderName &&
  Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) < SERIES_GAP_MS;

const dayKey = (iso: string) => new Date(iso).toDateString();

const formatTime = (iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

const formatDay = (iso: string, t: Strings) => {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return t.chat.today;
  if (date.toDateString() === yesterday.toDateString()) return t.chat.yesterday;
  const label = date.toLocaleDateString(t.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 6,
    paddingRight: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderStrong
  },
  backBtn: {
    width: 36,
    height: 40,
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
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontFamily: fonts.bold
  },
  headerSub: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
    fontSize: 12
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  messagesList: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingVertical: 14
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 48,
    gap: 8
  },
  daySeparator: {
    alignSelf: 'center',
    color: colors.textMuted,
    fontFamily: fonts.semiBold,
    fontSize: 11,
    marginTop: 14,
    marginBottom: 10
  },
  emptyText: {
    color: colors.textSecondary,
    fontFamily: fonts.regular,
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
    fontFamily: fonts.semiBold,
    marginBottom: 3,
    marginLeft: 4
  },
  messageImage: {
    width: CHAT_IMAGE_SIZE,
    height: CHAT_IMAGE_SIZE,
    borderRadius: 12
  },
  imageCaption: {
    marginTop: 6
  },
  bubbleSticker: {
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: 0
  },
  bubblePending: {
    opacity: 0.6
  },
  sticker: {
    width: STICKER_SIZE,
    height: STICKER_SIZE
  },
  stickerPanel: {
    marginBottom: 8,
    padding: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgCard
  },
  pickerTabs: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8
  },
  pickerTab: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: 'transparent'
  },
  pickerTabActive: {
    backgroundColor: colors.pink
  },
  pickerTabText: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
    color: colors.textSecondary
  },
  pickerTabTextActive: {
    color: colors.onAccent
  },
  stickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between'
  },
  stickerOption: {
    width: '25%',
    aspectRatio: 1,
    padding: 6
  },
  stickerOptionImage: {
    width: '100%',
    height: '100%'
  },
  emojiOption: {
    width: '12.5%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emojiText: {
    fontSize: 22
  },
  recordingInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7
  },
  recordingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
    backgroundColor: '#FF3B5C'
  },
  recordingText: {
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15,
    fontVariant: ['tabular-nums']
  },
  messageImagePending: {
    opacity: 0.6
  },
  messageImageSpinner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0
  },
  imageDraft: {
    alignSelf: 'flex-start',
    marginBottom: 8,
    marginLeft: 4
  },
  imageDraftThumb: {
    width: 72,
    height: 72,
    borderRadius: 12
  },
  imageDraftRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  attachBtn: {
    width: 32,
    height: 32,
    marginLeft: -8,
    marginRight: 4,
    alignItems: 'center',
    justifyContent: 'center'
  },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  viewerImage: {
    width: '100%',
    height: '100%'
  },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18
  },
  bubbleMe: {
    backgroundColor: colors.pink,
    borderBottomRightRadius: 6
  },
  bubbleOther: {
    backgroundColor: colors.bgSurface,
    borderBottomLeftRadius: 6
  },
  bubbleMeJoined: {
    borderBottomRightRadius: 18,
    borderTopRightRadius: 18
  },
  bubbleOtherJoined: {
    borderBottomLeftRadius: 18
  },
  bubbleTextMe: {
    color: colors.onAccent,
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 21
  },
  bubbleTextOther: {
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 21
  },
  timeText: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
    fontSize: 10,
    marginTop: 4,
    marginHorizontal: 4
  },
  inputBar: {
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderStrong,
    backgroundColor: colors.bgPrimary
  },
  inputPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 22,
    paddingLeft: 16,
    paddingRight: 5,
    paddingVertical: 5
  },
  textInput: {
    flex: 1,
    maxHeight: 120,
    paddingTop: 7,
    paddingBottom: 7,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15
  },
  sendBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginLeft: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sendBtnActive: {
    backgroundColor: colors.pink
  },
  sendBtnIdle: {
    backgroundColor: colors.bgSurface
  }
})
);
