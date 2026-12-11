import { onUnmounted, ref } from 'vue'
import { MAX_CHAT_AUDIO_BYTES, MAX_VOICE_DURATION_MS } from '../services/chatMedia'

/** Preferred containers: MP4/AAC first so recordings also play on iOS, then WebM/Ogg Opus. */
const PREFERRED_MIME_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus'
]

const AUDIO_BITS_PER_SECOND = 64_000
const TICK_MS = 200
const MIN_DURATION_MS = 500

export interface VoiceRecording {
  blob: Blob
  durationMs: number
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined
  return PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
}

/**
 * Records a voice note with MediaRecorder.
 * Recording stops on its own at the maximum duration; `stop()` resolves with the recording,
 * `cancel()` discards it. The microphone is released as soon as recording ends.
 */
export function useVoiceRecorder() {
  const isRecording = ref(false)
  const elapsedMs = ref(0)
  const recorderError = ref('')

  let recorder: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let chunks: Blob[] = []
  let startedAt = 0
  let ticker: ReturnType<typeof setInterval> | null = null
  let pendingStop: ((recording: VoiceRecording | null) => void) | null = null
  let discard = false

  const releaseResources = () => {
    if (ticker) clearInterval(ticker)
    ticker = null
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    recorder = null
    isRecording.value = false
  }

  const start = async (): Promise<boolean> => {
    recorderError.value = ''
    if (isRecording.value) return true
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      recorderError.value = "L'enregistrement audio n'est pas disponible sur cet appareil."
      return false
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      recorderError.value = 'Accès au micro refusé.'
      return false
    }

    const mimeType = pickMimeType()
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: AUDIO_BITS_PER_SECOND })
    chunks = []
    discard = false

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onstop = () => {
      const durationMs = Math.min(Date.now() - startedAt, MAX_VOICE_DURATION_MS)
      const blob = new Blob(chunks, { type: recorder?.mimeType || mimeType || 'audio/webm' })
      chunks = []
      releaseResources()

      let result: VoiceRecording | null = null
      if (!discard) {
        if (durationMs < MIN_DURATION_MS || blob.size === 0) {
          recorderError.value = 'Message vocal trop court.'
        } else if (blob.size > MAX_CHAT_AUDIO_BYTES) {
          recorderError.value = 'Message vocal trop lourd (3 Mo maximum).'
        } else {
          result = { blob, durationMs }
        }
      }
      pendingStop?.(result)
      pendingStop = null
    }

    startedAt = Date.now()
    elapsedMs.value = 0
    recorder.start()
    isRecording.value = true
    ticker = setInterval(() => {
      elapsedMs.value = Date.now() - startedAt
      if (elapsedMs.value >= MAX_VOICE_DURATION_MS) void stop()
    }, TICK_MS)
    return true
  }

  const stop = (): Promise<VoiceRecording | null> => {
    if (!recorder || recorder.state === 'inactive') return Promise.resolve(null)
    return new Promise((resolve) => {
      pendingStop = resolve
      recorder!.stop()
    })
  }

  const cancel = () => {
    discard = true
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    else releaseResources()
  }

  onUnmounted(cancel)

  return { isRecording, elapsedMs, recorderError, start, stop, cancel }
}

/** Formats milliseconds as m:ss. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}
