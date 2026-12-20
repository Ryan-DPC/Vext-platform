<script setup lang="ts">
import UsernameLabel from '@/components/UsernameLabel.vue'
import { displayName } from '@/utils/username'
import { avatarSrc, onAvatarError } from '@/utils/avatar'
import { ref, computed, watch, onMounted, nextTick, onUnmounted } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import axios from 'axios'
import { socketService, SOCKET_RESYNC_EVENT } from '../services/socket'
import { mergePendingMessages } from '../utils/pendingMessages'
import ChatMessageMedia from '../components/ChatMessageMedia.vue'
import ChatStickerPicker from '../components/ChatStickerPicker.vue'
import ChatGroupInviteLink from '../components/ChatGroupInviteLink.vue'
import { parseGroupInviteLink } from '../utils/groupInvite'
import { useChatImageDraft } from '../composables/useChatImageDraft'
import { formatDuration, useVoiceRecorder } from '../composables/useVoiceRecorder'
import {
  CHAT_IMAGE_ACCEPT,
  type ChatMediaMessage,
  chatMediaErrorMessage,
  sendChatImage,
  sendChatSticker,
  sendChatVoice
} from '../services/chatMedia'

const route = useRoute()
const friendId = computed(() => route.params.friendId as string)
const user = ref<any>(null)
const messages = ref<any[]>([])
const newMessage = ref('')
const messagesContainer = ref<HTMLElement>()
const loading = ref(true)

const isTyping = ref(false)
const typingTimeout = ref<any>(null)
const emitTypingTimeout = ref<any>(null)
const fileInput = ref<HTMLInputElement>()
const isSendingMedia = ref(false)
const showStickers = ref(false)
const { isRecording, elapsedMs, recorderError, start: startRecording, stop: stopRecording, cancel: cancelRecording } =
  useVoiceRecorder()
const {
  pendingImage,
  previewUrl,
  imageError,
  clearImage,
  onFileInputChange,
  onPaste,
  onDrop
} = useChatImageDraft()

// Handle incoming messages from WebSocket
const handleNewMessage = (event: CustomEvent) => {
  const data = event.detail
  if (String(data.from_user_id) === String(friendId.value)) {
    if (messages.value.some((m) => String(m.id) === String(data.id))) return
    messages.value.push(data)
    isTyping.value = false // Stop typing indicator when message received
    nextTick(() => scrollToBottom())
  }
}

const handleRemoteTyping = (event: CustomEvent) => {
  const data = event.detail
  if (data.fromUserId === friendId.value) {
    isTyping.value = true
    // Auto-hide after 3 seconds if no stop-typing received
    if (typingTimeout.value) clearTimeout(typingTimeout.value)
    typingTimeout.value = setTimeout(() => {
      isTyping.value = false
    }, 3000)
  }
}

const handleRemoteStopTyping = (event: CustomEvent) => {
  const data = event.detail
  if (data.fromUserId === friendId.value) {
    isTyping.value = false
    if (typingTimeout.value) clearTimeout(typingTimeout.value)
  }
}

const onInput = () => {
  if (!friendId.value) return
  if (emitTypingTimeout.value) clearTimeout(emitTypingTimeout.value)
  
  socketService.sendTyping(friendId.value)
  
  emitTypingTimeout.value = setTimeout(() => {
    if (friendId.value) socketService.sendStopTyping(friendId.value)
  }, 2000)
}

const loadConversation = async () => {
  if (!friendId.value) return
  loading.value = true
  isTyping.value = false
  messages.value = []
  user.value = null
  clearImage()
  cancelRecording()
  showStickers.value = false
  imageError.value = ''
  if (typingTimeout.value) {
    clearTimeout(typingTimeout.value)
    typingTimeout.value = null
  }
  await loadFriend()
  await loadMessages()
  scrollToBottom()
}

onMounted(async () => {
  await loadConversation()
  
  // Listen for real-time messages
  window.addEventListener('chat:new-message', handleNewMessage as EventListener)
  window.addEventListener(SOCKET_RESYNC_EVENT, resyncMessages)
  window.addEventListener('chat:typing', handleRemoteTyping as EventListener)
  window.addEventListener('chat:stop-typing', handleRemoteStopTyping as EventListener)
})

watch(friendId, (newId, oldId) => {
  if (newId && newId !== oldId) {
    void loadConversation()
  }
})

