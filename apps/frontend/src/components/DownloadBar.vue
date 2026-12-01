<script setup lang="ts">
import { ref } from 'vue'
import { useDownloadStore } from '@/stores/downloadStore'

defineProps<{ expanded?: boolean }>()

const downloadStore = useDownloadStore()
const showQueue = ref(false)
</script>

<template>
  <div
    v-if="(downloadStore.active || downloadStore.queue.length > 0) && !downloadStore.activeCardVisible"
    class="dl-sidebar-widget"
  >
    <!-- Collapsed (60px sidebar): minimal download icon + % + thin bar -->
    <div
      v-if="!expanded"
      class="dl-collapsed"
      :title="downloadStore.active ? `${downloadStore.active.name} (${downloadStore.active.progress}%)` : `${downloadStore.queue.length} en file`"
    >
      <div class="dl-icon-wrap">
        <i class="fas fa-download dl-pulse"></i>
        <span v-if="downloadStore.queue.length > 0" class="dl-badge">+{{ downloadStore.queue.length }}</span>
      </div>
      <span class="dl-pct">{{ downloadStore.active?.progress ?? 0 }}%</span>
      <div class="dl-mini-track">
        <div class="dl-fill" :style="{ width: (downloadStore.active?.progress ?? 0) + '%' }"></div>
      </div>
    </div>

    <!-- Expanded (220px sidebar): compact card -->
    <div v-else class="dl-expanded">
      <div v-if="showQueue && downloadStore.queue.length > 0" class="queue-list">
        <div class="queue-header">
          <span>File ({{ downloadStore.queue.length }})</span>
          <button type="button" class="queue-close" @click="showQueue = false">&times;</button>
        </div>
        <div v-for="(item, idx) in downloadStore.queue" :key="item.id" class="queue-item">
          <span class="queue-pos">#{{ idx + 1 }}</span>
          <span class="queue-name" :title="item.name">{{ item.name }}</span>
          <button type="button" class="queue-remove" title="Retirer de la file" @click="downloadStore.removeFromQueue(item.id)">&times;</button>
        </div>
      </div>

      <div v-if="downloadStore.active" class="dl-card">
        <div class="dl-header">
          <i class="fas fa-download dl-pulse"></i>
          <span class="dl-title" :title="downloadStore.active.name">{{ downloadStore.active.name }}</span>
        </div>
        <div class="dl-track">
          <div class="dl-fill" :style="{ width: downloadStore.active.progress + '%' }"></div>
        </div>
        <div class="dl-meta">
          <span class="dl-sub">
            {{ downloadStore.active.progress }}%
            <template v-if="downloadStore.active.total"> · {{ downloadStore.active.downloaded }} / {{ downloadStore.active.total }}</template>
            <template v-else-if="downloadStore.active.statusText"> · {{ downloadStore.active.statusText }}</template>
          </span>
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
    </div>
  </div>
</template>

<style scoped>
.dl-sidebar-widget {
  width: 100%;
  color: #fff;
}

/* Collapsed state (60px) */
.dl-collapsed {
  width: 44px;
  margin: 0 auto;
  padding: 6px 4px;
  border-radius: 10px;
  background: rgba(255, 126, 179, 0.08);
  border: 1px solid rgba(255, 126, 179, 0.25);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.dl-icon-wrap {
  position: relative;
  font-size: 0.95rem;
  color: #ff7eb3;
}

.dl-badge {
  position: absolute;
  top: -5px;
  right: -10px;
  padding: 0 4px;
  border-radius: 999px;
  background: #b44cff;
  color: #fff;
  font-size: 0.6rem;
  font-weight: 700;
  line-height: 1.3;
}

.dl-pct {
  font-size: 0.65rem;
  font-weight: 700;
  color: #cbd5e1;
}

.dl-mini-track {
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

/* Expanded state (220px) */
.dl-expanded {
  margin: 0 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dl-card {
  padding: 10px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 126, 179, 0.3);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dl-header {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.8rem;
  font-weight: 700;
}

.dl-header i {
  color: #ff7eb3;
  font-size: 0.78rem;
  flex-shrink: 0;
}

.dl-title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dl-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.dl-fill {
  height: 100%;
  background: linear-gradient(90deg, #ff7eb3, #b44cff);
  transition: width 120ms linear;
}

.dl-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dl-sub {
  font-size: 0.68rem;
  color: #cbd5e1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.queue-pill {
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 0.65rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.queue-list {
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(20, 14, 30, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.queue-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.72rem;
  font-weight: 700;
  margin-bottom: 4px;
  color: #cbd5e1;
}

.queue-close,
.queue-remove {
  background: none;
  border: none;
  color: #94a3b8;
  font-size: 0.9rem;
  cursor: pointer;
}

.queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  font-size: 0.74rem;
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

.dl-pulse {
  animation: dlPulse 1.6s ease-in-out infinite;
}

@keyframes dlPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}
</style>
