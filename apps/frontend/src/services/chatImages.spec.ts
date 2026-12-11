import { beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import { MAX_CHAT_IMAGE_BYTES, chatImageErrorMessage, sendChatImage, validateChatImage } from './chatImages'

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

describe('chatImageErrorMessage', () => {
  it('uses the server message when present', () => {
    expect(chatImageErrorMessage({ response: { data: { message: 'Image trop lourde' } } })).toBe('Image trop lourde')
  })

  it('falls back to a generic message', () => {
    expect(chatImageErrorMessage(new Error('network'))).toBe("L'image n'a pas pu être envoyée.")
  })
})