onUnmounted(() => {
  // Cleanup event listeners and pending timeouts
  window.removeEventListener('chat:new-message', handleNewMessage as EventListener)
  window.removeEventListener(SOCKET_RESYNC_EVENT, resyncMessages)
  window.removeEventListener('chat:typing', handleRemoteTyping as EventListener)
  window.removeEventListener('chat:stop-typing', handleRemoteStopTyping as EventListener)
  if (typingTimeout.value) {
    clearTimeout(typingTimeout.value)
    typingTimeout.value = null
  }
  if (emitTypingTimeout.value) {
    clearTimeout(emitTypingTimeout.value)
    emitTypingTimeout.value = null
  }
})

const loadFriend = async () => {
  try {
    const response = await axios.get(`/users/${friendId.value}`)
    // The API returns the public profile itself; `user` is kept for older backends.
    user.value = response.data?.user ?? response.data
  } catch (error) {
    console.error('Failed to load friend:', error)
  }
}

const loadMessages = async () => {
  try {
    const response = await axios.get(`/chat/conversation/${friendId.value}`)
    // The API returns the conversation as an array; `messages` is kept for older backends.
    messages.value = Array.isArray(response.data) ? response.data : (response.data?.messages || [])
  } catch (error) {
    console.error('Failed to load messages:', error)
  } finally {
    loading.value = false
  }
}

/**
 * Shows a media message immediately, then replaces it with the saved one,
 * or removes it and shows the error if sending fails.
 */
const sendMediaMessage = async (optimistic: Record<string, unknown>, send: () => Promise<ChatMediaMessage>) => {
  const tempId = 'temp-' + Date.now()
  messages.value.push({ id: tempId, is_from_me: true, pending: true, created_at: new Date().toISOString(), ...optimistic })
  await nextTick()
  scrollToBottom()

  isSendingMedia.value = true
  imageError.value = ''
  try {
    const saved = await send()
    const index = messages.value.findIndex((m) => m.id === tempId)
    if (index !== -1) messages.value[index] = saved
  } catch (error) {
    messages.value = messages.value.filter((m) => m.id !== tempId)
    imageError.value = chatMediaErrorMessage(error)
  } finally {
    isSendingMedia.value = false
  }
}

const sendImageMessage = async (toUserId: string, file: File, caption: string) => {
  try {
    await sendMediaMessage({ content: caption, image_url: previewUrl.value }, () =>
      sendChatImage(toUserId, file, caption)
    )
  } finally {
    clearImage()
  }
}

const sendSticker = async (stickerId: string) => {
  showStickers.value = false
  if (!friendId.value || isSendingMedia.value) return
  const toUserId = friendId.value
  await sendMediaMessage({ content: '', sticker_id: stickerId }, () => sendChatSticker(toUserId, stickerId))
}

const toggleRecording = async () => {
  if (!friendId.value || isSendingMedia.value) return
  if (!isRecording.value) {
    imageError.value = ''
    if (!(await startRecording())) imageError.value = recorderError.value
    return
  }
  const toUserId = friendId.value
  const recording = await stopRecording()
  if (!recording) {
    imageError.value = recorderError.value
    return
  }
  const localUrl = URL.createObjectURL(recording.blob)
  try {
    await sendMediaMessage({ content: '', audio_url: localUrl, audio_duration_ms: recording.durationMs }, () =>
      sendChatVoice(toUserId, recording.blob, recording.durationMs)
    )
  } finally {
    URL.revokeObjectURL(localUrl)
  }
}

const sendMessage = async () => {
  if (!friendId.value || isSendingMedia.value || isRecording.value) return
  const messageContent = newMessage.value.trim()

  if (pendingImage.value) {
    newMessage.value = ''
    await sendImageMessage(friendId.value, pendingImage.value, messageContent)
    return
  }

  if (!messageContent) return
  newMessage.value = ''

  // Add optimistic message
  messages.value.push({
    id: 'temp-' + Date.now(),
    content: messageContent,
    is_from_me: true,
    created_at: new Date().toISOString()
  })

  await nextTick()
  scrollToBottom()

  // The WebSocket server persists the message and delivers it in real time.
  // Posting it to /chat/send as well would save and deliver it twice.
  socketService.sendChatMessage(friendId.value, messageContent)
}

/** Reloads the conversation after a reconnection, without hiding messages still being sent. */
const resyncMessages = async () => {
  const conversationId = friendId.value
  if (!conversationId) return
  try {
    const response = await axios.get(`/chat/conversation/${conversationId}`)
    if (conversationId !== friendId.value) return
    const fetched = Array.isArray(response.data) ? response.data : (response.data?.messages || [])
    messages.value = mergePendingMessages(fetched, messages.value, (m) => m.is_from_me === true)
    nextTick(() => scrollToBottom())
  } catch (error) {
    console.error('Failed to resync messages:', error)
  }
}

const scrollToBottom = () => {
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
  }
}

const formatTime = (date: string) => {
  return new Date(date).toLocaleTimeString('fr-FR', { 
    hour: '2-digit', 
    minute: '2-digit' 
  })
}
</script>

