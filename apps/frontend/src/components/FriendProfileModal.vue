<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import axios from 'axios'
import { avatarSrc, onAvatarError } from '@/utils/avatar'
import { useLobbyStore } from '@/stores/lobbyStore'
import { useToastStore } from '@/stores/toastStore'
import { useUserStore } from '@/stores/userStore'
import { useChatStore } from '@/stores/chatStore'

const props = withDefaults(
  defineProps<{
    friend: any | null
    /** When true, "Send a message" emits `open-chat` so the host view opens the conversation itself. */
    inlineChat?: boolean
  }>(),
  { inlineChat: false }
)
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-chat', friend: any): void
}>()

const lobbyStore = useLobbyStore()
const toastStore = useToastStore()
const userStore = useUserStore()
const chatStore = useChatStore()

const loading = ref(false)
const profile = ref<any>(null)
const badges = ref<any[]>([])

const isSelf = computed(() => {
  const me = String((userStore.user as any)?.id || (userStore.user as any)?._id || '')
  const target = String(props.friend?.id || props.friend?._id || '')
  return Boolean(me && target && me === target)
})

watch(
  () => props.friend,
  async (f) => {
    if (!f?.id) {
      profile.value = null
      badges.value = []
      return
    }
    profile.value = { ...f }
    badges.value = []
    loading.value = true
    try {
      const [userRes, badgeRes] = await Promise.all([
        axios.get(`/users/${f.id}`).catch(() => null),
        axios.get(`/users/${f.id}/badges`).catch(() => null)
      ])
      if (userRes?.data) {
        const u = userRes.data.user || userRes.data
        profile.value = { ...f, ...u }
      }
      if (badgeRes?.data) {
        const list = Array.isArray(badgeRes.data) ? badgeRes.data : (badgeRes.data.badges || [])
        badges.value = list
      }
    } finally {
      loading.value = false
    }
  },
  { immediate: true }
)

const statusLabel = (f: any) => {
  const game = f?.currentGame || f?.current_game
  if (f?.status === 'in-game') return game ? `En jeu · ${game}` : 'En jeu'
  if (f?.status === 'online') return 'En ligne'
  return 'Hors ligne'
}

const sendMessage = () => {
  const friend = props.friend
  if (!friend?.id) return
  emit('close')
  if (props.inlineChat) {
    emit('open-chat', friend)
    return
  }
  // The floating chat window is available on every page and keeps the user where they are.
  chatStore.openChat(friend)
}

const joinGame = () => {
  const lobbyId = profile.value?.lobbyId || props.friend?.lobbyId
  if (!lobbyId) return
  lobbyStore.joinLobby(lobbyId)
  toastStore.success(`Salon rejoint (${profile.value?.username || 'Ami'})`)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="friend" class="fp-backdrop" @click.self="emit('close')">
      <div class="fp-card">
        <button type="button" class="fp-close" title="Fermer" @click="emit('close')">
          <i class="fas fa-times"></i>
        </button>

        <div class="fp-header">
          <img :src="avatarSrc(profile?.profile_pic || friend.profile_pic)" class="fp-avatar" @error="onAvatarError" />
          <div class="fp-identity">
            <div class="fp-name-row">
              <h3>{{ profile?.username || friend.username }}</h3>
              <span class="fp-level">Niveau {{ profile?.level || 1 }}</span>
            </div>
            <div class="fp-status" :class="`st-${profile?.status || friend.status || 'offline'}`">
              <span class="fp-dot"></span>
              <span>{{ statusLabel(profile || friend) }}</span>
            </div>
          </div>
        </div>

        <div class="fp-section">
          <h4>Bio</h4>
          <p class="fp-bio" :class="{ muted: !profile?.bio }">
            {{ profile?.bio || 'Aucune bio renseignée.' }}
          </p>
        </div>

        <div class="fp-section">
          <h4>Badges ({{ badges.length }})</h4>
          <div v-if="badges.length > 0" class="fp-badges">
            <div v-for="b in badges" :key="b.id || b._id || b.name" class="fp-badge" :title="b.description || b.name">
              <img v-if="b.icon_url || b.image_url" :src="b.icon_url || b.image_url" :alt="b.name" />
              <i v-else class="fas fa-medal"></i>
              <span>{{ b.name }}</span>
            </div>
          </div>
          <p v-else class="fp-bio muted">{{ loading ? 'Chargement...' : 'Aucun badge débloqué.' }}</p>
        </div>

        <div v-if="!isSelf" class="fp-actions">
          <button type="button" class="fp-btn fp-btn-primary" @click="sendMessage">
            <i class="fas fa-comment"></i>
            <span>Envoyer un message</span>
          </button>
          <button
            v-if="profile?.lobbyId || friend.lobbyId"
            type="button"
            class="fp-btn fp-btn-join"
            @click="joinGame"
          >
            <i class="fas fa-gamepad"></i>
            <span>Rejoindre la partie</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.fp-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9500;
  padding: 16px;
}

.fp-card {
  position: relative;
  width: 100%;
  max-width: 420px;
  background: var(--bg-secondary, #161822);
  color: var(--text-primary, #f8fafc);
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.12));
  border-radius: 16px;
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-shadow: 0 24px 48px rgba(0, 0, 0, 0.45);
}

.fp-close {
  position: absolute;
  top: 14px;
  right: 14px;
  background: transparent;
  border: none;
  color: var(--text-secondary, #94a3b8);
  cursor: pointer;
  font-size: 1rem;
  padding: 4px 8px;
}

.fp-close:hover {
  color: var(--text-primary, #f8fafc);
}

.fp-header {
  display: flex;
  align-items: center;
  gap: 14px;
}

.fp-avatar {
  width: 64px;
  height: 64px;
  border-radius: 14px;
  object-fit: cover;
  border: 2px solid var(--accent-primary, #ff7eb3);
}

.fp-identity {
  flex: 1;
  min-width: 0;
}

.fp-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.fp-name-row h3 {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
}

.fp-level {
  font-size: 0.74rem;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.12));
}

.fp-status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  font-size: 0.85rem;
  color: var(--text-secondary, #94a3b8);
}

.fp-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #64748b;
}

.fp-status.st-online { color: #22c55e; }
.fp-status.st-online .fp-dot { background: #22c55e; }
.fp-status.st-in-game { color: #38bdf8; }
.fp-status.st-in-game .fp-dot { background: #38bdf8; }

.fp-section h4 {
  margin: 0 0 6px;
  font-size: 0.78rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-secondary, #94a3b8);
}

.fp-bio {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.45;
}

.fp-bio.muted {
  color: var(--text-secondary, #94a3b8);
  font-style: italic;
}

.fp-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.fp-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.12);
  border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.12));
  font-size: 0.8rem;
  font-weight: 600;
}

.fp-badge img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.fp-actions {
  display: flex;
  gap: 10px;
  margin-top: 4px;
}

.fp-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 10px;
  border: none;
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
}

.fp-btn-primary {
  background: linear-gradient(135deg, #ff7eb3, #ff5c9e);
  color: #fff;
}

.fp-btn-join {
  background: #2563eb;
  color: #fff;
}
</style>
