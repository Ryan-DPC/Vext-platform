<template>
  <div v-if="isVisible" class="modal-overlay" @click.self="close">
    <div class="modal-content">
      <div class="modal-header">
        <h3>💾 Choisir le disque d'installation</h3>
        <button @click="close" class="close-btn">&times;</button>
      </div>

      <div class="modal-body">
        <p>Sélectionnez le disque où installer vos jeux VEXT.</p>
        <p class="info">
          Une bibliothèque style Steam sera créée automatiquement :
          <code>{{ previewPath }}</code>
        </p>

        <div v-if="isLoadingDrives" class="drives-loading">
          Recherche des disques disponibles...
        </div>

        <div v-else-if="drives.length > 0" class="drives-list">
          <button
            v-for="drive in drives"
            :key="drive.path"
            type="button"
            class="drive-card"
            :class="{ selected: selectedPath === drive.path }"
            @click="selectedPath = drive.path"
          >
            <div class="drive-top">
              <div class="drive-title">
                <span class="drive-icon">💿</span>
                <span class="drive-letter">{{ drive.path }}</span>
                <span class="drive-label">{{ drive.label }}</span>
              </div>
              <span v-if="drive.total_bytes > 0" class="drive-space">
                {{ formatBytes(drive.free_bytes) }} libres / {{ formatBytes(drive.total_bytes) }}
              </span>
            </div>
            <div v-if="drive.total_bytes > 0" class="drive-bar">
              <div
                class="drive-bar-used"
                :style="{ width: usedPercent(drive) + '%' }"
              ></div>
            </div>
          </button>
        </div>

        <div class="form-actions">
          <button @click="confirm" class="btn-primary" :disabled="!selectedPath">
            Installer sur ce disque
          </button>
          <button @click="close" class="btn-secondary">
            Annuler
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import tauriAPI, { type DriveInfo } from '../tauri-adapter'

const isVisible = ref(false)
const selectedPath = ref('')
const drives = ref<DriveInfo[]>([])
const isLoadingDrives = ref(false)
const resolveCallback = ref<((value: string | null) => void) | null>(null)
const isDesktop = ref(false)

onMounted(() => {
  isDesktop.value = Boolean((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__)
})

const previewPath = computed(() => {
  const base = (selectedPath.value || 'D:\\').replace(/[\\/]+$/, '')
  if (base.toUpperCase() === 'C:') {
    return 'C:\\Program Files\\VEXT\\vextapps\\common\\<jeu>'
  }
  const sep = base.includes('/') ? '/' : '\\'
  if (base.toLowerCase().endsWith('vextlibrary')) {
    return `${base}${sep}vextapps${sep}common${sep}<jeu>`
  }
  return `${base}${sep}VextLibrary${sep}vextapps${sep}common${sep}<jeu>`
})

const formatBytes = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '0 Go'
  const gb = bytes / (1024 ** 3)
  if (gb >= 1000) {
    return `${(gb / 1024).toFixed(2)} To`
  }
  return `${gb.toFixed(1)} Go`
}

const usedPercent = (drive: DriveInfo): number => {
  if (!drive.total_bytes || drive.total_bytes <= 0) return 0
  const used = Math.max(0, drive.total_bytes - drive.free_bytes)
  return Math.min(100, Math.round((used / drive.total_bytes) * 100))
}

const loadDrives = async () => {
  isLoadingDrives.value = true
  try {
    const found = await tauriAPI.listDrives()
    drives.value = found
    if (found.length > 0) {
      // Préférer un disque secondaire (ex: D:\) s'il existe et a de l'espace, sinon le premier disque
      const preferred = found.find((d) => !d.path.toUpperCase().startsWith('C:')) ?? found[0]
      if (preferred) {
        selectedPath.value = preferred.path
      }
    }
  } finally {
    isLoadingDrives.value = false
  }
}

// allowed : limiter le choix aux disques de bibliothèque déjà configurés (choix du disque à chaque installation)
const allowedPaths = ref<string[] | null>(null)
const normPath = (p: string) => p.trim().replace(/[\\/]+$/, '').toUpperCase()

