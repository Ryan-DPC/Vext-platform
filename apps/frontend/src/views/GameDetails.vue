<script setup lang="ts">
import { requestGameToken } from '../utils/authSession'
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import axios from 'axios'
// import defaultGameImg from '@/assets/images/default-game.svg'
import { getApiUrl } from '../utils/url';
const defaultGameImg = `${getApiUrl()}/public/default-game.svg`;
import { GAMES_WITH_MATCH_STATS, statsService } from '../services/stats.service';
import { useUserStore } from '@/stores/userStore';
import { useAlertStore } from '@/stores/alertStore';
import { useDownloadStore } from '@/stores/downloadStore';

const userStore = useUserStore();
const alertStore = useAlertStore();
const downloadStore = useDownloadStore();
import tauriAPI from '../tauri-adapter';
import { ensureCanLaunch, isGameRunning } from '../services/gameSession'
import { checkVextUpdate } from '../utils/vextGameUpdates';
import InstallPathSelector from '../components/InstallPathSelector.vue';
import MatchStats from '../components/MatchStats.vue';
const pathSelector = ref<InstanceType<typeof InstallPathSelector> | null>(null)
const route = useRoute()
const gameId = computed(() => route.params.id as string)
const game = ref<any>(null)
const isLoading = ref(true)
const error = ref<string | null>(null)
const userOwnsGame = ref(false)
const isPurchasing = ref(false)
let installListenersReady = false
let activeLaunchReset: (() => void) | null = null

// Installation state
const isInstalled = ref(false)
const hasUpdate = ref(false)
const isRunning = ref(false)
const patchNotes = ref<string>('')
const showMoreMenu = ref(false)
const installingGameId = ref<string | null>(null)
const isInstalling = ref(false)
const installProgress = ref({
  progress: 0,
  speed: '',
  downloaded: '',
  total: '',
  eta: '',
  type: 'download'
})

// Wishlist & Reviews State
const isInWishlist = ref(false)
const reviews = ref<any[]>([])
const reviewForm = ref({ rating: 5, content: '' })
const isSubmittingReview = ref(false)
const reviewError = ref('')

const loadGameDetails = async (id: string) => {
    if (!id) return
    isLoading.value = true
    error.value = null
    game.value = null
    userOwnsGame.value = false
    isInstalled.value = false
    hasUpdate.value = false
    isInWishlist.value = false
    reviews.value = []
    patchNotes.value = ''

    try {
        const response = await axios.get(`/games/details/${id}`)
        if (response.data && response.data.game) {
            const rawGame = response.data.game
            // Normalize data (backend uses snake_case, frontend uses camelCase)
            game.value = {
                ...rawGame,
                gameName: rawGame.gameName || rawGame.game_name,
                imageUrl: rawGame.imageUrl || rawGame.image_url,
                slug: rawGame.slug || rawGame.folder_name,
                isMultiplayer: rawGame.isMultiplayer || rawGame.is_multiplayer,
                maxPlayers: rawGame.maxPlayers || rawGame.max_players,
                // Ensure other fields are present
                description: rawGame.description,
                developer: rawGame.developer,
                price: rawGame.price,
                version: rawGame.latestVersion || rawGame.manifestVersion,
                genre: rawGame.genre,
                enabled: rawGame.status === 'disponible' || rawGame.status === 'available' || rawGame.enabled
            }
            patchNotes.value = rawGame.changelog || rawGame.notes || ''
        }

        if (game.value) {
            // Check if user owns this game
            try {
                const libraryResponse = await axios.get('/library/my-games')
                const myGames = libraryResponse.data
                // Check by ID or folder name
                userOwnsGame.value = myGames.some((g: any) => 
                    g._id === game.value._id || 
                    g.folder_name === game.value.folder_name
                )
            } catch (e) {
                console.error('Error checking ownership:', e)
            }

            // Check installation status
            if ((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__) {
                await checkInstallationStatus()
                setupInstallListeners()
            }
            
            // Load Wishlist & Reviews
            await checkWishlistStatus()
            await fetchReviews()
        }
    } catch (err: any) {
        error.value = err.message || 'Erreur lors du chargement du jeu'
        console.error('Error fetching game details:', err)
    } finally {
        isLoading.value = false
    }
}

onMounted(() => {
    if (gameId.value) {
        void loadGameDetails(gameId.value)
    }
})

watch(gameId, (newId, oldId) => {
    if (newId && newId !== oldId) {
        void loadGameDetails(newId)
    }
})

onUnmounted(() => {
    activeLaunchReset?.()
})

const checkInstallationStatus = async () => {
    const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
    if (!installPath || !game.value) return

    // Check if folder exists
    const isFolderExists = await tauriAPI.checkGameInstalled(installPath, game.value.slug)
    
    if (isFolderExists) {
        isInstalled.value = true
        // Version installée vs version publiée sur Vext
        hasUpdate.value = !!(await checkVextUpdate(game.value.slug))
    }
}

const setupInstallListeners = () => {
    if (installListenersReady) return
    installListenersReady = true

    tauriAPI.onInstallProgress((data: any) => {
        const targetId = data.gameId ?? data.game_id
        if (targetId === game.value?.slug) {
            installingGameId.value = targetId
            isInstalling.value = true
            installProgress.value = {
                progress: data.progress,
                speed: data.speed || '',
                downloaded: data.downloaded || '',
                total: data.total || '',
                eta: data.eta || '',
                type: data.type || 'download'
            }
        }
    })

    tauriAPI.onInstallComplete((data: any) => {
        const targetId = data.gameId ?? data.game_id
        if (targetId === game.value?.slug) {
            isInstalling.value = false
            installingGameId.value = null
            isInstalled.value = true
            hasUpdate.value = false
            
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                new Notification('VEXT', {
                    body: `✅ ${data.gameName ?? data.game_name ?? game.value?.gameName} installé avec succès!`,
                    silent: false
                })
            }
        }
    })

    tauriAPI.onInstallError((data: any) => {
        const targetId = data.gameId ?? data.game_id
        if (targetId === game.value?.slug) {
            isInstalling.value = false
            installingGameId.value = null
            alertStore.showAlert({
                title: 'Erreur d\'installation',
                message: data.error,
                type: 'error'
            })
        }
    })
}

