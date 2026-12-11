<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  src: string
  maxHeight?: number
}>()

const emit = defineEmits<{ (e: 'loaded'): void }>()

const isOpen = ref(false)
const hasError = ref(false)

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') isOpen.value = false
}

watch(isOpen, (open) => {
  if (open) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
})

watch(() => props.src, () => {
  hasError.value = false
})

onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="chat-image">
    <div v-if="hasError" class="chat-image-error">Image indisponible</div>
    <img
      v-else
      :src="src"
      alt="Image envoyée"
      class="chat-image-thumb"
      :style="{ maxHeight: `${maxHeight ?? 240}px` }"
      loading="lazy"
      referrerpolicy="no-referrer"
      @load="emit('loaded')"
      @error="hasError = true"
      @click="isOpen = true"
    >

    <Teleport to="body">
      <div v-if="isOpen" class="chat-image-lightbox" @click.self="isOpen = false">
        <img :src="src" alt="Image envoyée" class="chat-image-full" referrerpolicy="no-referrer">
        <button type="button" class="chat-image-close" aria-label="Fermer" @click="isOpen = false">✕</button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.chat-image {
  display: block;
}

.chat-image-thumb {
  display: block;
  max-width: 100%;
  border-radius: 8px;
  object-fit: contain;
  cursor: zoom-in;
}

.chat-image-error {
  padding: 12px;
  font-size: 0.8rem;
  opacity: 0.7;
  font-style: italic;
}

.chat-image-lightbox {
  position: fixed;
  inset: 0;
  z-index: 5000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.85);
  cursor: zoom-out;
}

.chat-image-full {
  max-width: 92vw;
  max-height: 92vh;
  border-radius: 8px;
  cursor: default;
}

.chat-image-close {
  position: absolute;
  top: 20px;
  right: 24px;
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.15);
  color: #fff;
  font-size: 18px;
  cursor: pointer;
}

.chat-image-close:hover {
  background: rgba(255, 255, 255, 0.3);
}
</style>
