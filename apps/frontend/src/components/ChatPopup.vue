<script setup lang="ts">
import UsernameLabel from '@/components/UsernameLabel.vue'
import { avatarSrc, onAvatarError } from '@/utils/avatar'
import { computed, ref, onMounted, nextTick, onUnmounted, watch } from 'vue'
import axios from 'axios'
import { socketService, SOCKET_RESYNC_EVENT } from '../services/socket'
import { mergePendingMessages } from '../utils/pendingMessages'
import ChatMessageMedia from './ChatMessageMedia.vue'
import ChatStickerPicker from './ChatStickerPicker.vue'
import ChatGroupInviteLink from './ChatGroupInviteLink.vue'
import { parseGroupInviteLink } from '../utils/groupInvite'
import { groupChatMessages } from '../utils/chatBlocks'
import { useUserStore } from '../stores/userStore'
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

const props = withDefaults(
  defineProps<{
    friend: any
    /** Renders inside its parent (Social Hub panel) instead of as a floating, draggable window. */
    embedded?: boolean
  }>(),
  { embedded: false }
)

const emit = defineEmits(['close'])

const messages = ref<any[]>([])
const userStore = useUserStore()
const messageBlocks = computed(() => groupChatMessages(messages.value))

/** Block header time: hour only for today, date and hour otherwise. */
function formatBlockTime(value: string | Date | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const isToday = date.toDateString() === new Date().toDateString()
  return isToday ? time : `${date.toLocaleDateString()} ${time}`
}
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

// Dragging State
const position = ref({ right: 320, bottom: 20 })
const isDragging = ref(false)
const dragStart = ref({ x: 0, y: 0 })
const startPos = ref({ right: 0, bottom: 0 })

const startDrag = (event: MouseEvent) => {
  if (props.embedded) return
  isDragging.value = true
  dragStart.value = { x: event.clientX, y: event.clientY }
  startPos.value = { right: position.value.right, bottom: position.value.bottom }
  
  window.addEventListener('mousemove', onDrag)
  window.addEventListener('mouseup', stopDrag)
}

const onDrag = (event: MouseEvent) => {
  if (!isDragging.value) return
  const deltaX = event.clientX - dragStart.value.x
  const deltaY = event.clientY - dragStart.value.y
  
  // Update position (subtract deltaX from right because moving right decreases right value)
  position.value.right = startPos.value.right - deltaX
  position.value.bottom = startPos.value.bottom - deltaY
}

const stopDrag = () => {
  isDragging.value = false
  window.removeEventListener('mousemove', onDrag)
  window.removeEventListener('mouseup', stopDrag)
}

// Handle incoming messages
const handleNewMessage = (event: CustomEvent) => {
  const data = event.detail
  if (String(data.from_user_id) === String(props.friend.id)) {
    if (messages.value.some((m) => String(m.id) === String(data.id))) return
    messages.value.push(data)
    isTyping.value = false
    nextTick(() => scrollToBottom())
  }
}

const handleRemoteTyping = (event: CustomEvent) => {
  const data = event.detail
  if (data.fromUserId === props.friend.id) {
    isTyping.value = true
    if (typingTimeout.value) clearTimeout(typingTimeout.value)
    typingTimeout.value = setTimeout(() => {
      isTyping.value = false
    }, 3000)
  }
}

const handleRemoteStopTyping = (event: CustomEvent) => {
  const data = event.detail
  if (data.fromUserId === props.friend.id) {
    isTyping.value = false
    if (typingTimeout.value) clearTimeout(typingTimeout.value)
  }
}

const onInput = () => {
  if (emitTypingTimeout.value) clearTimeout(emitTypingTimeout.value)
  socketService.sendTyping(props.friend.id)
  emitTypingTimeout.value = setTimeout(() => {
    socketService.sendStopTyping(props.friend.id)
  }, 2000)
}