const installGame = async () => {
    if (!(window as any).__TAURI__ && !(window as any).__TAURI_INTERNALS__) {
        alertStore.showAlert({
            title: 'Application requise',
            message: 'L\'installation nécessite l\'application desktop',
            type: 'warning'
        })
        return
    }

    try {
        // 1. Get Install Path
        let installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
        if (!installPath) {
            const selectedPath = await pathSelector.value?.show()
            installPath = selectedPath || null
            if (!installPath) return
            localStorage.setItem('vextInstallPath', installPath)
        }

        isInstalling.value = true

        // 2. Fetch Manifest
        console.log('Fetching manifest for game:', game.value.slug)
        const manifestResponse = await axios.get(`/games/${game.value.slug}/manifest`)
        const manifest = manifestResponse.data
        if (manifest.notes || manifest.changelog) {
            patchNotes.value = manifest.notes || manifest.changelog
        }

        // Support both downloadUrl and zipUrl
        const downloadUrl = manifest.downloadUrl || manifest.zipUrl
        const version = manifest.version

        if (!downloadUrl) {
            throw new Error('Download URL not found in manifest')
        }

        // 4. Start Installation via unified DownloadStore queue
        const enqueued = downloadStore.enqueue({
            id: game.value.slug,
            name: game.value.gameName,
            platform: 'vext',
            folderName: game.value.slug,
            installPath,
            downloadUrl,
            version
        })
        if (!enqueued) {
            isInstalling.value = false
        }

    } catch (err: any) {
        console.error('Installation failed:', err)
        isInstalling.value = false
        alertStore.showAlert({
            title: 'Erreur',
            message: err.message || 'Erreur lors de l\'initialisation de l\'installation',
            type: 'error'
        })
    }
}

const isPlaying = computed(() => isRunning.value || isGameRunning({ platform: 'vext', folder_name: game.value?.slug }))

const launchGame = async () => {
    if ((!(window as any).__TAURI__ && !(window as any).__TAURI_INTERNALS__) || isRunning.value) return
    
    const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
    if (!installPath) return
    if (!await ensureCanLaunch({ platform: 'vext', folder_name: game.value.slug })) return

    isRunning.value = true
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null
    const resetRunning = () => {
        isRunning.value = false
        if (fallbackTimer) {
            clearTimeout(fallbackTimer)
            fallbackTimer = null
        }
        window.removeEventListener('focus', resetRunning)
        if (activeLaunchReset === resetRunning) {
            activeLaunchReset = null
        }
    }

    activeLaunchReset = resetRunning
    window.addEventListener('focus', resetRunning, { once: true })
    fallbackTimer = setTimeout(resetRunning, 30000)

    try {
        await statsService.startSession(game.value.slug);
        await tauriAPI.launchGame(installPath, game.value.slug, {
            user: userStore.user,
            token: await requestGameToken()
        })
    } catch (err: any) {
        resetRunning()
        alertStore.showAlert({
            title: 'Erreur de lancement',
            message: err.message,
            type: 'error'
        })
    }
}

