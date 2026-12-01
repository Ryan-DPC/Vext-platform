<script setup>
import { defineAsyncComponent, onMounted } from 'vue'
import { RouterView } from 'vue-router'
import { getCurrentWindow } from '@tauri-apps/api/window'
import ToastNotification from './components/ToastNotification.vue'
import AlertModal from './components/AlertModal.vue'
import SakuraBackground from './components/SakuraBackground.vue'
import TitleBar from '@/components/TitleBar.vue' // Import TitleBar
const UpdateModal = defineAsyncComponent(() => import('./components/UpdateModal.vue'))
const ChatPopup = defineAsyncComponent(() => import('@/components/ChatPopup.vue'))
import DownloadBar from './components/DownloadBar.vue'
import { useDownloadStore } from '@/stores/downloadStore'
import { useUserStore } from '@/stores/userStore'
import { useChatStore } from '@/stores/chatStore'
import { useThemeStore } from '@/stores/themeStore'
import { useUpdaterStore } from '@/stores/updaterStore'
import { useSteamPurchaseStore } from '@/stores/steamPurchaseStore'
import { useLobbyStore } from '@/stores/lobbyStore'
import { socketService } from '@/services/socket'
import tauriAPI from '@/tauri-adapter'

const userStore = useUserStore()
const chatStore = useChatStore()
const themeStore = useThemeStore() // Initialize theme
const updaterStore = useUpdaterStore()
const steamPurchaseStore = useSteamPurchaseStore()
const lobbyStore = useLobbyStore()
const downloadStore = useDownloadStore()

onMounted(async () => {
  if (window.__TAURI_INTERNALS__) {
    try {
      const win = getCurrentWindow()
      await win.show()
      await win.setFocus()
    } catch (e) {
      console.warn('Failed to ensure window shown:', e)
    }
  }

  updaterStore.init()
  steamPurchaseStore.init()
  downloadStore.initListeners()

  if (window.__TAURI_INTERNALS__) {
    tauriAPI.onGameStatus((payload) => {
      if (payload?.status === 'running') {
        socketService.updateStatus('in-game', lobbyStore.currentLobby?.id, payload.gameName || payload.folderName)
      }
    })
    tauriAPI.onGamePresence?.((payload) => {
      const baseName = payload?.gameName || 'En jeu'
      const details = payload?.details ? `${baseName} (${payload.details})` : baseName
      socketService.updateStatus('in-game', payload?.lobbyId || lobbyStore.currentLobby?.id, details)
    })
    tauriAPI.onGameExited(() => {
      socketService.updateStatus('online')
    })
  }
  // Verification silencieuse des mises a jour 3s apres l'ouverture
  setTimeout(() => {
    updaterStore.checkForUpdates(true)
  }, 3000)
})
</script>

<template>
  <TitleBar /> <!-- Add TitleBar -->
  <div class="app-content">
    <RouterView />
  </div>
  <SakuraBackground />
  <ToastNotification />
  <AlertModal />
  <UpdateModal />
  <DownloadBar />
  
  <Transition name="chat-pop">
    <ChatPopup 
      v-if="userStore.isAuthenticated && chatStore.activeChatFriend" 
      :friend="chatStore.activeChatFriend" 
      @close="chatStore.closeChat()" 
    />
  </Transition>
</template>

<style>
.app-content {
  padding-top: 32px; /* Space for TitleBar */
  position: relative;
  z-index: 1;
  min-height: 100vh;
  box-sizing: border-box;
}
</style>
