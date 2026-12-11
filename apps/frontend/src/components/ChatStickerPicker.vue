<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { STICKERS, stickerUrl } from '../constants/stickers'

const emit = defineEmits<{
  (e: 'select', stickerId: string): void
  (e: 'close'): void
}>()

const root = ref<HTMLElement>()

const onPointerDown = (event: PointerEvent) => {
  if (root.value && !root.value.contains(event.target as Node)) emit('close')
}
const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  // Deferred so the click that opened the picker does not close it.
  setTimeout(() => window.addEventListener('pointerdown', onPointerDown))
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="root" class="sticker-picker" role="dialog" aria-label="Stickers">
    <button
      v-for="sticker in STICKERS"
      :key="sticker.id"
      type="button"
      class="sticker-option"
      :title="sticker.label"
      @click="emit('select', sticker.id)"
    >
      <img :src="stickerUrl(sticker.id)!" :alt="sticker.label" loading="lazy">
    </button>
  </div>
</template>

<style scoped>
.sticker-picker {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 20;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  width: 280px;
  padding: 10px;
  background: #241d30;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}

.sticker-option {
  aspect-ratio: 1;
  padding: 4px;
  border: none;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
  transition: background 0.15s, transform 0.15s;
}

.sticker-option:hover {
  background: rgba(255, 255, 255, 0.08);
  transform: scale(1.08);
}

.sticker-option img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
