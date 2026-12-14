<script setup lang="ts">
import { ref } from 'vue'
import { useDownloadStore, type DownloadHistoryItem } from '@/stores/downloadStore'
import tauriAPI from '@/tauri-adapter'

defineProps<{ expanded?: boolean }>()

const downloadStore = useDownloadStore()
const showQueue = ref(false)
const showHistory = ref(false)

const openInstallFolder = (item?: DownloadHistoryItem) => {
  const base = item?.installPath || localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath') || ''
  if (!base) return
  const cleanBase = base.replace(/[\\/]+$/, '')
  const target = item?.folderName ? `${cleanBase}\\${item.folderName}` : cleanBase
  void tauriAPI.openFolder(target)
}

const historyStatusLabel = (status: DownloadHistoryItem['status']) =>
  status === 'completed' ? 'Terminé' : status === 'cancelled' ? 'Annulé' : 'Échec'
</script>

<template>
  <div
    v-if="(downloadStore.hasActivity || (expanded && downloadStore.history.length > 0)) && !downloadStore.activeCardVisible"
    class="dl-sidebar-widget"
  >
    <!-- Collapsed (60px sidebar): minimal download icon + % + thin bar -->
    <div
      v-if="!expanded"
      class="dl-collapsed"
      :title="downloadStore.active ? `${downloadStore.active.name} (${downloadStore.activeProgress}%)` : `${downloadStore.queue.length} en file`"
    >
      <div class="dl-icon-wrap">
        <i class="fas fa-download dl-pulse"></i>
        <span v-if="downloadStore.queue.length > 0" class="dl-badge">+{{ downloadStore.queue.length }}</span>
      </div>
      <template v-if="downloadStore.active">
        <span class="dl-pct">{{ downloadStore.activeProgress }}%</span>
        <div class="dl-mini-track">
          <div class="dl-fill" :style="{ width: downloadStore.activeProgress + '%' }"></div>
        </div>
      </template>
      <span v-else class="dl-pct">En file</span>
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

      <div v-if="showHistory && downloadStore.history.length > 0" class="queue-list">
        <div class="queue-header">
          <span>Historique ({{ downloadStore.history.length }})</span>
          <div class="queue-header-actions">
            <button type="button" class="queue-folder-btn" title="Ouvrir le dossier d'installation" @click="openInstallFolder()">
              <i class="fas fa-folder-open"></i>
            </button>
            <button type="button" class="queue-clear" @click="downloadStore.clearHistory()">Vider</button>
            <button type="button" class="queue-close" @click="showHistory = false">&times;</button>
          </div>
        </div>
        <div v-for="(item, idx) in downloadStore.history.slice(0, 6)" :key="`${item.id}-${idx}`" class="queue-item">
          <i
            class="fas"
            :class="item.status === 'completed' ? 'fa-check-circle text-ok' : item.status === 'cancelled' ? 'fa-ban text-muted' : 'fa-exclamation-circle text-err'"
          ></i>
          <span class="queue-name" :title="item.error || item.name">{{ item.name }}</span>
          <span class="queue-status-tag">{{ historyStatusLabel(item.status) }}</span>
          <button
            v-if="item.status === 'completed' && (item.installPath || item.folderName)"
            type="button"
            class="queue-folder-btn"
            title="Ouvrir le dossier"
            @click="openInstallFolder(item)"
          >
            <i class="fas fa-folder-open"></i>
          </button>
        </div>
      </div>

      <div v-if="downloadStore.active" class="dl-card">
        <div class="dl-header">
          <i class="fas" :class="downloadStore.isPaused ? 'fa-pause' : 'fa-download dl-pulse'"></i>
          <span class="dl-title" :title="downloadStore.active.name">{{ downloadStore.active.name }}</span>
          <div class="dl-controls">
            <button
              type="button"
              class="dl-ctrl-btn"
              :title="downloadStore.isPaused ? 'Reprendre' : 'Pause'"
              @click="downloadStore.togglePause()"
            >
              <i class="fas" :class="downloadStore.isPaused ? 'fa-play' : 'fa-pause'"></i>
            </button>
            <button
              type="button"
              class="dl-ctrl-btn dl-ctrl-cancel"
              title="Annuler"
              @click="downloadStore.cancelActive()"
            >
              <i class="fas fa-times"></i>
            </button>
          </div>
        </div>
        <div class="dl-track">
          <div class="dl-fill" :style="{ width: downloadStore.activeProgress + '%' }"></div>
        </div>
        <div class="dl-meta">
          <span class="dl-sub">
            {{ downloadStore.activeProgress }}%
            <template v-if="downloadStore.isPaused"> · En pause</template>
            <template v-else-if="downloadStore.active.speed"> · {{ downloadStore.active.speed }}</template>
            <template v-if="!downloadStore.isPaused && downloadStore.active.eta"> · ETA {{ downloadStore.active.eta }}</template>
            <template v-else-if="downloadStore.active.total"> · {{ downloadStore.active.downloaded }} / {{ downloadStore.active.total }}</template>
            <template v-else-if="downloadStore.active.statusText"> · {{ downloadStore.active.statusText }}</template>
          </span>
          <div class="dl-pills">
            <button
              v-if="downloadStore.queue.length > 0"
              type="button"
              class="queue-pill"
              @click="showQueue = !showQueue; showHistory = false"
            >
              +{{ downloadStore.queue.length }} en file
            </button>
            <button
              v-if="downloadStore.history.length > 0"
              type="button"
              class="queue-pill"
              title="Historique"
              @click="showHistory = !showHistory; showQueue = false"
            >
              <i class="fas fa-history"></i>
            </button>
          </div>
        </div>
      </div>

      <button
        v-else-if="downloadStore.history.length > 0"
        type="button"
        class="history-idle-btn"
        @click="showHistory = !showHistory"
      >
        <i class="fas fa-history"></i>
        <span>Historique ({{ downloadStore.history.length }})</span>
      </button>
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

.queue-status-tag {
  font-size: 0.65rem;
  color: #94a3b8;
  flex-shrink: 0;
}

.queue-folder-btn {
  background: none;
  border: none;
  color: #94a3b8;
  cursor: pointer;
  font-size: 0.72rem;
  padding: 0 3px;
}

.queue-folder-btn:hover {
  color: #fff;
}

.dl-pulse {
  animation: dlPulse 1.6s ease-in-out infinite;
}

@keyframes dlPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}
.dl-controls {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dl-ctrl-btn {
  background: rgba(255, 255, 255, 0.08);
  border: none;
  color: #cbd5e1;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.65rem;
  cursor: pointer;
}

.dl-ctrl-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.dl-ctrl-cancel:hover {
  background: rgba(248, 113, 113, 0.25);
  color: #f87171;
}

.dl-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.queue-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.queue-clear {
  background: none;
  border: none;
  color: #9ca3af;
  font-size: 0.7rem;
  cursor: pointer;
}

.queue-clear:hover {
  color: #fff;
}

.history-idle-btn {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #9ca3af;
  font-size: 0.75rem;
  cursor: pointer;
}

.history-idle-btn:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}

.text-ok { color: #34d399; }
.text-err { color: #f87171; }
.text-muted { color: #9ca3af; }
</style>
