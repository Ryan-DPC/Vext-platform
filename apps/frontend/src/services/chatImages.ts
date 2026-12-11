import axios from 'axios'

/** Must match MAX_CHAT_IMAGE_BYTES in the backend chat routes. */
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024
export const CHAT_IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp'
const ALLOWED_TYPES = new Set(CHAT_IMAGE_ACCEPT.split(','))

export interface ChatImageMessage {
  id: string
  content: string
  image_url: string | null
  from_user_id: string
  to_user_id: string
  created_at: string
  is_from_me: boolean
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
export async function sendChatImage(toUserId: string, file: File, caption = ''): Promise<ChatImageMessage> {
  const form = new FormData()
  form.append('toUserId', toUserId)
  form.append('image', file)
  if (caption.trim()) form.append('caption', caption.trim())

  const response = await axios.post<ChatImageMessage>('/chat/send-image', form, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
  return response.data
}

/** Extracts a readable error message from a failed upload. */
export function chatImageErrorMessage(error: unknown): string {
  const message = (error as any)?.response?.data?.message
  return typeof message === 'string' && message ? message : "L'image n'a pas pu être envoyée."
}
