<script setup>
import { defineAsyncComponent, onMounted, watch } from 'vue'
import { RouterView, useRouter } from 'vue-router'
import { getCurrentWindow } from '@tauri-apps/api/window'
import ToastNotification from './components/ToastNotification.vue'
import AlertModal from './components/AlertModal.vue'
import ContextMenu from './components/ContextMenu.vue'
import SakuraBackground from './components/SakuraBackground.vue'
import TitleBar from '@/components/TitleBar.vue' // Import TitleBar
import StartupSplash from '@/components/StartupSplash.vue'
import OfflineBanner from '@/components/OfflineBanner.vue'
import UpdateBanner from '@/components/UpdateBanner.vue'
import CommandPalette from '@/components/CommandPalette.vue'
const UpdateModal = defineAsyncComponent(() => import('./components/UpdateModal.vue'))
const ChatPopup = defineAsyncComponent(() => import('@/components/ChatPopup.vue'))
import { useDownloadStore } from '@/stores/downloadStore'
import { useUserStore } from '@/stores/userStore'
import { useFriendsStore } from '@/stores/friendsStore'
import { useNotificationStore } from '@/stores/notificationStore'
import { usePresenceStore } from '@/stores/presenceStore'
import { useChatStore } from '@/stores/chatStore'
import { useThemeStore } from '@/stores/themeStore'
import { useUpdaterStore } from '@/stores/updaterStore'
import { useSteamPurchaseStore } from '@/stores/steamPurchaseStore'
import { presenceTracker } from '@/services/presenceTracker'
import { runLauncherAutotestIfRequested } from '@/services/launcherAutotest'
import tauriAPI from '@/tauri-adapter'

const router = useRouter()

const userStore = useUserStore()
const friendsStore = useFriendsStore()
const notificationStore = useNotificationStore()
const presenceStore = usePresenceStore()
const chatStore = useChatStore()
const themeStore = useThemeStore() // Initialize theme
const updaterStore = useUpdaterStore()
const steamPurchaseStore = useSteamPurchaseStore()
const downloadStore = useDownloadStore()

onMounted(async () => {
  if (window.__TAURI_INTERNALS__) {
    void tauriAPI.setMinimizeToTray(localStorage.getItem('vextMinimizeToTray') === 'true')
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

  // Présence « En jeu » (Vext + Steam) et temps de jeu : suivi tant qu'on est connecté
  watch(() => userStore.isAuthenticated, (auth) => {
    if (auth && window.__TAURI_INTERNALS__) presenceTracker.start()
    else presenceTracker.stop()
    if (auth) {
      friendsStore.fetchFriends()
      friendsStore.startPolling()
      void notificationStore.fetchNotifications()
      notificationStore.startAutoRefresh()
      void presenceStore.load()
    } else {
      notificationStore.clear()
      presenceStore.reset()
      friendsStore.stopPolling()
      steamPurchaseStore.stopPolling()
    }
  }, { immediate: true })
  // Verification silencieuse des mises a jour 3s apres l'ouverture
  setTimeout(() => {
    updaterStore.checkForUpdates(true)
  }, 3000)

  // Mode --autotest <dossier> : exécute le scénario de test et quitte
  setTimeout(() => {
    void runLauncherAutotestIfRequested(router)
  }, 1500)
})
</script>

<template>
  <StartupSplash />
  <TitleBar /> <!-- Add TitleBar -->
  <OfflineBanner />
  <UpdateBanner />
  <CommandPalette />
  <div class="app-content">
    <RouterView />
  </div>
  <SakuraBackground />
  <ToastNotification />
  <AlertModal />
  <ContextMenu />
  <UpdateModal />
  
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
