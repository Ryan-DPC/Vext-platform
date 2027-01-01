<script setup lang="ts">
import UsernameLabel from '@/components/UsernameLabel.vue'
import { ref, onMounted, computed, watch, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import axios from 'axios'
import { useUserStore } from '../stores/userStore'
import { useItemStore } from '../stores/itemStore'
import { useLayoutStore } from '../stores/layoutStore'
import { useToastStore } from '../stores/toastStore'
import { avatarSrc, onAvatarError } from '../utils/avatar'
import { getApiUrl } from '../utils/url'
import StatsChart from '../components/StatsChart.vue'
import { statsService } from '../services/stats.service'
import { currentGame } from '../services/presenceTracker'

const router = useRouter()
const userStore = useUserStore()
const itemStore = useItemStore()
const layoutStore = useLayoutStore()
const toastStore = useToastStore()

const defaultGameImg = `${getApiUrl()}/public/default-game.svg`

const activeTab = ref<'profile' | 'inventory'>('profile')
const typeFilter = ref('')
const profileLoaded = ref(false)

const globalStats = ref<any>(null)
const friends = ref<any[]>([])
const recentGames = ref<any[]>([])
const groups = ref<any[]>([])

// Edit profile modal
const showEditModal = ref(false)
const editUsername = ref('')
const editBio = ref('')
const savingProfile = ref(false)

const openEditModal = () => {
  editUsername.value = userStore.user?.username || ''
  editBio.value = userStore.user?.bio || ''
  showEditModal.value = true
}

const closeEditModal = () => {
  if (!savingProfile.value) showEditModal.value = false
}

const saveProfile = async () => {
  const username = editUsername.value.trim()
  if (!username) {
    toastStore.error("Le nom d'utilisateur est requis")
    return
  }
  savingProfile.value = true
  try {
    const res = await userStore.updateProfile({
      username,
      bio: editBio.value.trim()
    })
    if (res?.success === false) {
      toastStore.error(res.error || 'Erreur lors de la mise à jour')
      return
    }
    await userStore.fetchProfile()
    showEditModal.value = false
    toastStore.success('Profil mis à jour')
  } catch (error: any) {
    toastStore.error(error.response?.data?.message || 'Erreur lors de la mise à jour')
  } finally {
    savingProfile.value = false
  }
}

const fetchFriends = async () => {
  try {
    const response = await axios.get('/friends/list')
    friends.value = Array.isArray(response.data) ? response.data : (response.data.friends || [])
  } catch {
    console.error('Failed to fetch friends')
  }
}

const fetchGroups = async () => {
  try {
    const response = await axios.get('/groups/my-groups')
    groups.value = Array.isArray(response.data) ? response.data : (response.data.groups || [])
  } catch {
    console.error('Failed to fetch groups')
  }
}

const fetchRecentGames = async () => {
  try {
    const response = await axios.get('/users/recent-games')
    recentGames.value = response.data.games || []
  } catch {
    console.error('Failed to fetch recent games')
  }
}

const fetchGlobalStats = async () => {
  globalStats.value = await statsService.getGlobalStats()
}

/** « 2 h 05 » ou « 12 min » à partir de minutes. */
const formatPlaytime = (minutes?: number) => {
  const m = Math.max(0, Math.round(minutes || 0))
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

const friendStatusText = (f: any) => {
  if (f.status === 'in-game') return f.current_game ? `En jeu · ${f.current_game}` : 'En jeu'
  return f.status === 'online' ? 'En ligne' : 'Hors ligne'
}

interface TopGameView {
  id: string
  name: string
  platform?: string
  minutes: number
  share: number
}

/** Top games normalized to minutes, with their share relative to the most played one. */
const topGames = computed<TopGameView[]>(() => {
  const games = ((globalStats.value?.topGames || []) as any[]).map((g) => ({
    id: String(g.id),
    name: String(g.name),
    platform: g.platform as string | undefined,
    minutes: Math.max(0, Math.round(g.minutes ?? Number(g.hours) * 60) || 0)
  }))
  const maxMinutes = Math.max(...games.map((g) => g.minutes), 0)
  return games.map((g) => ({
    ...g,
    share: maxMinutes > 0 ? Math.max((g.minutes / maxMinutes) * 100, 4) : 0
  }))
})

const platformLabel = (p?: string) =>
  ({ steam: 'Steam', vext: 'Vext', epic: 'Epic', riot: 'Riot' } as Record<string, string>)[p || ''] || ''

const openGame = (game: any) => {
  const id = game?.game_id?._id || game?.game_id?.id || game?.game_id
  if (id && typeof id === 'string') {
    router.push(`/games/details/${id}`)
  }
}

let refreshTimer: ReturnType<typeof setInterval> | null = null

const fileInput = ref<HTMLInputElement | null>(null)
const triggerFileInput = () => fileInput.value?.click()

const handleFileUpload = async (event: Event) => {
  const target = event.target as HTMLInputElement
  if (!target.files || target.files.length === 0) return
  const file = target.files[0]
  if (!file) return
  const formData = new FormData()
  formData.append('avatar', file as Blob)

  try {
    const reader = new FileReader()
    reader.onload = (e) => {
      if (userStore.user && e.target?.result) userStore.user.profile_pic = e.target.result as string
    }
    reader.readAsDataURL(file)
    const response = await axios.post('/users/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    if (response.data.success) {
      userStore.user.profile_pic = response.data.profile_pic
      toastStore.success('Avatar mis à jour')
    }
  } catch (error) {
    console.error('Upload failed:', error)
    toastStore.error("Échec de l'envoi de l'avatar")
    await userStore.fetchProfile()
  } finally {
    target.value = ''
  }
}

const badges = computed(() =>
  itemStore.myItems
    .filter((i: any) => i.item?.item_type === 'badge' && i.is_equipped)
    .map((i: any) => i.item)
)

const equippedBanner = computed(() => {
  const equipped = itemStore.myItems.find((i: any) => i.item?.item_type === 'banner' && i.is_equipped)
  return equipped?.item?.image_url || null
})

const equippedFrame = computed(() => {
  const equipped = itemStore.myItems.find((i: any) => i.item?.item_type === 'avatar_frame' && i.is_equipped)
  return equipped?.item?.image_url || null
})

const equippedBackground = computed(() => {
  const equipped = itemStore.myItems.find((i: any) => i.item?.item_type === 'background' && i.is_equipped)
  return equipped?.item?.image_url || null
})

const xpPercent = computed(() => Math.min(100, Math.max(0, userStore.user?.xp || 0)))

watch(
  equippedBackground,
  (newVal) => {
    layoutStore.setBackground(newVal)
  },
  { immediate: true }
)

onUnmounted(() => {
  layoutStore.setBackground(null)
  if (refreshTimer) clearInterval(refreshTimer)
})

onMounted(async () => {
  await Promise.all([
    userStore.fetchProfile(),
    itemStore.fetchMyItems(),
    fetchFriends(),
    fetchRecentGames(),
    fetchGlobalStats(),
    fetchGroups()
  ])
  profileLoaded.value = true
  refreshTimer = setInterval(() => {
    fetchGlobalStats()
    fetchFriends()
  }, 60000)
})

const filteredInventory = computed(() => {
  if (!typeFilter.value) return itemStore.myItems
  return itemStore.myItems.filter((item: any) => item.item?.item_type === typeFilter.value)
})

const equipItem = async (itemId: string) => {
  try {
    await itemStore.equipItem(itemId)
    toastStore.success('Objet équipé')
  } catch (error: any) {
    toastStore.error(error.response?.data?.message || "Impossible d'équiper cet objet")
  }
}

const unequipItem = async (itemId: string) => {
  try {
    await itemStore.unequipItem(itemId)
    toastStore.success('Objet retiré')
  } catch (error: any) {
    toastStore.error(error.response?.data?.message || 'Impossible de retirer cet objet')
  }
}
</script>

<template>
  <div class="profile-page" :class="{ 'has-global-bg': !!equippedBackground }">
    <div class="profile-container">
      <!-- HEADER -->
      <header
        class="profile-header"
        :class="{ 'has-banner': !!equippedBanner }"
        :style="equippedBanner ? { backgroundImage: `url(${equippedBanner})` } : {}"
      >
        <div class="header-overlay" v-if="equippedBanner"></div>
        <div class="header-top">
          <div class="avatar-wrapper">
            <div class="profile-avatar" :class="{ 'has-frame': equippedFrame }" v-if="profileLoaded">
              <img :src="avatarSrc(userStore.user?.profile_pic)" class="avatar-img" @error="onAvatarError" />
              <img v-if="equippedFrame" :src="equippedFrame" class="avatar-frame-overlay" />
              <button type="button" class="edit-overlay" title="Changer d'avatar" @click="triggerFileInput">
                <i class="fas fa-camera"></i>
              </button>
            </div>
            <div class="profile-avatar skeleton" v-else></div>
            <input ref="fileInput" type="file" class="hidden-input" accept="image/*" @change="handleFileUpload" />
          </div>

          <div class="profile-identity">
            <div class="name-row">
              <h1>{{ userStore.user?.username || 'Utilisateur' }}</h1>
              <span class="level-pill">Niveau {{ userStore.user?.level || 1 }}</span>
            </div>
            <div class="status-text">
              <span class="status-dot" :class="{ 'in-game': currentGame }"></span>
              <span v-if="currentGame" class="in-game">En jeu · {{ currentGame.name }}</span>
              <span v-else class="online">En ligne</span>
            </div>
          </div>

          <button type="button" class="btn-primary-action" @click="openEditModal">
            <i class="fas fa-pen"></i>
            <span>Modifier le profil</span>
          </button>
        </div>

        <div class="header-footer">
          <div class="header-xp">
            <div class="header-xp-labels">
              <span>Niveau {{ userStore.user?.level || 1 }}</span>
              <span>{{ userStore.user?.xp || 0 }} / 100 XP</span>
            </div>
            <div class="xp-bar">
              <div class="xp-fill" :style="{ width: xpPercent + '%' }"></div>
            </div>
          </div>

          <div class="tab-group">
            <button
              type="button"
              class="btn-tab"
              :class="{ active: activeTab === 'profile' }"
              @click="activeTab = 'profile'"
            >
              Vue d'ensemble
            </button>
            <button
              type="button"
              class="btn-tab"
              :class="{ active: activeTab === 'inventory' }"
              @click="activeTab = 'inventory'"
            >
              Inventaire ({{ itemStore.myItems.length }})
            </button>
          </div>
        </div>
      </header>

      <!-- PROFILE TAB -->
      <template v-if="activeTab === 'profile'">
        <!-- KPI SUMMARY STRIP -->
        <section class="kpi-strip">
          <div class="kpi-card">
            <span class="kpi-label">Temps de jeu total</span>
            <span class="kpi-value">
              {{
                globalStats
                  ? globalStats.totalMinutes != null
                    ? formatPlaytime(globalStats.totalMinutes)
                    : globalStats.totalHours + ' h'
                  : '0 min'
              }}
            </span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Jeux récents</span>
            <span class="kpi-value">{{ recentGames.length }}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Amis</span>
            <span class="kpi-value">{{ friends.length }}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Badges</span>
            <span class="kpi-value">{{ badges.length }}</span>
          </div>
        </section>

        <div class="profile-grid">
          <div class="main-col">
            <!-- Recent Games -->
            <section class="panel">
              <div class="panel-header">
                <h3>Jeux récents</h3>
              </div>
              <div v-if="recentGames.length > 0" class="favorites-grid">
                <div
                  v-for="(game, index) in recentGames.slice(0, 4)"
                  :key="game._id || index"
                  class="fav-game-card"
                  @click="openGame(game)"
                >
                  <img :src="game.game_id?.image_url || defaultGameImg" />
                  <div class="game-overlay">
                    <span>{{ game.game_name || game.game_id?.name }}</span>
                  </div>
                </div>
              </div>
              <div v-else class="empty-state">Aucun jeu récent pour le moment.</div>
            </section>

            <!-- Gaming Stats -->
            <section class="panel" v-if="globalStats">
              <div class="panel-header">
                <h3>Statistiques de jeu</h3>
              </div>
              <div class="stats-content">
                <div class="top-games" v-if="topGames.length">
                  <div class="stats-subtitle">Jeux les plus joués</div>
                  <ol class="top-games-list">
                    <li v-for="(g, index) in topGames" :key="g.id" class="top-game-row">
                      <span class="tg-rank">{{ index + 1 }}</span>
                      <div class="tg-body">
                        <div class="tg-line">
                          <span class="tg-name" :title="g.name">{{ g.name }}</span>
                          <span v-if="platformLabel(g.platform)" class="tg-platform">{{ platformLabel(g.platform) }}</span>
                          <span class="tg-time">{{ formatPlaytime(g.minutes) }}</span>
                        </div>
                        <div class="tg-share">
                          <div class="tg-share-fill" :style="{ width: g.share + '%' }"></div>
                        </div>
                      </div>
                    </li>
                  </ol>
                </div>
                <div v-else class="stats-empty">Aucun temps de jeu enregistré pour le moment.</div>
                <StatsChart v-if="globalStats.activityData?.length" :activityData="globalStats.activityData" />
              </div>
            </section>

            <!-- Recent Activity Feed -->
            <section class="panel">
              <div class="panel-header">
                <h3>Activité récente</h3>
              </div>
              <div v-if="recentGames.length > 0" class="feed-list">
                <div class="feed-item" v-for="game in recentGames" :key="game._id">
                  <div class="feed-avatar">
                    <img :src="avatarSrc(userStore.user?.profile_pic)" @error="onAvatarError" />
                  </div>
                  <div class="feed-text">
                    <span class="user-link">{{ userStore.user?.username }}</span>
                    a acquis
                    <span class="game-link" @click="openGame(game)">{{ game.game_name || game.game_id?.name }}</span>
                  </div>
                  <div class="feed-thumb" @click="openGame(game)">
                    <img :src="game.game_id?.image_url || defaultGameImg" />
                  </div>
                </div>
              </div>
              <div v-else class="empty-state">Aucune activité récente.</div>
            </section>
          </div>

          <!-- SIDEBAR -->
          <aside class="sidebar-col">
            <!-- Badges -->
            <section class="panel">
              <div class="panel-header">
                <h3>Badges</h3>
                <span class="panel-meta">{{ badges.length }}</span>
              </div>
              <div v-if="badges.length > 0" class="badges-row">
                <div v-for="badge in badges" :key="badge.id" class="badge-icon" :title="badge.name">
                  <img :src="badge.image_url" :alt="badge.name" />
                </div>
              </div>
              <div v-else class="empty-state">Aucun badge équipé.</div>
            </section>

            <!-- Friends -->
            <section class="panel">
              <div class="panel-header">
                <h3>Amis</h3>
                <span class="panel-meta">{{ friends.length }}</span>
              </div>
              <div v-if="friends.length > 0" class="friends-list">
                <button
                  v-for="friend in friends"
                  :key="friend.id"
                  type="button"
                  class="friend-item"
                  @click="router.push(`/chat/${friend.id}`)"
                >
                  <img :src="avatarSrc(friend.profile_pic)" class="friend-pic" @error="onAvatarError" />
                  <div class="friend-info">
                    <span class="f-name"><UsernameLabel :username="friend.username" /></span>
                    <span class="f-status" :class="'st-' + (friend.status || 'offline')">
                      {{ friendStatusText(friend) }}
                    </span>
                  </div>
                  <span class="f-level">Niv. {{ friend.level || 1 }}</span>
                </button>
              </div>
              <div v-else class="empty-state">Aucun ami pour le moment.</div>
            </section>

            <!-- Groups -->
            <section class="panel">
              <div class="panel-header">
                <h3>Groupes</h3>
                <span class="panel-meta">{{ groups.length }}</span>
              </div>
              <div v-if="groups.length > 0" class="groups-list">
                <div v-for="g in groups" :key="g.id" class="group-item">
                  <span class="g-name">{{ g.name }}</span>
                  <span class="g-members">
                    {{ g.members?.length || 1 }} membre{{ (g.members?.length || 1) > 1 ? 's' : '' }}
                  </span>
                </div>
              </div>
              <div v-else class="empty-state">Aucun groupe rejoint.</div>
            </section>

            <!-- Quick Links -->
            <section class="panel">
              <div class="panel-header">
                <h3>Accès rapides</h3>
              </div>
              <div class="quick-links-grid">
                <button type="button" class="quick-link-btn" @click="openEditModal">
                  <i class="fas fa-pen"></i>
                  <span>Modifier</span>
                </button>
                <button type="button" class="quick-link-btn" @click="activeTab = 'inventory'">
                  <i class="fas fa-box-open"></i>
                  <span>Inventaire</span>
                </button>
                <button type="button" class="quick-link-btn" @click="router.push('/wallet')">
                  <i class="fas fa-wallet"></i>
                  <span>Portefeuille</span>
                </button>
                <button type="button" class="quick-link-btn" @click="router.push('/settings')">
                  <i class="fas fa-cog"></i>
                  <span>Paramètres</span>
                </button>
              </div>
            </section>
          </aside>
        </div>
      </template>

      <!-- INVENTORY TAB -->
      <section v-else class="panel">
        <div class="panel-header">
          <h3>Inventaire</h3>
          <button type="button" class="btn-close" title="Retour au profil" @click="activeTab = 'profile'">
            <i class="fas fa-times"></i>
          </button>
        </div>
        <div class="inventory-content">
          <div class="inventory-controls">
            <select v-model="typeFilter" class="filter-select">
              <option value="">Tous les objets</option>
              <option value="profile_picture">Avatars</option>
              <option value="badge">Badges</option>
              <option value="banner">Bannières</option>
              <option value="background">Arrière-plans</option>
              <option value="avatar_frame">Cadres d'avatar</option>
            </select>
          </div>
          <div v-if="filteredInventory.length > 0" class="inv-grid">
            <div
              v-for="item in filteredInventory"
              :key="item.item?.id"
              class="inv-card"
              :class="{ equipped: item.is_equipped }"
            >
              <div class="inv-img-wrapper" :class="item.item?.rarity">
                <img :src="item.item?.image_url" :alt="item.item?.name" />
              </div>
              <span class="inv-name">{{ item.item?.name }}</span>
              <button v-if="!item.is_equipped" type="button" @click="equipItem(item.item?.id)">Équiper</button>
              <button v-else type="button" class="unequip" @click="unequipItem(item.item?.id)">Retirer</button>
            </div>
          </div>
          <div v-else class="empty-state">Aucun objet dans cette catégorie.</div>
        </div>
      </section>
    </div>

    <!-- EDIT PROFILE MODAL -->
    <div v-if="showEditModal" class="modal-backdrop" @click.self="closeEditModal">
      <div class="modal-card">
        <div class="modal-header">
          <h3>Modifier le profil</h3>
          <button type="button" class="btn-close" @click="closeEditModal">
            <i class="fas fa-times"></i>
          </button>
        </div>
        <form class="modal-body" @submit.prevent="saveProfile">
          <label class="field">
            <span>Nom d'utilisateur</span>
            <input v-model="editUsername" type="text" maxlength="32" required />
          </label>
          <label class="field">
            <span>Bio</span>
            <textarea v-model="editBio" rows="3" maxlength="240" placeholder="Parle un peu de toi..." />
          </label>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" :disabled="savingProfile" @click="closeEditModal">
              Annuler
            </button>
            <button type="submit" class="btn-primary-action" :disabled="savingProfile">
              {{ savingProfile ? 'Enregistrement...' : 'Enregistrer' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.profile-page {
  min-height: 100%;
  padding: 24px;
  color: var(--text-primary);
  overflow-y: auto;
}

.profile-page.has-global-bg {
  background: transparent !important;
}

.profile-container {
  max-width: 1320px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* HEADER */
.profile-header {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  padding: 26px 28px;
  position: relative;
  overflow: hidden;
  background-size: cover;
  background-position: center;
}

.header-overlay {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgba(10, 12, 18, 0.78) 0%, rgba(10, 12, 18, 0.55) 100%);
  z-index: 1;
}

.profile-header.has-banner {
  color: #fff;
}

.header-top {
  display: flex;
  align-items: center;
  gap: 24px;
  position: relative;
  z-index: 2;
  flex-wrap: wrap;
}

.header-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--glass-border);
  position: relative;
  z-index: 2;
  flex-wrap: wrap;
}

.profile-header.has-banner .header-footer {
  border-top-color: rgba(255, 255, 255, 0.2);
}

.header-xp {
  flex: 1;
  min-width: 220px;
  max-width: 420px;
}

.header-xp-labels {
  display: flex;
  justify-content: space-between;
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 6px;
}

.profile-header.has-banner .header-xp-labels {
  color: rgba(255, 255, 255, 0.88);
}

/* KPI STRIP */
.kpi-strip {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
}

.kpi-card {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kpi-label {
  font-size: 0.8rem;
  color: var(--text-secondary);
  font-weight: 600;
}

.kpi-value {
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--accent-primary);
}

.avatar-wrapper {
  width: 112px;
  height: 112px;
  flex-shrink: 0;
}

.profile-avatar {
  width: 112px;
  height: 112px;
  border-radius: 14px;
  position: relative;
  border: 2px solid var(--accent-primary);
  background: var(--bg-secondary);
}

.profile-avatar.has-frame {
  border: none;
  background: transparent;
}

.profile-avatar.skeleton {
  border: none;
  background: rgba(148, 163, 184, 0.16);
  animation: pulse 1.5s infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 0.5; }
  50% { opacity: 0.9; }
}

.profile-avatar .avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 12px;
}

