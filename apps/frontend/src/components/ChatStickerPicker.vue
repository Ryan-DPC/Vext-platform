<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { QUICK_EMOJIS, STICKERS, stickerUrl } from '../constants/stickers'

const props = withDefaults(defineProps<{
  showEmojis?: boolean
}>(), {
  showEmojis: true
})

const emit = defineEmits<{
  (e: 'select', stickerId: string): void
  (e: 'select-emoji', emoji: string): void
  (e: 'close'): void
}>()

const root = ref<HTMLElement>()
const activeTab = ref<'stickers' | 'emojis'>('stickers')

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
  <div ref="root" class="sticker-picker" role="dialog" aria-label="Stickers et Emojis">
    <div v-if="props.showEmojis" class="picker-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'stickers'"
        :class="['picker-tab', { active: activeTab === 'stickers' }]"
        @click="activeTab = 'stickers'"
      >
        Stickers
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'emojis'"
        :class="['picker-tab', { active: activeTab === 'emojis' }]"
        @click="activeTab = 'emojis'"
      >
        Emojis
      </button>
    </div>

    <div v-if="activeTab === 'stickers'" class="sticker-grid">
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

    <div v-else class="emoji-grid">
      <button
        v-for="emoji in QUICK_EMOJIS"
        :key="emoji"
        type="button"
        class="emoji-option"
        @click="emit('select-emoji', emoji)"
      >
        {{ emoji }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.sticker-picker {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 20;
  width: 280px;
  padding: 10px;
  background: #241d30;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}

.picker-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 8px;
  padding: 3px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 8px;
}

.picker-tab {
  flex: 1;
  padding: 5px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.picker-tab.active {
  background: #ff7eb3;
  color: #fff;
}

.sticker-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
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

.emoji-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
}

.emoji-option {
  aspect-ratio: 1;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  font-size: 1.15rem;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, transform 0.15s;
}

.emoji-option:hover {
  background: rgba(255, 255, 255, 0.1);
  transform: scale(1.12);
}
</style>