const verifyFiles = async () => {
    showMoreMenu.value = false
    await checkInstallationStatus()
    alertStore.showAlert({
        title: 'Vérification des fichiers',
        message: hasUpdate.value
            ? 'Une mise à jour est disponible pour ce jeu.'
            : isInstalled.value
                ? 'Les fichiers du jeu sont présents et prêts.'
                : 'Le jeu ne semble pas installé.',
        type: isInstalled.value ? 'success' : 'warning'
    })
}

const openInstallFolder = async () => {
    showMoreMenu.value = false
    const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
    if (!installPath || !game.value) return
    const fullPath = `${installPath.replace(/[\\/]+$/, '')}\\${game.value.slug}`

    if (typeof (tauriAPI as any).openFolder === 'function') {
        try {
            await (tauriAPI as any).openFolder(fullPath)
            return
        } catch (e) {
            console.error('Failed to open folder via Tauri:', e)
        }
    }

    try {
        await navigator.clipboard?.writeText(fullPath)
    } catch {
        // Ignore clipboard errors
    }

    alertStore.showAlert({
        title: 'Dossier d\'installation',
        message: `Chemin : ${fullPath}`,
        type: 'info'
    })
}

const purchaseGame = async () => {
    if (!game.value) return
    
    isPurchasing.value = true
    try {
        const response = await axios.post('/library/purchase-game', {
            gameId: game.value.slug,
            price: game.value.price
        })
        
        if (response.data.success) {
            alertStore.showAlert({
                title: 'Achat réussi !',
                message: `Jeu acheté avec succès ! Solde restant : ${response.data.remainingBalance} CHF`,
                type: 'success'
            })
            userOwnsGame.value = true
            // Refresh user tokens immediately
            await userStore.fetchProfile()
        }
    } catch (err: any) {
        alertStore.showAlert({
            title: 'Erreur d\'achat',
            message: err.response?.data?.message || 'Erreur lors de l\'achat',
            type: 'error'
        })
    } finally {
        isPurchasing.value = false
    }
}

const uninstallGame = async () => {
    if ((!(window as any).__TAURI__ && !(window as any).__TAURI_INTERNALS__) || !game.value) return
    const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
    if (!installPath) return

    if (await alertStore.showConfirm({
        title: 'Désinstallation',
        message: 'Voulez-vous vraiment désinstaller ce jeu ?',
        type: 'warning',
        confirmText: 'Désinstaller',
        cancelText: 'Annuler'
    })) {
        try {
            await tauriAPI.uninstallGame(installPath, game.value.slug)
            isInstalled.value = false
            alertStore.showAlert({
                title: 'Succès',
                message: 'Jeu désinstallé',
                type: 'success'
            })
        } catch (e: any) {
            alertStore.showAlert({
                title: 'Erreur',
                message: 'Erreur: ' + e,
                type: 'error'
            })
        }
    }
}

// Wishlist Logic
const checkWishlistStatus = async () => {
    try {
        const response = await axios.get('/users/wishlist')
        const wishlist = Array.isArray(response.data) ? response.data : (response.data.wishlist || [])
        // Check if current game ID or folder name is in wishlist
        // Wishlist usually returns array of Game Objects if populated, or IDs.
        // My backend populate('wishlist'), so it returns objects.
        isInWishlist.value = wishlist.some((g: any) => g.folder_name === game.value.folder_name || g.id === game.value.id || g._id === game.value._id)
    } catch (e) {
        console.error('Error checking wishlist:', e)
    }
}

const toggleWishlist = async () => {
    try {
        const id = game.value.folder_name || game.value.id || game.value._id
        if (isInWishlist.value) {
            await axios.delete(`/users/wishlist/${id}`)
            isInWishlist.value = false
             alertStore.showAlert({ title: 'Wishlist', message: 'Retiré de la liste de souhaits', type: 'info' })
        } else {
            await axios.post('/users/wishlist', { gameId: id })
            isInWishlist.value = true
            alertStore.showAlert({ title: 'Wishlist', message: 'Ajouté à la liste de souhaits !', type: 'success' })
        }
    } catch (e: any) {
         alertStore.showAlert({ title: 'Erreur', message: e.response?.data?.message || 'Erreur wishlist', type: 'error' })
    }
}

// Reviews Logic
const fetchReviews = async () => {
    try {
        // We need the ID. game.value._id or game.value.folder_name?
        // Route is :gameId/reviews. Backend usually expects ObjectId but let's check.
        // We updated games routes to be strict? No, usually ID or slug if handled.
        // Controller uses :gameId directly.
        // Let's safe bet use _id if available, else slug.
        const id = game.value.folder_name || game.value.id || game.value._id
        const response = await axios.get(`/games/${id}/reviews`)
        reviews.value = response.data
    } catch (e) {
        console.error('Error fetching reviews:', e)
    }
}