.profile-avatar.has-frame .avatar-img {
  border-radius: 50%;
  width: 86%;
  height: 86%;
  margin: 7%;
}

.avatar-frame-overlay {
  position: absolute;
  top: -10%;
  left: -10%;
  width: 120%;
  height: 120%;
  z-index: 2;
  pointer-events: none;
  object-fit: contain;
}

.edit-overlay {
  position: absolute;
  inset: 0;
  border: none;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.2s ease;
  cursor: pointer;
  font-size: 1.4rem;
  z-index: 5;
  border-radius: 12px;
}

.profile-avatar:hover .edit-overlay {
  opacity: 1;
}

.hidden-input {
  display: none;
}

.profile-identity {
  flex: 1;
  min-width: 220px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.name-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.name-row h1 {
  margin: 0;
  font-size: 1.65rem;
  font-weight: 700;
}

.level-pill {
  font-size: 0.78rem;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  border: 1px solid var(--glass-border);
}

.status-text {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.88rem;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #22c55e;
}

.online {
  color: #22c55e;
  font-weight: 600;
}

.status-dot.in-game {
  background: #38bdf8;
}

.status-text .in-game:not(.status-dot) {
  color: #38bdf8;
  font-weight: 600;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.tab-group {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: rgba(148, 163, 184, 0.12);
  border: 1px solid var(--glass-border);
}

.btn-tab {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  padding: 7px 14px;
  border-radius: 7px;
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
}

.profile-header.has-banner .btn-tab {
  color: rgba(255, 255, 255, 0.78);
}

.btn-tab.active {
  background: var(--accent-primary);
  color: var(--text-on-accent, #fff);
}

.btn-primary-action {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 9px;
  border: none;
  background: var(--accent-primary);
  color: var(--text-on-accent, #fff);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.btn-primary-action:hover:not(:disabled) {
  opacity: 0.9;
}

.btn-primary-action:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* GRID */
.profile-grid {
  display: grid;
  grid-template-columns: 1fr 340px;
  gap: 20px;
}

.main-col,
.sidebar-col {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.panel {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  overflow: hidden;
}

.panel-header {
  padding: 14px 18px;
  border-bottom: 1px solid var(--glass-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.panel-header h3 {
  margin: 0;
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--text-primary);
}

.panel-meta {
  font-size: 0.82rem;
  color: var(--text-secondary);
  font-weight: 600;
}

.empty-state {
  padding: 18px;
  font-size: 0.9rem;
  color: var(--text-secondary);
}

/* XP */
.xp-container {
  padding: 18px;
}

.xp-bar {
  height: 10px;
  background: rgba(148, 163, 184, 0.2);
  border-radius: 999px;
  overflow: hidden;
  margin-bottom: 8px;
}

.xp-fill {
  height: 100%;
  background: var(--accent-primary);
  border-radius: 999px;
  transition: width 0.3s ease;
}

.xp-stats {
  display: flex;
  justify-content: space-between;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

/* STATS */
.stats-content {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.stats-subtitle {
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-secondary);
  margin-bottom: 10px;
}

.stats-empty {
  font-size: 0.9rem;
  color: var(--text-secondary);
}

.top-games-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.top-game-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(148, 163, 184, 0.06);
  border: 1px solid var(--glass-border);
}

.tg-rank {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 7px;
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--text-secondary);
  background: rgba(148, 163, 184, 0.12);
}

.top-game-row:first-child .tg-rank {
  color: var(--text-on-accent, #fff);
  background: var(--accent-primary);
}

.tg-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.tg-line {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.tg-name {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  font-size: 0.9rem;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tg-platform {
  flex-shrink: 0;
  font-size: 0.7rem;
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(148, 163, 184, 0.14);
  color: var(--text-secondary);
  font-weight: 600;
}

.tg-time {
  flex-shrink: 0;
  color: var(--text-primary);
  font-size: 0.85rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.tg-share {
  height: 4px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.14);
  overflow: hidden;
}

.tg-share-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent-primary);
  transition: width 0.4s ease;
}

/* RECENT GAMES */
.favorites-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  padding: 18px;
}

.fav-game-card {
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  position: relative;
  border: 1px solid var(--glass-border);
  cursor: pointer;
  transition: transform 0.2s ease, border-color 0.2s ease;
}

.fav-game-card:hover {
  border-color: var(--accent-primary);
  transform: translateY(-2px);
}

.fav-game-card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.game-overlay {
  position: absolute;
  inset: auto 0 0 0;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.85));
  color: #fff;
  padding: 8px 10px;
  font-size: 0.8rem;
  font-weight: 600;
}

/* FEED */
.feed-list {
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.feed-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--glass-border);
}

.feed-item:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.feed-avatar img {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
}

.feed-text {
  flex: 1;
  min-width: 0;
  font-size: 0.9rem;
}

.user-link {
  font-weight: 700;
}

.game-link {
  color: var(--accent-primary);
  font-weight: 600;
  cursor: pointer;
}

.feed-thumb {
  width: 96px;
  height: 54px;
  border-radius: 6px;
  overflow: hidden;
  cursor: pointer;
  flex-shrink: 0;
  border: 1px solid var(--glass-border);
}

.feed-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* SIDEBAR */
.badges-row {
  display: flex;
  gap: 10px;
  padding: 18px;
  flex-wrap: wrap;
}

.badge-icon {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  padding: 4px;
  background: rgba(148, 163, 184, 0.12);
  border: 1px solid var(--glass-border);
  display: flex;
  align-items: center;
  justify-content: center;
}

.badge-icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.friends-list,
.groups-list {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.friends-list {
  max-height: 280px;
  overflow-y: auto;
}

.friend-item {
  width: 100%;
  background: transparent;
  border: none;
  color: inherit;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s ease;
}

.friend-item:hover {
  background: rgba(148, 163, 184, 0.12);
}

.friend-pic {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  object-fit: cover;
}

.friend-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.f-name {
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--text-primary);
}

.f-status {
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.f-status.st-in-game {
  color: #38bdf8;
}

.f-status.st-online {
  color: #22c55e;
}

.f-level {
  font-size: 0.75rem;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(148, 163, 184, 0.16);
  color: var(--text-secondary);
  font-weight: 600;
}

.group-item {
  display: flex;
  justify-content: space-between;
  padding: 8px 6px;
  border-bottom: 1px solid var(--glass-border);
}

.group-item:last-child {
  border-bottom: none;
}

.g-name {
  font-weight: 600;
  font-size: 0.9rem;
}

.g-members {
  color: var(--text-secondary);
  font-size: 0.82rem;
}

.quick-links-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  padding: 14px;
}

.quick-link-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--glass-border);
  background: rgba(148, 163, 184, 0.08);
  color: var(--text-primary);
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.quick-link-btn:hover {
  background: rgba(148, 163, 184, 0.16);
  border-color: var(--accent-primary);
}

/* INVENTORY */
.inventory-content {
  padding: 18px;
}

.filter-select {
  background: var(--bg-secondary);
  color: var(--text-primary);
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--glass-border);
  min-width: 200px;
}