const show = (allowed?: string[], preselect?: string): Promise<string | null> => {
  selectedPath.value = ''
  allowedPaths.value = allowed && allowed.length ? allowed : null
  isVisible.value = true
  void loadDrives().then(() => {
    if (allowedPaths.value) {
      drives.value = drives.value.filter(d => allowedPaths.value!.some(a => normPath(a) === normPath(d.path)))
      const pre = drives.value.find(d => preselect && normPath(d.path) === normPath(preselect)) ?? drives.value[0]
      if (pre) selectedPath.value = pre.path
    }
  })

  return new Promise((resolve) => {
    resolveCallback.value = resolve
  })
}

const close = () => {
  isVisible.value = false
  if (resolveCallback.value) {
    resolveCallback.value(null)
    resolveCallback.value = null
  }
}

const confirm = () => {
  if (!selectedPath.value) return

  isVisible.value = false
  if (resolveCallback.value) {
    resolveCallback.value(selectedPath.value)
    resolveCallback.value = null
  }
}

defineExpose({ show, close })
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0, 0, 0, 0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10000;
}

.modal-content {
  background: #1e1e1e;
  border-radius: 12px;
  width: 90%;
  max-width: 600px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5);
  border: 1px solid #333;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 1px solid #333;
}

.modal-header h3 {
  margin: 0;
  font-size: 1.25rem;
  color: #fff;
}

.close-btn {
  background: none;
  border: none;
  font-size: 2rem;
  color: #888;
  cursor: pointer;
  padding: 0;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.close-btn:hover {
  color: #fff;
}

.modal-body {
  padding: 24px 28px;
}

.modal-body p {
  margin-bottom: 8px;
  color: #ccc;
}

.info {
  font-size: 0.88rem;
  color: #9aa4b2;
  margin-bottom: 18px;
}

.info code,
.custom-selected code {
  display: inline-block;
  margin-top: 4px;
  padding: 2px 8px;
  border-radius: 4px;
  background: #2a2a2a;
  color: #6ab7ff;
  font-size: 0.85rem;
}

.drives-loading {
  padding: 20px;
  text-align: center;
  color: #9aa4b2;
  background: #252525;
  border-radius: 8px;
  margin-bottom: 16px;
}

.drives-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
  max-height: 260px;
  overflow-y: auto;
}

.drive-card {
  width: 100%;
  text-align: left;
  padding: 14px 16px;
  background: #252525;
  border: 1px solid #383838;
  border-radius: 8px;
  color: #fff;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.drive-card:hover {
  background: #2c2c2c;
  border-color: #555;
}

.drive-card.selected {
  background: rgba(74, 158, 255, 0.14);
  border-color: #4a9eff;
}

.drive-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.drive-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}

.drive-letter {
  color: #fff;
  font-size: 1rem;
}

.drive-label {
  color: #9aa4b2;
  font-weight: 400;
  font-size: 0.92rem;
}

.drive-space {
  color: #9aa4b2;
  font-size: 0.85rem;
  white-space: nowrap;
}

.drive-bar {
  margin-top: 10px;
  height: 6px;
  border-radius: 999px;
  background: #333;
  overflow: hidden;
}

.drive-bar-used {
  height: 100%;
  background: #4a9eff;
  border-radius: 999px;
}

.custom-selected {
  margin-bottom: 12px;
  font-size: 0.88rem;
  color: #ccc;
}

.custom-row {
  margin-bottom: 12px;
}

.btn-browse {
  padding: 9px 14px;
  background: #2b2b2b;
  border: 1px solid #444;
  border-radius: 6px;
  color: #ddd;
  font-size: 0.9rem;
  cursor: pointer;
  transition: all 0.2s;
}

.btn-browse:hover {
  background: #383838;
  border-color: #555;
}

.form-actions {
  display: flex;
  gap: 12px;
  margin-top: 20px;
}

.btn-primary, .btn-secondary {
  flex: 1;
  padding: 12px 24px;
  border: none;
  border-radius: 6px;
  font-size: 1rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}

.btn-primary {
  background: #4a9eff;
  color: white;
}

.btn-primary:hover:not(:disabled) {
  background: #3a8eef;
}

.btn-primary:disabled {
  background: #333;
  color: #666;
  cursor: not-allowed;
}

.btn-secondary {
  background: #333;
  color: #ccc;
}

.btn-secondary:hover {
  background: #444;
  color: #fff;
}
</style>
