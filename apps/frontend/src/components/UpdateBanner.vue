<script setup lang="ts">
import { ref, watch } from 'vue'
import { useUpdaterStore } from '@/stores/updaterStore'

const updaterStore = useUpdaterStore()
const dismissed = ref(false)

watch(
  () => updaterStore.updateInfo?.version,
  () => {
    dismissed.value = false
  }
)

const handleUpdate = () => {
  updaterStore.startUpdate()
}

const handleLater = () => {
  dismissed.value = true
  updaterStore.closeModal()
}
</script>

<template>
  <Transition name="banner-slide">
    <div
      v-if="updaterStore.status === 'available' && !dismissed"
      class="update-banner"
      role="status"
      aria-live="polite"
    >
      <div class="update-banner__content">
        <span class="update-banner__dot" />
        <span class="update-banner__text">
          Nouvelle version VEXT disponible — Redémarrer pour mettre à jour
        </span>
      </div>
      <div class="update-banner__actions">
        <button
          type="button"
          class="update-banner__btn update-banner__btn--primary"
          @click="handleUpdate"
        >
          Mettre à jour
        </button>
        <button
          type="button"
          class="update-banner__btn update-banner__btn--ghost"
          @click="handleLater"
        >
          Plus tard
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.update-banner {
  position: fixed;
  top: 32px;
  left: 0;
  right: 0;
  z-index: 9000;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  background: rgba(24, 24, 28, 0.94);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(8px);
  color: #f3f4f6;
  font-size: 13px;
}

.update-banner__content {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.update-banner__dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #22c55e;
  flex-shrink: 0;
}

.update-banner__text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
}

.update-banner__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.update-banner__btn {
  border: none;
  border-radius: 6px;
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.update-banner__btn--primary {
  background: #6366f1;
  color: #ffffff;
}

.update-banner__btn--primary:hover {
  background: #4f46e5;
}

.update-banner__btn--ghost {
  background: rgba(255, 255, 255, 0.08);
  color: #d1d5db;
}

.update-banner__btn--ghost:hover {
  background: rgba(255, 255, 255, 0.14);
}

.banner-slide-enter-active,
.banner-slide-leave-active {
  transition: transform 0.2s ease, opacity 0.2s ease;
}

.banner-slide-enter-from,
.banner-slide-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
</style>
