<script setup>
import { getCurrentWindow } from '@tauri-apps/api/window';
import { wsConnected } from '@/services/native-socket';
import { useUserStore } from '@/stores/userStore';
import { useUpdaterStore } from '@/stores/updaterStore';

const userStore = useUserStore();
const updaterStore = useUpdaterStore();
const isTauri = !!window.__TAURI_INTERNALS__;
let appWindow;

if (isTauri) {
  try {
    appWindow = getCurrentWindow();
  } catch (e) {
    console.warn('Failed to get current window:', e);
  }
}

const minimize = () => appWindow?.minimize();
const toggleMaximize = () => appWindow?.toggleMaximize();
const close = () => appWindow?.close();
</script>

<template>
  <div class="titlebar" data-tauri-drag-region>
    <div class="titlebar-logo" data-tauri-drag-region>
        <span class="text-xs font-bold tracking-widest text-gray-500 uppercase select-none">VEXT</span>
        <span
          v-if="userStore.isAuthenticated && !wsConnected"
          class="ws-offline-dot"
          title="Reconnexion au serveur en cours..."
          aria-label="Reconnexion au serveur en cours"
        />
        <button
          v-if="updaterStore.status === 'available'"
          type="button"
          class="update-pill"
          @click="updaterStore.showModal = true"
        >
          MAJ v{{ updaterStore.updateInfo?.version }}
        </button>
    </div>
    <div class="titlebar-controls">
      <div class="titlebar-button" @click="minimize">
        <svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M19 13H5v-2h14z"/></svg>
      </div>
      <div class="titlebar-button" @click="toggleMaximize">
        <svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V5h14v14z"/></svg>
      </div>
      <div class="titlebar-button close" @click="close">
        <svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M19 6.41L17.59 5L12 10.59L6.41 5L5 6.41L10.59 12L5 17.59L6.41 19L12 13.41L17.59 19L19 17.59L13.41 12z"/></svg>
      </div>
    </div>
  </div>

</template>

<style scoped>
.titlebar {
  height: 32px;
  background: #1a1a1ae6; /* Dark slightly transparent */
  user-select: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10000;
  padding-left: 15px;
  backdrop-filter: blur(5px);
  border-bottom: 1px solid #333;
  -webkit-app-region: drag; /* Standard dragging for Wry/WebView2 */
}

.titlebar-logo {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #fff;
  font-weight: 600;
  pointer-events: none;
  letter-spacing: 0.5px;
}

.ws-offline-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.7);
  animation: ws-pulse 1.6s ease-in-out infinite;
}

@keyframes ws-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
}

.update-pill {
  pointer-events: auto;
  -webkit-app-region: no-drag;
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  color: #a5b4fc;
  background: rgba(99, 102, 241, 0.16);
  border: 1px solid rgba(99, 102, 241, 0.4);
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s, color 0.2s;
}

.update-pill:hover {
  color: #e0e7ff;
  background: rgba(99, 102, 241, 0.3);
  border-color: rgba(129, 140, 248, 0.7);
}

.titlebar-controls {
  display: flex;
  height: 100%;
  -webkit-app-region: no-drag; /* CRITICAL: Allows buttons to be clicked */
}

.titlebar-button {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: 46px;
  height: 100%;
  color: #fff;
  transition: background 0.2s;
  cursor: default;
}

.titlebar-button:hover {
  background: #333;
}

.titlebar-button.close:hover {
  background: #e81123;
  color: #fff;
}
</style>
