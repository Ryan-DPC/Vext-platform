<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { formatDuration } from '../composables/useVoiceRecorder'

const props = defineProps<{
  src: string
  durationMs?: number | null
}>()

const audio = ref<HTMLAudioElement>()
const isPlaying = ref(false)
const currentMs = ref(0)
const hasError = ref(false)

const totalMs = computed(() => props.durationMs || 0)
const progress = computed(() => (totalMs.value > 0 ? Math.min(1, currentMs.value / totalMs.value) : 0))
const label = computed(() => formatDuration(isPlaying.value || currentMs.value > 0 ? currentMs.value : totalMs.value))

const toggle = async () => {
  const el = audio.value
  if (!el || hasError.value) return
  if (isPlaying.value) {
    el.pause()
    return
  }
  // Only one voice note plays at a time across the app.
  window.dispatchEvent(new CustomEvent('chat:voice-play', { detail: el }))
  try {
    await el.play()
  } catch {
    hasError.value = true
  }
}

const seek = (event: MouseEvent) => {
  const el = audio.value
  if (!el || totalMs.value <= 0) return
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  el.currentTime = (ratio * totalMs.value) / 1000
  currentMs.value = ratio * totalMs.value
}

const onOtherPlay = (event: Event) => {
  if ((event as CustomEvent).detail !== audio.value) audio.value?.pause()
}
window.addEventListener('chat:voice-play', onOtherPlay)

onUnmounted(() => {
  window.removeEventListener('chat:voice-play', onOtherPlay)
  audio.value?.pause()
})
</script>

<template>
  <div class="voice-player" :class="{ error: hasError }">
    <button
      type="button"
      class="voice-toggle"
      :aria-label="isPlaying ? 'Pause' : 'Lire le message vocal'"
      :disabled="hasError"
      @click="toggle"
    >
      <i :class="isPlaying ? 'fas fa-pause' : 'fas fa-play'"></i>
    </button>
    <div class="voice-track" @click="seek">
      <div class="voice-progress" :style="{ width: `${progress * 100}%` }"></div>
    </div>
    <span class="voice-time">{{ hasError ? '—' : label }}</span>
    <audio
      ref="audio"
      :src="src"
      preload="metadata"
      @play="isPlaying = true"
      @pause="isPlaying = false"
      @ended="isPlaying = false; currentMs = 0"
      @timeupdate="currentMs = (audio?.currentTime || 0) * 1000"
      @error="hasError = true"
    ></audio>
  </div>
</template>

<style scoped>
.voice-player {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 190px;
  padding: 2px 0;
}

.voice-toggle {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.2);
  color: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.voice-toggle:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.voice-track {
  flex: 1;
  height: 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.25);
  cursor: pointer;
  overflow: hidden;
}

.voice-progress {
  height: 100%;
  background: currentColor;
  border-radius: 3px;
  transition: width 0.15s linear;
}

.voice-time {
  flex-shrink: 0;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}
</style>