const submitReview = async () => {
    if (!reviewForm.value.content) return
    isSubmittingReview.value = true
    reviewError.value = ''
    try {
        const id = game.value.folder_name || game.value.id || game.value._id
        await axios.post(`/games/${id}/reviews`, {
            rating: reviewForm.value.rating,
            content: reviewForm.value.content
        })
        
        // Refresh
        await fetchReviews()
        reviewForm.value = { rating: 5, content: '' } // Reset
        alertStore.showAlert({ title: 'Merci !', message: 'Votre avis a été publié.', type: 'success' })
    } catch (e: any) {
        reviewError.value = e.response?.data?.message || 'Erreur lors de la publication'
    } finally {
        isSubmittingReview.value = false
    }
}
</script>

<template>
    <div class="game-details-container">
        <div v-if="isLoading" class="loading-state">
            <div class="spinner"></div>
            <p>Chargement du jeu...</p>
        </div>
        
        <div v-else-if="error" class="error-state">
            <div class="glass-card error-card">
                <p>{{ error }}</p>
                <RouterLink to="/home" class="btn-secondary">← Retour à l'accueil</RouterLink>
            </div>
        </div>

        <div v-else-if="game" class="content-wrapper">
            <!-- Hero Section -->
            <div class="hero-section">
                <div class="hero-bg">
                    <img :src="game.imageUrl || defaultGameImg" 
                         :alt="game.gameName"
                         class="hero-image"
                         @error="($event.target as HTMLImageElement).src=defaultGameImg">
                    <div class="hero-overlay"></div>
                </div>

                <RouterLink to="/home" class="btn-hero-back" title="Retour à l'accueil">
                    <i class="fas fa-arrow-left"></i>
                    <span>Retour</span>
                </RouterLink>

                <button class="btn-wishlist" :class="{ active: isInWishlist }" @click="toggleWishlist" title="Ajouter à la liste de souhaits">
                    <i :class="isInWishlist ? 'fas fa-heart' : 'far fa-heart'"></i>
                </button>
                
                <div class="hero-content">
                    <div class="game-title-card glass-panel">
                        <span v-if="game.latestVersion" class="version-badge">DEV {{ game.latestVersion }}</span>
                        <h1 class="game-title">{{ game.gameName }}</h1>
                        <div class="developer-info">
                            <span class="dev-label">Développé par</span>
                            <span class="dev-name">{{ game.developer || 'Ryan-DPC' }}</span>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Main Grid Layout -->
            <div class="main-grid">
                <!-- Left Column: Content -->
                <div class="left-column">
                    <section class="info-section">
                        <h2 class="section-title">À propos</h2>
                        <div class="description-text">
                            {{ game.description || 'Aucune description disponible pour ce jeu.' }}
                        </div>
                    </section>

                    <section class="media-section" v-if="false">
                        <!-- Placeholder for future media gallery -->
                        <h2 class="section-title">Galerie</h2>
                        <div class="media-grid">
                            <div class="media-placeholder"></div>
                            <div class="media-placeholder"></div>
                        </div>
                    </section>
                    
                    <MatchStats v-if="GAMES_WITH_MATCH_STATS.includes(game.slug)" :game-key="game.slug" />

                    <!-- Reviews Section -->
                    <section class="reviews-section">
                        <div class="reviews-header">
                            <h2 class="section-title">Avis de la communauté</h2>
                            <span class="review-count">({{ reviews.length }})</span>
                        </div>

                        <!-- Write Review -->
                        <div class="write-review glass-panel">
                            <h3>Laisser un avis</h3>
                            <div class="rating-select">
                                <span v-for="star in 5" :key="star" 
                                      @click="reviewForm.rating = star"
                                      :class="{ active: star <= reviewForm.rating }">★</span>
                            </div>
                            <textarea v-model="reviewForm.content" placeholder="Partagez votre expérience..."></textarea>
                            <div v-if="reviewError" class="error-msg">{{ reviewError }}</div>
                            <button @click="submitReview" :disabled="isSubmittingReview || !reviewForm.content" class="btn-primary btn-sm">
                                {{ isSubmittingReview ? 'Publication...' : 'Publier' }}
                            </button>
                        </div>

                        <!-- Review List -->
                        <div class="reviews-list">
                            <div v-if="reviews.length === 0" class="no-reviews">
                                Soyez le premier à donner votre avis !
                            </div>
                            <div v-for="review in reviews" :key="review.id" class="review-card glass-panel">
                                <div class="review-header">
                                    <div class="user-info">
                                        <img :src="review.user?.profile_pic || defaultGameImg" class="avatar-sm">
                                        <span class="username">{{ review.user?.username || 'Utilisateur' }}</span>
                                    </div>
                                    <div class="rating-display">
                                        <span class="stars">
                                            {{ '★'.repeat(Math.min(5, Math.max(0, Math.round(Number(review.rating) || 0)))) }}{{ '☆'.repeat(5 - Math.min(5, Math.max(0, Math.round(Number(review.rating) || 0)))) }}
                                        </span>
                                        <span class="date">{{ new Date(review.created_at).toLocaleDateString() }}</span>
                                    </div>
                                </div>
                                <div class="review-body">
                                    {{ review.content }}
                                </div>
                            </div>
                        </div>
                    </section>
                </div>

                <!-- Right Column: Sidebar -->
                <div class="right-column">
                    <div class="sidebar-sticky">
                        <!-- Action Card -->
                        <div class="action-card glass-panel">
                            <div class="action-header">
                                <div class="price-tag">
                                    {{ game.price > 0 ? `${game.price} CHF` : 'Gratuit' }}
                                </div>
                                <span v-if="hasUpdate" class="status-pill status-update">
                                    Mise à jour disponible
                                </span>
                                <span v-else-if="isInstalled" class="status-pill status-installed">
                                    Installé
                                </span>
                                <span v-else-if="userOwnsGame" class="status-pill status-owned">
                                    Dans la bibliothèque
                                </span>
                            </div>

                            <div class="action-buttons">
                                <button v-if="!userOwnsGame && game.price > 0" 
                                        @click="purchaseGame" 
                                        :disabled="isPurchasing" 
                                        class="btn-primary btn-block btn-glow">
                                    {{ isPurchasing ? 'Traitement...' : 'Acheter maintenant' }}
                                </button>
                                
                                <div v-else-if="userOwnsGame" class="install-flow">
                                    <div v-if="installingGameId === (game.slug || game.gameId)" class="install-status">
                                        <div class="progress-header">
                                            <span>{{ installProgress.type === 'download' ? 'Téléchargement' : 'Installation' }}</span>
                                            <span>{{ installProgress.progress }}%</span>
                                        </div>
                                        <div class="progress-track">
                                            <div class="progress-fill" :style="{ width: installProgress.progress + '%' }"></div>
                                        </div>
                                        <div class="progress-meta">
                                            <span>{{ installProgress.speed }}</span>
                                            <span>ETA: {{ installProgress.eta }}</span>
                                        </div>
                                    </div>

                                    <div v-else class="game-actions">
                                        <button v-if="!isInstalled" 
                                                @click="installGame" 
                                                class="btn-primary btn-block btn-glow"
                                                :disabled="isInstalling">
                                            {{ isInstalling ? 'Préparation...' : 'Installer' }}
                                        </button>
                                        
                                        <button v-else-if="hasUpdate" 
                                                @click="installGame" 
                                                class="btn-update btn-block"
                                                :disabled="isInstalling">
                                            <i class="fas fa-arrow-up"></i>
                                            <span>Mettre à jour</span>
                                        </button>

                                        <div v-if="isInstalled" class="primary-action-row">
                                            <button @click="launchGame" 
                                                    :disabled="isPlaying"
                                                    class="btn-play btn-block btn-glow">
                                                <span v-if="isPlaying" class="running-dot"></span>
                                                <span v-else class="play-icon">▶</span>
                                                <span>{{ isPlaying ? 'En cours' : 'Jouer' }}</span>
                                            </button>

                                            <div class="more-menu-wrapper">
                                                <button @click="showMoreMenu = !showMoreMenu"
                                                        class="btn-more"
                                                        title="Options du jeu"
                                                        type="button">
                                                    ⋮
                                                </button>
                                                <div v-if="showMoreMenu" class="more-dropdown glass-panel">
                                                    <button @click="verifyFiles" class="more-item" type="button">
                                                        <i class="fas fa-check-circle"></i>
                                                        <span>Vérifier les fichiers</span>
                                                    </button>
                                                    <button @click="openInstallFolder" class="more-item" type="button">
                                                        <i class="fas fa-folder-open"></i>
                                                        <span>Ouvrir le dossier d'installation</span>
                                                    </button>
                                                    <button @click="showMoreMenu = false; uninstallGame()" class="more-item danger" type="button">
                                                        <i class="fas fa-trash-alt"></i>
                                                        <span>Désinstaller</span>
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <button v-else-if="!userOwnsGame && game.price === 0" 
                                        @click="purchaseGame" 
                                        :disabled="isPurchasing" 
                                        class="btn-primary btn-block btn-glow">
                                    {{ isPurchasing ? 'Ajout...' : 'Ajouter à la bibliothèque' }}
                                </button>
                            </div>
                            
                            <div v-if="hasUpdate || patchNotes" class="patch-notes-box">
                                <div class="patch-notes-header">
                                    <i class="fas fa-clipboard-list"></i>
                                    <span>Notes de patch</span>
                                </div>
                                <p class="patch-notes-content">
                                    {{ patchNotes || 'Nouvelle mise à jour disponible.' }}
                                </p>
                            </div>

                            <div v-if="game.price > 0" class="refund-note">
                                <span>Remboursable sous 14 jours si &lt; 2h de jeu</span>
                            </div>
                        </div>

                        <!-- Game Meta Card -->
                        <div class="meta-card glass-panel">
                            <div class="meta-row">
                                <span class="meta-label">Version</span>
                                <span class="meta-value">{{ game.latestVersion || '1.0.0' }}</span>
                            </div>
                            <div class="meta-row">
                                <span class="meta-label">Genre</span>
                                <span class="meta-value">{{ game.genre || 'Strategy' }}</span>
                            </div>
                            <div class="meta-row">
                                <span class="meta-label">Joueurs</span>
                                <span class="meta-value">{{ game.isMultiplayer ? `1-${game.maxPlayers}` : 'Solo' }}</span>
                            </div>
                            <div class="meta-row">
                                <span class="meta-label">Statut</span>
                                <span class="meta-value" :class="game.enabled ? 'text-success' : 'text-danger'">
                                    {{ game.enabled ? 'Disponible' : 'Indisponible' }}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
        <InstallPathSelector ref="pathSelector" />
    </div>
