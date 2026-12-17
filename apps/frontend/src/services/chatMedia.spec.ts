import { beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import {
  MAX_CHAT_IMAGE_BYTES,
  chatMediaErrorMessage,
  sendChatImage,
  sendChatSticker,
  sendChatVoice,
  sendGroupImage,
  sendGroupSticker,
  sendGroupVoice,
  validateChatImage
} from './chatMedia'
import { formatDuration } from '../composables/useVoiceRecorder'
import { QUICK_EMOJIS, stickerUrl } from '../constants/stickers'

vi.mock('axios', () => ({ default: { post: vi.fn() } }))

const imageFile = (type: string, size = 10) => new File([new Uint8Array(size)], 'photo', { type })

describe('validateChatImage', () => {
  it('accepts supported formats', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(validateChatImage(imageFile(type))).toBeNull()
    }
  })

  it('rejects SVG and non-image files', () => {
    expect(validateChatImage(imageFile('image/svg+xml'))).not.toBeNull()
    expect(validateChatImage(imageFile('text/html'))).not.toBeNull()
  })

  it('rejects files over the size limit', () => {
    expect(validateChatImage(imageFile('image/png', MAX_CHAT_IMAGE_BYTES + 1))).not.toBeNull()
  })
})

describe('sendChatImage', () => {
  beforeEach(() => vi.mocked(axios.post).mockReset())

  it('posts a multipart form with the recipient, image and trimmed caption', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { id: '1', image_url: 'https://cdn/x.png' } })
    const file = imageFile('image/png')

    const result = await sendChatImage('abc', file, '  hello  ')

    const [url, form, config] = vi.mocked(axios.post).mock.calls[0] as [string, FormData, any]
    expect(url).toBe('/chat/send-image')
    expect(form.get('toUserId')).toBe('abc')
    expect(form.get('image')).toBeInstanceOf(File)
    expect(form.get('caption')).toBe('hello')
    expect(config.headers['Content-Type']).toBe('multipart/form-data')
    expect(result.image_url).toBe('https://cdn/x.png')
  })

  it('omits an empty caption', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    await sendChatImage('abc', imageFile('image/png'), '   ')
    const form = vi.mocked(axios.post).mock.calls[0]![1] as FormData
    expect(form.has('caption')).toBe(false)
  })
})

describe('chatMediaErrorMessage', () => {
  it('uses the server message when present', () => {
    expect(chatMediaErrorMessage({ response: { data: { message: 'Image trop lourde' } } })).toBe('Image trop lourde')
  })

  it('falls back to a generic message', () => {
    expect(chatMediaErrorMessage(new Error('network'))).toBe("Le message n'a pas pu être envoyé.")
  })
})

describe('sendChatVoice', () => {
  beforeEach(() => vi.mocked(axios.post).mockReset())

  it('posts the recording with a bounded integer duration', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { id: '2', audio_url: 'https://cdn/v.webm' } })
    await sendChatVoice('abc', new Blob([new Uint8Array(4)], { type: 'audio/webm' }), 999_999.4)

    const [url, form] = vi.mocked(axios.post).mock.calls[0] as [string, FormData]
    expect(url).toBe('/chat/send-voice')
    expect(form.get('toUserId')).toBe('abc')
    expect(form.get('durationMs')).toBe('120000')
    expect(form.get('audio')).toBeInstanceOf(Blob)
  })
})

describe('sendChatSticker', () => {
  beforeEach(() => vi.mocked(axios.post).mockReset())

  it('posts the sticker id as JSON', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { id: '3', sticker_id: 'gg' } })
    const result = await sendChatSticker('abc', 'gg')
    expect(vi.mocked(axios.post).mock.calls[0]).toEqual(['/chat/send-sticker', { toUserId: 'abc', stickerId: 'gg' }])
    expect(result.sticker_id).toBe('gg')
  })
})

describe('group media helpers', () => {
  beforeEach(() => vi.mocked(axios.post).mockReset())

  it('uploads group image with trimmed caption', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { id: 'g1', image_url: 'https://cdn/g.png' } })
    const res = await sendGroupImage('grp/1', imageFile('image/png'), '  win  ')
    const [url, form] = vi.mocked(axios.post).mock.calls[0] as [string, FormData]
    expect(url).toBe('/groups/grp%2F1/messages/image')
    expect(form.get('image')).toBeInstanceOf(File)
    expect(form.get('caption')).toBe('win')
    expect(res.image_url).toBe('https://cdn/g.png')
  })

  it('uploads group voice recording with bounded duration', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { id: 'g2', audio_url: 'https://cdn/g.webm' } })
    await sendGroupVoice('grp1', new Blob([new Uint8Array(4)], { type: 'audio/webm' }), 5400.7)
    const [url, form] = vi.mocked(axios.post).mock.calls[0] as [string, FormData]
    expect(url).toBe('/groups/grp1/messages/voice')
    expect(form.get('durationMs')).toBe('5401')
    expect(form.get('audio')).toBeInstanceOf(Blob)
  })

  it('posts group sticker id as JSON', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: { id: 'g3', sticker_id: 'clutch' } })
    const res = await sendGroupSticker('grp1', 'clutch')
    expect(vi.mocked(axios.post).mock.calls[0]).toEqual(['/groups/grp1/messages/sticker', { stickerId: 'clutch' }])
    expect(res.sticker_id).toBe('clutch')
  })
})

describe('stickers, emojis and durations', () => {
  it('only resolves artwork for known stickers', () => {
    expect(stickerUrl('gg')).toBe('/stickers/gg.png')
    expect(stickerUrl('../secret')).toBeNull()
    expect(stickerUrl(null)).toBeNull()
    expect(QUICK_EMOJIS.length).toBeGreaterThanOrEqual(24)
  })

  it('formats durations as m:ss', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(4_200)).toBe('0:04')
    expect(formatDuration(120_000)).toBe('2:00')
  })
})