const loadMessages = async () => {
  loading.value = true
  try {
    const response = await axios.get(`/chat/conversation/${props.friend.id}`)
    // The API returns the conversation as an array; `messages` is kept for older backends.
    messages.value = Array.isArray(response.data) ? response.data : (response.data?.messages || [])
    nextTick(() => scrollToBottom())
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
  nextTick(() => scrollToBottom())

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

const sendImageMessage = async (file: File, caption: string) => {
  try {
    await sendMediaMessage({ content: caption, image_url: previewUrl.value }, () =>
      sendChatImage(props.friend.id, file, caption)
    )
  } finally {
    clearImage()
  }
}

const sendSticker = async (stickerId: string) => {
  showStickers.value = false
  if (isSendingMedia.value) return
  await sendMediaMessage({ content: '', sticker_id: stickerId }, () => sendChatSticker(props.friend.id, stickerId))
}

const toggleRecording = async () => {
  if (isSendingMedia.value) return
  if (!isRecording.value) {
    imageError.value = ''
    if (!(await startRecording())) imageError.value = recorderError.value
    return
  }
  const recording = await stopRecording()
  if (!recording) {
    imageError.value = recorderError.value
    return
  }
  const localUrl = URL.createObjectURL(recording.blob)
  try {
    await sendMediaMessage({ content: '', audio_url: localUrl, audio_duration_ms: recording.durationMs }, () =>
      sendChatVoice(props.friend.id, recording.blob, recording.durationMs)
    )
  } finally {
    URL.revokeObjectURL(localUrl)
  }
}

const sendMessage = async () => {
  if (isSendingMedia.value || isRecording.value) return
  const messageContent = newMessage.value.trim()

  if (pendingImage.value) {
    newMessage.value = ''
    await sendImageMessage(pendingImage.value, messageContent)
    return
  }

  if (!messageContent) return
  newMessage.value = ''

  // Optimistic update
  messages.value.push({
    id: 'temp-' + Date.now(),
    content: messageContent,
    is_from_me: true,
    created_at: new Date().toISOString()
  })
  
  nextTick(() => scrollToBottom())

  socketService.sendChatMessage(props.friend.id, messageContent)
}

/** Reloads the conversation after a reconnection, without hiding messages still being sent. */
const resyncMessages = async () => {
  const conversationId = props.friend.id
  if (!conversationId) return
  try {
    const response = await axios.get(`/chat/conversation/${conversationId}`)
    if (conversationId !== props.friend.id) return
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

onMounted(() => {
  loadMessages()
  window.addEventListener('chat:new-message', handleNewMessage as EventListener)
  window.addEventListener(SOCKET_RESYNC_EVENT, resyncMessages)
  window.addEventListener('chat:typing', handleRemoteTyping as EventListener)
  window.addEventListener('chat:stop-typing', handleRemoteStopTyping as EventListener)
})

onUnmounted(() => {
  stopDrag()
  window.removeEventListener('chat:new-message', handleNewMessage as EventListener)
  window.removeEventListener(SOCKET_RESYNC_EVENT, resyncMessages)
  window.removeEventListener('chat:typing', handleRemoteTyping as EventListener)
  window.removeEventListener('chat:stop-typing', handleRemoteStopTyping as EventListener)
})



watch(() => props.friend, () => {
  cancelRecording()
  showStickers.value = false
  loadMessages()
})
</script>

<template>
  <div
    class="chat-popup"
    :class="{ 'chat-popup--embedded': embedded }"
    :style="embedded ? undefined : { right: position.right + 'px', bottom: position.bottom + 'px' }"
  >
    <div class="popup-header" @mousedown="startDrag">
      <div class="header-info">
        <img :src="avatarSrc(friend.profile_pic)" class="avatar-small" alt="" @error="onAvatarError">
        <div class="user-details">
            <span class="username"><UsernameLabel :username="friend.username" /></span>
            <span class="status" :class="friend.status">{{ friend.status }}</span>
        </div>
      </div>
      <button @click="$emit('close')" class="btn-close"><i class="fas fa-times"></i></button>
    </div>

    <div class="popup-body" ref="messagesContainer">
      <div v-if="loading" class="loading"><i class="fas fa-circle-notch fa-spin"></i></div>
      <div v-else-if="messages.length === 0" class="empty">No messages yet.</div>
      
      <div v-else class="messages-list">
        <section
          v-for="block in messageBlocks"
          :key="block.key"
          :class="['message-block', block.mine ? 'mine' : 'theirs']"
        >
          <header class="block-header">
            <img
              :src="avatarSrc(block.mine ? userStore.user?.profile_pic : friend.profile_pic)"
              class="block-avatar"
              alt=""
              @error="onAvatarError"
            >
            <span class="block-author">
              <UsernameLabel :username="block.mine ? userStore.user?.username : friend.username" />
            </span>
            <time class="block-time">{{ formatBlockTime(block.startedAt) }}</time>
          </header>
          <div class="block-body">
            <div
              v-for="msg in block.messages"
              :key="msg.id"
              :class="['block-message', {
                'has-image': msg.image_url,
                'is-sticker': msg.sticker_id && !msg.content,
                pending: msg.pending
              }]"
            >
              <ChatGroupInviteLink
                v-if="msg.content && parseGroupInviteLink(msg.content)"
                :content="msg.content"
                :compact="!embedded"
              />
              <template v-else>
                <ChatMessageMedia :message="msg" :image-max-height="180" :sticker-size="110" @loaded="scrollToBottom" />
                <p v-if="msg.content" class="block-text">{{ msg.content }}</p>
              </template>
            </div>
          </div>
        </section>
      </div>
      
      <div v-if="isTyping" class="typing">Typing...</div>
    </div>

    <div class="popup-footer" @dragover.prevent @drop.prevent="onDrop">
      <div v-if="previewUrl && !isSendingMedia" class="image-draft">
        <img :src="previewUrl" alt="Aperçu" class="image-draft-thumb">
        <button type="button" class="image-draft-remove" aria-label="Retirer l'image" @click="clearImage">
          <i class="fas fa-times"></i>
        </button>
      </div>
      <p v-if="imageError" class="image-error">{{ imageError }}</p>
      <div v-if="isRecording" class="recording-bar">
        <span class="recording-dot"></span>
        <span class="recording-time">{{ formatDuration(elapsedMs) }} / 2:00</span>
        <button type="button" class="btn-recording-cancel" title="Annuler" @click="cancelRecording">
          <i class="fas fa-trash"></i>
        </button>
        <button type="button" class="btn-send" title="Envoyer le message vocal" @click="toggleRecording">
          <i class="fas fa-paper-plane"></i>
        </button>
      </div>
      <form v-else @submit.prevent="sendMessage" class="composer">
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
          class="btn-attach"
          title="Envoyer une image"
          :disabled="isSendingMedia"
          @click="fileInput?.click()"
        >
          <i class="fas fa-image"></i>
        </button>
        <button
          type="button"
          class="btn-attach"
          title="Stickers"
          :disabled="isSendingMedia"
          @click="showStickers = !showStickers"
        >
          <i class="fas fa-face-smile"></i>
        </button>
        <input
          v-model="newMessage"
          @input="onInput"
          @paste="onPaste"
          :placeholder="pendingImage ? 'Ajouter une légende...' : 'Type a message...'"
          class="chat-input"
          maxlength="1000"
        >
        <button
          v-if="!newMessage.trim() && !pendingImage"
          type="button"
          class="btn-send"
          title="Message vocal"
          :disabled="isSendingMedia"
          @click="toggleRecording"
        >
          <i :class="isSendingMedia ? 'fas fa-circle-notch fa-spin' : 'fas fa-microphone'"></i>
        </button>
        <button v-else type="submit" class="btn-send" :disabled="isSendingMedia">
          <i :class="isSendingMedia ? 'fas fa-circle-notch fa-spin' : 'fas fa-paper-plane'"></i>
        </button>
      </form>
    </div>
  </div>
</template>

<style scoped>
.chat-popup {
  position: fixed; /* Changed to fixed for global persistence */
  /* right and bottom are now dynamic via inline styles */
  width: 320px;
  height: 400px;
  background: #1e1928;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 10px 40px rgba(0,0,0,0.5);
  z-index: 1000;
  overflow: hidden;
  box-shadow: 0 10px 40px rgba(0,0,0,0.5);
  z-index: 1000;
  overflow: hidden;
}

.popup-header {
  padding: 12px;
  background: rgba(255, 255, 255, 0.05);
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  display: flex;
  justify-content: space-between;
  justify-content: space-between;
  align-items: center;
  cursor: grab;
}
.popup-header:active {
  cursor: grabbing;
}

.chat-popup--embedded {
  position: relative;
  width: 100%;
  height: 100%;
  flex: 1;
  min-height: 0;
  background: transparent;
  border: none;
  border-radius: 0;
  box-shadow: none;
  z-index: auto;
}

.chat-popup--embedded .popup-header,
.chat-popup--embedded .popup-header:active {
  cursor: default;
}

.header-info { display: flex; align-items: center; gap: 10px; }
.avatar-small { width: 32px; height: 32px; border-radius: 50%; object-fit: cover; }
.user-details { display: flex; flex-direction: column; }
.username { font-weight: 600; font-size: 0.9rem; color: white; }
.status { font-size: 0.7rem; color: #888; text-transform: capitalize; }
.status.online { color: #00ff00; }
.status.in-game { color: #ff7eb3; }

.btn-close {
  background: none; border: none; color: #888; cursor: pointer;
  padding: 4px; transition: color 0.2s;
}
.btn-close:hover { color: white; }

.popup-body {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: rgba(0, 0, 0, 0.2);
}

.popup-body::-webkit-scrollbar { width: 4px; }
.popup-body::-webkit-scrollbar-thumb { background: #444; border-radius: 2px; }

.messages-list {
  display: flex;
  flex-direction: column;
}

.message-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 10px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.message-block:last-child { border-bottom: none; }
.message-block:hover { background: rgba(255, 255, 255, 0.02); }
.message-block.mine { background: rgba(91, 127, 184, 0.06); }
.message-block.mine:hover { background: rgba(91, 127, 184, 0.09); }

.block-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.message-block.mine .block-header { flex-direction: row-reverse; }

.block-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}

.block-author {
  font-size: 0.85rem;
  font-weight: 600;
  color: #e8edf5;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.block-time {
  font-size: 0.72rem;
  color: #7f8a9c;
  flex-shrink: 0;
}

.block-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 34px;
}

.message-block.mine .block-body {
  align-items: flex-end;
  padding-left: 0;
  padding-right: 34px;
}

.message-block.theirs .block-body { align-items: flex-start; }

.block-message {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 100%;
}

.message-block.mine .block-message { align-items: flex-end; }
.block-message:has(.group-invite-message) { width: 100%; }

.block-text {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.45;
  color: #dbe2ec;
  white-space: pre-wrap;
  word-break: break-word;
}

.message-block.mine .block-text { text-align: right; }
.block-message.pending { opacity: 0.6; }
.block-message.has-image { max-width: min(100%, 360px); }

.composer { position: relative; }

.recording-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
}
.recording-dot {
  width: 10px; height: 10px;
  border-radius: 50%;
  background: #ff3b5c;
  animation: recording-pulse 1s ease-in-out infinite;
}
.recording-time { flex: 1; font-size: 0.85rem; color: #ddd; font-variant-numeric: tabular-nums; }
.btn-recording-cancel {
  background: none; border: none; color: #aaa; cursor: pointer;
  width: 32px; height: 32px;
}
.btn-recording-cancel:hover { color: #ff5c7a; }
@keyframes recording-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.file-input { display: none; }

.btn-attach {
  background: none;
  border: none;
  color: #aaa;
  width: 32px; height: 32px;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  transition: color 0.2s;
}
.btn-attach:hover:not(:disabled) { color: #7afcff; }
.btn-attach:disabled, .btn-send:disabled { opacity: 0.5; cursor: not-allowed; }

.image-draft {
  position: relative;
  display: inline-block;
  margin-bottom: 8px;
}
.image-draft-thumb {
  display: block;
  max-height: 80px;
  max-width: 140px;
  border-radius: 8px;
  object-fit: cover;
}
.image-draft-remove {
  position: absolute;
  top: -6px; right: -6px;
  width: 20px; height: 20px;
  border: none;
  border-radius: 50%;
  background: #ff5c7a;
  color: #fff;
  font-size: 0.65rem;
  cursor: pointer;
}
.image-error { margin: 0 0 6px; font-size: 0.75rem; color: #ff5c7a; }

.typing { font-size: 0.7rem; color: #888; font-style: italic; margin-left: 10px; }
.loading, .empty { text-align: center; color: #666; margin-top: 20px; font-size: 0.8rem; }

.popup-footer {
  padding: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
  background: rgba(255, 255, 255, 0.02);
}

.popup-footer form { display: flex; gap: 8px; }

.chat-input {
  flex: 1;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 20px;
  padding: 8px 12px;
  color: white;
  font-size: 0.9rem;
  outline: none;
}
.chat-input:focus { border-color: #7afcff; }

.btn-send {
  background: #7afcff;
  color: #120c18;
  border: none;
  width: 32px; height: 32px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
  transition: transform 0.2s;
}
.btn-send:hover { transform: scale(1.1); }
</style>