<template>
  <div class="chat-page">
    <!-- Chat Header -->
    <header class="chat-header">
      <RouterLink to="/home" class="back-button">
        ←
      </RouterLink>
      <div v-if="user" class="friend-info">
        <img 
          :src="avatarSrc(user.profile_pic)"
          @error="onAvatarError"
          :alt="user.username"
          class="friend-avatar"
        >
        <div class="friend-details">
          <h2><UsernameLabel :username="user.username" /></h2>
          <span class="status online">● En ligne</span>
        </div>
      </div>
      <div v-else class="friend-info">
        <div class="friend-details">
          <h2>Chargement...</h2>
        </div>
      </div>
    </header>

    <!-- Messages Container -->
    <div ref="messagesContainer" class="messages-container">
      <div v-if="loading" class="loading">
        Chargement des messages...
      </div>
      <div v-else-if="messages.length === 0" class="empty-state">
        Aucun message. Commencez la conversation !
      </div>
      <div v-else class="messages-list">
        <template v-for="message in messages" :key="message.id">
          <div
            v-if="message.content && parseGroupInviteLink(message.content)"
            :class="['message', 'invite-row', message.is_from_me ? 'message-mine' : 'message-theirs']"
          >
            <ChatGroupInviteLink :content="message.content" />
            <span class="message-time">{{ formatTime(message.created_at) }}</span>
          </div>
          <div
            v-else
            :class="['message', message.is_from_me ? 'message-mine' : 'message-theirs']"
          >
            <div
              :class="['message-content', {
                'has-image': message.image_url,
                'is-sticker': message.sticker_id && !message.content,
                pending: message.pending
              }]"
            >
              <ChatMessageMedia :message="message" @loaded="scrollToBottom" />
              <p v-if="message.content">{{ message.content }}</p>
              <span class="message-time">{{ formatTime(message.created_at) }}</span>
            </div>
          </div>
        </template>
        
        <!-- Typing Indicator -->
        <div v-if="isTyping" class="typing-indicator">
          <span>{{ displayName(user?.username) }} est en train d'écrire...</span>
        </div>
      </div>
    </div>

    <!-- Message Input -->
    <div class="message-input-container" @dragover.prevent @drop.prevent="onDrop">
      <div v-if="previewUrl && !isSendingMedia" class="image-draft">
        <img :src="previewUrl" alt="Aperçu" class="image-draft-thumb">
        <button type="button" class="image-draft-remove" aria-label="Retirer l'image" @click="clearImage">
          ✕
        </button>
      </div>
      <p v-if="imageError" class="image-error">{{ imageError }}</p>
      <div v-if="isRecording" class="recording-bar">
        <span class="recording-dot"></span>
        <span class="recording-time">Enregistrement… {{ formatDuration(elapsedMs) }} / 2:00</span>
        <button type="button" class="attach-button" title="Annuler" @click="cancelRecording">🗑️</button>
        <button type="button" class="send-button" @click="toggleRecording">Envoyer</button>
      </div>
      <form v-else @submit.prevent="sendMessage" class="message-form">
        <ChatStickerPicker
          v-if="showStickers"
          @select="sendSticker"
          @select-emoji="(emoji) => { newMessage += emoji }"
          @close="showStickers = false"
        />
        <input
          ref="fileInput"
          type="file"
          :accept="CHAT_IMAGE_ACCEPT"
          class="file-input"
          @change="onFileInputChange"
        >
        <button
          type="button"
          class="attach-button"
          title="Envoyer une image"
          :disabled="isSendingMedia"
          @click="fileInput?.click()"
        >
          🖼️
        </button>
        <button
          type="button"
          class="attach-button"
          title="Stickers"
          :disabled="isSendingMedia"
          @click="showStickers = !showStickers"
        >
          😄
        </button>
        <input 
          v-model="newMessage"
          @input="onInput"
          @paste="onPaste"
          type="text" 
          :placeholder="pendingImage ? 'Ajouter une légende...' : 'Écrivez votre message...'"
          class="message-input"
          maxlength="1000"
        >
        <button
          v-if="!newMessage.trim() && !pendingImage"
          type="button"
          class="attach-button"
          title="Message vocal"
          :disabled="isSendingMedia"
          @click="toggleRecording"
        >
          🎤
        </button>
        <button
          type="submit"
          class="send-button"
          :disabled="isSendingMedia || (!newMessage.trim() && !pendingImage)"
        >
          {{ isSendingMedia ? 'Envoi...' : 'Envoyer' }}
        </button>
      </form>
    </div>
  </div>
</template>