</template>

<style scoped>
/* Variables & Base */
.game-details-container {
    --primary-color: #00dc82;
    --primary-glow: rgba(0, 220, 130, 0.45);
    --glass-bg: rgba(20, 22, 28, 0.72);
    --glass-border: rgba(255, 255, 255, 0.08);
    --text-main: #ffffff;
    --text-muted: #9ca3af;
    min-height: 100%;
    background: transparent;
    color: var(--text-main);
    font-family: 'Inter', sans-serif;
    padding-bottom: 64px;
}

/* Hero Section */
.hero-section {
    position: relative;
    height: clamp(200px, 34vh, 360px);
    width: 100%;
    overflow: hidden;
    border-radius: 16px;
}

.hero-bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
}

.hero-image {
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: brightness(0.75);
}

.hero-overlay {
    position: absolute;
    inset: 0;
    background: linear-gradient(
        to top,
        rgba(10, 11, 15, 0.96) 0%,
        rgba(10, 11, 15, 0.55) 45%,
        rgba(10, 11, 15, 0.15) 100%
    );
}

.btn-hero-back {
    position: absolute;
    top: 16px;
    left: 16px;
    z-index: 10;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(15, 17, 22, 0.65);
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #fff;
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: none;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    transition: background 0.2s ease, transform 0.2s ease;
}

