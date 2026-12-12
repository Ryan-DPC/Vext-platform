<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'

/**
 * Image that stays invisible until its pixels are ready, then fades in.
 * Images already in the browser cache appear instantly, without a fade,
 * so navigating back to a page never re-animates its artwork.
 * Without `src` (artwork still being resolved), only the container background shows.
 */
const props = defineProps<{
  src?: string | null
  alt?: string
}>()

const emit = defineEmits<{
  load: [event: Event]
  error: [event: Event]
}>()

type ImageState = 'empty' | 'loading' | 'loaded' | 'instant'

const imgRef = ref<HTMLImageElement | null>(null)
const state = ref<ImageState>(props.src ? 'loading' : 'empty')

function syncWithCache() {
  const el = imgRef.value
  if (el && props.src && el.complete && el.naturalWidth > 0) state.value = 'instant'
}

onMounted(syncWithCache)

watch(
  () => props.src,
  (src) => {
    state.value = src ? 'loading' : 'empty'
    if (src) void nextTick(syncWithCache)
  }
)

function onLoad(event: Event) {
  if (state.value !== 'instant') state.value = 'loaded'
  emit('load', event)
}

function onError(event: Event) {
  // Callers may swap the src to a fallback: the next load event reveals it
  emit('error', event)
}
</script>

<template>
  <img
    ref="imgRef"
    class="fade-image"
    :src="src || undefined"
    :alt="src ? alt : ''"
    :data-image-state="state"
    @load="onLoad"
    @error="onError"
  >
</template>

<style scoped>
/* An animation (not a transition) so that parent styles setting `transition` cannot cancel the fade */
.fade-image[data-image-state='empty'],
.fade-image[data-image-state='loading'] {
  opacity: 0;
}

.fade-image[data-image-state='loaded'] {
  animation: fade-image-in 180ms ease-out;
}

@keyframes fade-image-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .fade-image[data-image-state='loaded'] {
    animation: none;
  }
}
</style>
