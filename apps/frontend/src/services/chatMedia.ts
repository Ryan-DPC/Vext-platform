import axios from 'axios'

/** Must match MAX_CHAT_IMAGE_BYTES in the backend chat routes. */
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024
export const CHAT_IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp'
const ALLOWED_TYPES = new Set(CHAT_IMAGE_ACCEPT.split(','))

/** Must match MAX_CHAT_AUDIO_BYTES and MAX_VOICE_DURATION_MS in the backend chat routes. */
export const MAX_CHAT_AUDIO_BYTES = 3 * 1024 * 1024
export const MAX_VOICE_DURATION_MS = 2 * 60 * 1000

export interface ChatMediaMessage {
  id: string
  content: string
  image_url: string | null
  audio_url: string | null
  audio_duration_ms: number | null
  sticker_id: string | null
  from_user_id: string
  to_user_id: string
  created_at: string
  is_from_me: boolean
}

export interface GroupMediaMessage {
  id: string
  group_id: string
  user: {
    id: string
    username: string
    profile_pic?: string
  }
  content: string
  image_url: string | null
  audio_url: string | null
  audio_duration_ms: number | null
  sticker_id: string | null
  created_at: string
}


/**
 * Client-side pre-check for a faster feedback loop.
 * The backend re-validates the real format from the file bytes.
 */
export function validateChatImage(file: File): string | null {
  if (!ALLOWED_TYPES.has(file.type)) return 'Format non supporté (PNG, JPEG, GIF ou WebP).'
  if (file.size > MAX_CHAT_IMAGE_BYTES) return 'Image trop lourde (5 Mo maximum).'
  return null
}

/** Uploads an image (with an optional caption) and returns the saved message. */
export async function sendChatImage(toUserId: string, file: File, caption = ''): Promise<ChatMediaMessage> {
  const form = new FormData()
  form.append('toUserId', toUserId)
  form.append('image', file)
  if (caption.trim()) form.append('caption', caption.trim())

  const response = await axios.post<ChatMediaMessage>('/chat/send-image', form, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
  return response.data
}

/** Uploads a recorded voice note and returns the saved message. */
export async function sendChatVoice(toUserId: string, audio: Blob, durationMs: number): Promise<ChatMediaMessage> {
  const form = new FormData()
  form.append('toUserId', toUserId)
  form.append('durationMs', String(Math.max(1, Math.min(MAX_VOICE_DURATION_MS, Math.round(durationMs)))))
  form.append('audio', audio, 'voice')

  const response = await axios.post<ChatMediaMessage>('/chat/send-voice', form, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
  return response.data
}

/** Sends a sticker from the built-in pack and returns the saved message. */
export async function sendChatSticker(toUserId: string, stickerId: string): Promise<ChatMediaMessage> {
  const response = await axios.post<ChatMediaMessage>('/chat/send-sticker', { toUserId, stickerId })
  return response.data
}

/** Uploads an image to a group chat (with an optional caption) and returns the saved message. */
export async function sendGroupImage(groupId: string, file: File, caption = ''): Promise<GroupMediaMessage> {
  const form = new FormData()
  form.append('image', file)
  if (caption.trim()) form.append('caption', caption.trim())

  const response = await axios.post<GroupMediaMessage>(`/groups/${encodeURIComponent(groupId)}/messages/image`, form, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
  return response.data
}

/** Uploads a recorded voice note to a group chat and returns the saved message. */
export async function sendGroupVoice(groupId: string, audio: Blob, durationMs: number): Promise<GroupMediaMessage> {
  const form = new FormData()
  form.append('durationMs', String(Math.max(1, Math.min(MAX_VOICE_DURATION_MS, Math.round(durationMs)))))
  form.append('audio', audio, 'voice')

  const response = await axios.post<GroupMediaMessage>(`/groups/${encodeURIComponent(groupId)}/messages/voice`, form, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
  return response.data
}

/** Sends a sticker from the built-in pack to a group chat and returns the saved message. */
export async function sendGroupSticker(groupId: string, stickerId: string): Promise<GroupMediaMessage> {
  const response = await axios.post<GroupMediaMessage>(`/groups/${encodeURIComponent(groupId)}/messages/sticker`, {
    stickerId
  })
  return response.data
}

/** Extracts a readable error message from a failed upload. */
export function chatMediaErrorMessage(error: unknown): string {
  const message = (error as any)?.response?.data?.message
  return typeof message === 'string' && message ? message : "Le message n'a pas pu être envoyé."
}