.btn-hero-back:hover {
    background: rgba(15, 17, 22, 0.85);
    transform: translateY(-1px);
}

.hero-content {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    width: 100%;
    max-width: 1400px;
    margin: 0 auto;
    padding: clamp(16px, 3vw, 32px);
    display: flex;
    align-items: flex-end;
    pointer-events: none;
}

/* Glassmorphism Panels */
.glass-panel {
    background: var(--glass-bg);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid var(--glass-border);
    border-radius: 14px;
    padding: 20px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.28);
    pointer-events: auto;
}

/* Game Title Card */
.game-title-card {
    max-width: 100%;
    padding: 16px 20px;
    animation: slideUp 0.5s ease-out;
}

.version-badge {
    display: inline-block;
    background: #f59e0b;
    color: #111;
    font-weight: 800;
    font-size: 0.7rem;
    padding: 3px 8px;
    border-radius: 5px;
    text-transform: uppercase;
    letter-spacing: 0.8px;
}

.game-title {
    font-size: clamp(1.5rem, 3.5vw, 2.75rem);
    font-weight: 800;
    margin: 8px 0 6px;
    line-height: 1.12;
    color: #fff;
}

.developer-info {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.95rem;
}

.dev-label {
    color: var(--text-muted);
}

.dev-name {
    color: #fff;
    font-weight: 600;
}

/* Main Grid */
.main-grid {
    max-width: 1400px;
    margin: 24px auto 0;
    padding: 0 clamp(16px, 3vw, 40px);
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: 28px;
}

.left-column {
    min-width: 0;
}

.section-title {
    font-size: 1.35rem;
    font-weight: 700;
    margin: 0 0 14px;
    color: #fff;
    display: inline-block;
}

.description-text {
    font-size: 1rem;
    line-height: 1.7;
    color: #d1d5db;
    white-space: pre-line;
}