<style scoped>
.chat-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: transparent;
  color: #fff;
}

.chat-header {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 24px;
  background: #2a2a2a;
  border-bottom: 1px solid #3a3a3a;
  flex-shrink: 0;
}

.back-button {
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #333;
  border-radius: 8px;
  color: #fff;
  text-decoration: none;
  font-size: 20px;
  transition: background 0.2s;
}

.back-button:hover {
  background: #444;
}

.friend-info {
  display: flex;
  align-items: center;
  gap: 12px;
}

.friend-avatar {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  object-fit: cover;
}

.friend-details h2 {
  margin: 0;
  font-size: 18px;
}

.status {
  font-size: 13px;
  color: #aaa;
}

.status.online {
  color: #00ff00;
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 24px;
  background: #1a1a1a;
}

.loading, .empty-state {
  text-align: center;
  color: #888;
  padding: 40px 20px;
}

.messages-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.message {
  display: flex;
  max-width: 70%;
}

.message-mine {
  align-self: flex-end;
}

.message-theirs {
  align-self: flex-start;
}

.message.invite-row {
  width: 100%;
  max-width: 440px;
  flex-direction: column;
  gap: 6px;
}

.message.invite-row.message-mine {
  align-items: flex-end;
}

.message-content {
  padding: 12px 16px;
  border-radius: 12px;
  position: relative;
}

.message-mine .message-content {
  background: #4a9eff;
  color: #fff;
  border-bottom-right-radius: 4px;
}

.message-theirs .message-content {
  background: #2a2a2a;
  color: #fff;
  border-bottom-left-radius: 4px;
}

.message-content p {
  margin: 0 0 4px 0;
  word-wrap: break-word;
}

.message-content.has-image {
  padding: 6px;
}

.message-content.has-image p {
  margin: 6px 8px 4px;
}

.message-content.has-image .message-time {
  padding: 0 8px;
}

.message-content.pending {
  opacity: 0.6;
}

.message .message-content.is-sticker {
  background: transparent;
  padding: 0;
}

.message-form {
  position: relative;
}

.recording-bar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.recording-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ff3b5c;
  animation: recording-pulse 1s ease-in-out infinite;
}

.recording-time {
  flex: 1;
  font-size: 14px;
  color: #ddd;
  font-variant-numeric: tabular-nums;
}

@keyframes recording-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.file-input {
  display: none;
}

.attach-button {
  padding: 0 14px;
  background: #1a1a1a;
  border: 1px solid #444;
  border-radius: 8px;
  font-size: 18px;
  cursor: pointer;
  transition: border-color 0.2s;
}

.attach-button:hover:not(:disabled) {
  border-color: #4a9eff;
}

.attach-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.image-draft {
  position: relative;
  display: inline-block;
  margin-bottom: 12px;
}

.image-draft-thumb {
  display: block;
  max-height: 120px;
  max-width: 200px;
  border-radius: 8px;
  object-fit: cover;
}

.image-draft-remove {
  position: absolute;
  top: -8px;
  right: -8px;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 50%;
  background: #ff4d6a;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

.image-error {
  margin: 0 0 8px;
  font-size: 13px;
  color: #ff4d6a;
}

.message-time {
  font-size: 11px;
  opacity: 0.7;
}

.typing-indicator {
  padding: 8px 16px;
  font-size: 12px;
  color: #888;
  font-style: italic;
  animation: fadeIn 0.3s ease;
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.message-input-container {
  padding: 16px 24px;
  background: #2a2a2a;
  border-top: 1px solid #3a3a3a;
  flex-shrink: 0;
}

.message-form {
  display: flex;
  gap: 12px;
}

.message-input {
  flex: 1;
  padding: 12px 16px;
  background: #1a1a1a;
  border: 1px solid #444;
  border-radius: 8px;
  color: #fff;
  font-size: 14px;
  outline: none;
  transition: border-color 0.2s;
}

.message-input:focus {
  border-color: #4a9eff;
}

.message-input::placeholder {
  color: #666;
}

.send-button {
  padding: 12px 24px;
  background: #4a9eff;
  border: none;
  border-radius: 8px;
  color: #fff;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s;
}

.send-button:hover:not(:disabled) {
  background: #3a8eef;
}

.send-button:disabled {
  background: #333;
  cursor: not-allowed;
  opacity: 0.5;
}

/* Scrollbar styling */
.messages-container::-webkit-scrollbar {
  width: 8px;
}

.messages-container::-webkit-scrollbar-track {
  background: #1a1a1a;
}

.messages-container::-webkit-scrollbar-thumb {
  background: #444;
  border-radius: 4px;
}

.messages-container::-webkit-scrollbar-thumb:hover {
  background: #555;
}
</style>
