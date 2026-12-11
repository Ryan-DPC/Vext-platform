<script setup lang="ts">
import { computed } from 'vue'
import ChatMessageImage from './ChatMessageImage.vue'
import ChatVoicePlayer from './ChatVoicePlayer.vue'
import { stickerLabel, stickerUrl } from '../constants/stickers'

const props = defineProps<{
  message: {
    image_url?: string | null
    audio_url?: string | null
    audio_duration_ms?: number | null
    sticker_id?: string | null
  }
  imageMaxHeight?: number
  stickerSize?: number
}>()

const emit = defineEmits<{ (e: 'loaded'): void }>()

const sticker = computed(() => stickerUrl(props.message.sticker_id))
</script>

<template>
  <img
    v-if="sticker"
    :src="sticker"
    :alt="stickerLabel(message.sticker_id)"
    class="chat-sticker"
    :style="{ width: `${stickerSize ?? 128}px`, height: `${stickerSize ?? 128}px` }"
    @load="emit('loaded')"
  >
  <ChatMessageImage
    v-if="message.image_url"
    :src="message.image_url"
    :max-height="imageMaxHeight"
    @loaded="emit('loaded')"
  />
  <ChatVoicePlayer
    v-if="message.audio_url"
    :src="message.audio_url"
    :duration-ms="message.audio_duration_ms"
  />
</template>

<style scoped>
.chat-sticker {
  display: block;
  object-fit: contain;
  user-select: none;
  -webkit-user-drag: none;
}
</style>