/* Right Column (Sidebar) */
.sidebar-sticky {
    position: sticky;
    top: 20px;
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.action-card {
    position: relative;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.action-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
}

.price-tag {
    font-size: 1.6rem;
    font-weight: 800;
    color: #fff;
    line-height: 1.1;
}

.status-pill {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid transparent;
}

.status-update {
    background: rgba(245, 158, 11, 0.15);
    color: #fbbf24;
    border-color: rgba(245, 158, 11, 0.35);
}

.status-installed {
    background: rgba(0, 220, 130, 0.14);
    color: #34d399;
    border-color: rgba(0, 220, 130, 0.3);
}

.status-owned {
    background: rgba(59, 130, 246, 0.15);
    color: #60a5fa;
    border-color: rgba(59, 130, 246, 0.3);
}

.action-buttons,
.install-flow {
    width: 100%;
}

.game-actions {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
}

.btn-block {
    width: 100%;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 8px;
    padding: 12px 18px;
    font-size: 0.98rem;
    font-weight: 700;
    border-radius: 10px;
    border: none;
    cursor: pointer;
    transition: transform 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease, filter 0.2s ease;
}

.btn-block:disabled {
    opacity: 0.6;
    cursor: not-allowed;
}

.btn-primary {
    background: linear-gradient(135deg, #00dc82 0%, #00a86b 100%);
    color: #06140e;
}

.btn-update {
    background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%);
    color: #111827;
}

.btn-update:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 6px 18px rgba(245, 158, 11, 0.32);
}

.btn-play {
    background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
    color: #ffffff;
}

.btn-glow:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 6px 20px rgba(59, 130, 246, 0.38);
}

.btn-primary.btn-glow:hover:not(:disabled) {
    box-shadow: 0 6px 20px var(--primary-glow);
}

.play-icon {
    font-size: 0.85rem;
}

.running-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #34d399;
    box-shadow: 0 0 8px #34d399;
    animation: pulseDot 1.2s ease-in-out infinite;
}

@keyframes pulseDot {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.75); }
}

.primary-action-row {
    display: flex;
    align-items: stretch;
    gap: 8px;
    width: 100%;
}

.primary-action-row .btn-play {
    flex: 1;
}

.more-menu-wrapper {
    position: relative;
}

.btn-more {
    height: 100%;
    min-width: 42px;
    padding: 0 12px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: #e5e7eb;
    font-size: 1.2rem;
    font-weight: 700;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 0.2s ease, border-color 0.2s ease;
}

.btn-more:hover {
    background: rgba(255, 255, 255, 0.12);
    border-color: rgba(255, 255, 255, 0.22);
}

.more-dropdown {
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    min-width: 230px;
    padding: 6px;
    border-radius: 12px;
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.more-item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: #e5e7eb;
    font-size: 0.85rem;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
}

.more-item:hover {
    background: rgba(255, 255, 255, 0.08);
}

.more-item.danger:hover {
    background: rgba(248, 113, 113, 0.12);
    color: #f87171;
}

.patch-notes-box {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 10px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.patch-notes-header {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    font-weight: 700;
    color: #fbbf24;
    text-transform: uppercase;
    letter-spacing: 0.4px;
}

.patch-notes-content {
    margin: 0;
    font-size: 0.83rem;
    line-height: 1.45;
    color: #d1d5db;
    white-space: pre-line;
    max-height: 110px;
    overflow-y: auto;
}

.btn-uninstall {
    width: 100%;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
    padding: 8px 12px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: #9ca3af;
    font-size: 0.85rem;
    font-weight: 500;
    cursor: pointer;
    transition: color 0.2s ease, border-color 0.2s ease, background 0.2s ease;
}

.btn-uninstall:hover {
    color: #f87171;
    border-color: rgba(248, 113, 113, 0.35);
    background: rgba(248, 113, 113, 0.08);
}

.refund-note {
    font-size: 0.78rem;
    color: #9ca3af;
    text-align: center;
}

/* Meta Card */
.meta-card {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
}

.meta-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    font-size: 0.9rem;
}

.meta-row:last-child {
    border-bottom: none;
    padding-bottom: 0;
}

.meta-row:first-child {
    padding-top: 0;
}

.meta-label {
    color: #9ca3af;
}

.meta-value {
    color: #fff;
    font-weight: 600;
}

