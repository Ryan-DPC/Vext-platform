<script setup lang="ts">
import { ref } from 'vue'
import { useDownloadStore } from '@/stores/downloadStore'

const downloadStore = useDownloadStore()
const showQueue = ref(false)
</script>

<template>
  <div v-if="(downloadStore.active || downloadStore.queue.length > 0) && !downloadStore.activeCardVisible" class="download-bar-shell">
    <div v-if="showQueue && downloadStore.queue.length > 0" class="queue-popover">
      <div class="queue-header">
        <span>File d'attente ({{ downloadStore.queue.length }})</span>
        <button type="button" class="queue-close" @click="showQueue = false">&times;</button>
      </div>
      <div v-for="(item, idx) in downloadStore.queue" :key="item.id" class="queue-item">
        <span class="queue-pos">#{{ idx + 1 }}</span>
        <span class="queue-name">{{ item.name }}</span>
        <button type="button" class="queue-remove" title="Retirer de la file" @click="downloadStore.removeFromQueue(item.id)">&times;</button>
      </div>
    </div>

    <div v-if="downloadStore.active" class="download-bar">
      <div class="dl-meta">
        <span class="dl-title">{{ downloadStore.active.name }}</span>
        <span class="dl-sub">
          {{ downloadStore.active.progress }}%
          <template v-if="downloadStore.active.total"> · {{ downloadStore.active.downloaded }} / {{ downloadStore.active.total }}</template>
          <template v-if="downloadStore.active.statusText"> · {{ downloadStore.active.statusText }}</template>
        </span>
      </div>
      <div class="dl-track">
        <div class="dl-fill" :style="{ width: downloadStore.active.progress + '%' }"></div>
      </div>
      <button
        v-if="downloadStore.queue.length > 0"
        type="button"
        class="queue-pill"
        @click="showQueue = !showQueue"
      >
        +{{ downloadStore.queue.length }} en file
      </button>
    </div>
  </div>
</template>

<style scoped>
.download-bar-shell {
  position: fixed;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 40px));
  z-index: 9000;
}

.download-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 16px;
  border-radius: 12px;
  background: rgba(20, 14, 30, 0.92);
  border: 1px solid rgba(255, 126, 179, 0.35);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(12px);
  color: #fff;
}

.dl-meta {
  display: flex;
  flex-direction: column;
  min-width: 170px;
}

.dl-title {
  font-size: 0.88rem;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 210px;
}

.dl-sub {
  font-size: 0.76rem;
  color: #cbd5e1;
}

.dl-track {
  flex: 1;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.dl-fill {
  height: 100%;
  background: linear-gradient(90deg, #ff7eb3, #b44cff);
  transition: width 120ms linear;
}

.queue-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.queue-popover {
  margin-bottom: 8px;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(20, 14, 30, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #fff;
}

.queue-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.8rem;
  font-weight: 700;
  margin-bottom: 6px;
  color: #cbd5e1;
}

.queue-close,
.queue-remove {
  background: none;
  border: none;
  color: #94a3b8;
  font-size: 1rem;
  cursor: pointer;
}

.queue-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 0.82rem;
}

.queue-pos {
  color: #ff7eb3;
  font-weight: 700;
}

.queue-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