.inv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 14px;
  margin-top: 16px;
}

.inv-card {
  background: rgba(148, 163, 184, 0.08);
  padding: 12px;
  border-radius: 10px;
  text-align: center;
  border: 1px solid var(--glass-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.inv-card.equipped {
  border-color: var(--accent-primary);
}

.inv-img-wrapper {
  height: 96px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(148, 163, 184, 0.1);
  border-radius: 8px;
  border: 1px solid transparent;
}

.inv-img-wrapper.legendary {
  border-color: #eab308;
}

.inv-img-wrapper.epic {
  border-color: #a855f7;
}

.inv-card img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.inv-name {
  font-size: 0.88rem;
  font-weight: 600;
}

.inv-card button {
  width: 100%;
  padding: 7px;
  border-radius: 7px;
  border: none;
  background: var(--accent-primary);
  color: var(--text-on-accent, #fff);
  font-weight: 600;
  cursor: pointer;
}

.inv-card button.unequip {
  background: rgba(148, 163, 184, 0.25);
  color: var(--text-primary);
}

.btn-close {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 1rem;
  padding: 4px 8px;
}

.btn-close:hover {
  color: var(--text-primary);
}

/* MODAL */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 16px;
}

.modal-card {
  width: 100%;
  max-width: 440px;
  background: var(--bg-secondary);
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  overflow: hidden;
}

.modal-header {
  padding: 16px 20px;
  border-bottom: 1px solid var(--glass-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-header h3 {
  margin: 0;
  font-size: 1.05rem;
}

.modal-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.88rem;
  font-weight: 600;
}

.field input,
.field textarea {
  background: var(--bg-primary);
  color: var(--text-primary);
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  padding: 9px 12px;
  font-family: inherit;
  font-size: 0.92rem;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 6px;
}

.btn-secondary {
  padding: 8px 16px;
  border-radius: 9px;
  border: 1px solid var(--glass-border);
  background: transparent;
  color: var(--text-primary);
  font-weight: 600;
  cursor: pointer;
}

@media (max-width: 960px) {
  .profile-grid {
    grid-template-columns: 1fr;
  }

  .favorites-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 768px) {
  .kpi-strip {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