.text-success { color: #00dc82; }
.text-danger { color: #f87171; }

/* Progress Bar */
.install-status {
    background: rgba(0, 0, 0, 0.25);
    padding: 14px;
    border-radius: 10px;
}

.progress-header {
    display: flex;
    justify-content: space-between;
    margin-bottom: 8px;
    font-size: 0.88rem;
    color: #d1d5db;
}

.progress-track {
    height: 6px;
    background: rgba(255, 255, 255, 0.1);
    border-radius: 3px;
    overflow: hidden;
    margin-bottom: 8px;
}

.progress-fill {
    height: 100%;
    background: #00dc82;
    transition: width 120ms linear;
}

.progress-meta {
    display: flex;
    justify-content: space-between;
    font-size: 0.78rem;
    color: #9ca3af;
}

/* Loading / Error */
.loading-state, .error-state {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    height: 60vh;
}

.spinner {
    width: 40px;
    height: 40px;
    border: 3px solid rgba(255, 255, 255, 0.1);
    border-top-color: #00dc82;
    border-radius: 50%;
    animation: spin 1s linear infinite;
    margin-bottom: 16px;
}

@keyframes spin {
    to { transform: rotate(360deg); }
}

@keyframes slideUp {
    from { opacity: 0; transform: translateY(16px); }
    to { opacity: 1; transform: translateY(0); }
}

/* Wishlist Button */
.btn-wishlist {
    position: absolute;
    top: 16px;
    right: 16px;
    background: rgba(15, 17, 22, 0.65);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: white;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    cursor: pointer;
    font-size: 1.15rem;
    transition: transform 0.2s ease, background 0.2s ease, border-color 0.2s ease;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
}

.btn-wishlist:hover {
    transform: scale(1.08);
    background: rgba(15, 17, 22, 0.85);
}

.btn-wishlist.active {
    color: #f87171;
    border-color: rgba(248, 113, 113, 0.6);
}

/* Reviews */
.reviews-section {
    margin-top: 36px;
}

.reviews-header {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-bottom: 16px;
}

.review-count {
    font-size: 1rem;
    color: #9ca3af;
}

.write-review {
    margin-bottom: 24px;
}

.write-review h3 {
    margin: 0 0 12px;
    font-size: 1rem;
}

.rating-select {
    font-size: 1.35rem;
    color: #4b5563;
    cursor: pointer;
    margin-bottom: 12px;
}

.rating-select .active {
    color: #fbbf24;
}

.write-review textarea {
    width: 100%;
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    padding: 10px 12px;
    color: white;
    min-height: 88px;
    margin-bottom: 12px;
    resize: vertical;
    font-family: inherit;
}

.error-msg {
    color: #f87171;
    font-size: 0.88rem;
    margin-bottom: 10px;
}

.btn-sm {
    padding: 8px 16px;
    font-size: 0.9rem;
    border-radius: 8px;
    border: none;
    font-weight: 600;
    cursor: pointer;
}

.reviews-list {
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.no-reviews {
    color: #9ca3af;
    font-style: italic;
}

.review-card {
    padding: 16px;
}

.review-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;
}

.user-info {
    display: flex;
    align-items: center;
    gap: 10px;
}

.avatar-sm {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    object-fit: cover;
}

.username {
    font-weight: 600;
    font-size: 0.92rem;
}

.rating-display {
    text-align: right;
}

.stars {
    color: #fbbf24;
    display: block;
    font-size: 0.88rem;
}

.date {
    color: #9ca3af;
    font-size: 0.78rem;
}

.review-body {
    line-height: 1.55;
    color: #e5e7eb;
    font-size: 0.92rem;
}

/* Responsive: Compact & Quarter-screen */
@media (max-width: 960px) {
    .main-grid {
        grid-template-columns: 1fr;
        gap: 18px;
        margin-top: 16px;
    }

    .right-column {
        order: -1;
    }

    .sidebar-sticky {
        position: static;
        gap: 14px;
    }

    .meta-card {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 10px 16px;
    }

    .meta-row {
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        padding: 0;
        border-bottom: none;
    }
}

@media (max-height: 620px) {
    .hero-section {
        height: clamp(150px, 28vh, 220px);
    }

    .glass-panel {
        padding: 16px;
    }

    .game-title-card {
        padding: 12px 16px;
    }
}
.light-mode .game-details-container {
    --glass-bg: rgba(255, 255, 255, 0.92);
    --glass-border: rgba(15, 23, 42, 0.12);
    --text-main: #0f172a;
    --text-muted: #475569;
    color: #0f172a;
}

.light-mode .section-title,
.light-mode .price-tag,
.light-mode .meta-value,
.light-mode .username {
    color: #0f172a;
}

.light-mode .description-text,
.light-mode .review-body {
    color: #334155;
}

.light-mode .more-menu {
    background: #ffffff;
    border-color: rgba(15, 23, 42, 0.14);
    box-shadow: 0 12px 30px rgba(15, 23, 42, 0.14);
}

.light-mode .more-item {
    color: #0f172a;
}
</style>
