<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch } from 'vue'
import { useGameStore } from '../stores/gameStore'
import { useToastStore } from '../stores/toastStore'
import tauriAPI from '../tauri-adapter'
import { useRouter } from 'vue-router'
import DiscoverGrid from '../components/DiscoverGrid.vue'
import heroBg from '@/assets/images/hero-bg.png'
import heroBg2 from '@/assets/images/hero-bg-2.png'
import heroBg3 from '@/assets/images/hero-bg-3.png'

const router = useRouter()
const gameStore = useGameStore()
const toastStore = useToastStore()
const searchQuery = ref('')
const CATEGORY_IDS = ['trending', 'new_releases', 'top_rated', 'promotions', 'free']
const storedCategory = localStorage.getItem('home_active_category') || ''
const GENRES = [
  { id: 19, name: 'Action' }, { id: 21, name: 'Aventure' }, { id: 122, name: 'RPG' }, { id: 9, name: 'Stratégie' },
  { id: 599, name: 'Simulation' }, { id: 492, name: 'Indépendant' }, { id: 597, name: 'Casual' }, { id: 699, name: 'Course' },
  { id: 701, name: 'Sport' }, { id: 1667, name: 'Horreur' }, { id: 1663, name: 'FPS' }, { id: 3859, name: 'Multijoueur' }
]
const genre = ref(0)
const activeCategory = ref(CATEGORY_IDS.includes(storedCategory) ? storedCategory : 'trending')

watch(activeCategory, (newVal) => {
  localStorage.setItem('home_active_category', newVal)
})

// Carousel State
const currentSlide = ref(0)
const fallbackSlides = [
  {
    id: 1,
    title: 'VEXT CHESS:\nSTRATEGY EVOLVED',
    desc: 'Master the board in this futuristic take on the classic game. Ranked matches available now.',
    image: heroBg,
    badge: 'FEATURED',
    gameId: '',
    trailerUrl: ''
  },
  {
    id: 2,
    title: 'CYBER LEGENDS:\nARENA',
    desc: 'Join the ultimate battle for supremacy in the neon-soaked arena.',
    image: heroBg2,
    badge: 'NEW SEASON',
    gameId: '',
    trailerUrl: ''
  },
  {
    id: 3,
    title: 'NEON RACER:\nOVERDRIVE',
    desc: 'High-speed racing through the digital cityscape. Customize your ride.',
    image: heroBg3,
    badge: 'EARLY ACCESS',
    gameId: '',
    trailerUrl: ''
  }
]

// Bannières d'origine conservées + promotion des jeux Vext : chaque jeu Vext s'ajoute au carrousel
const slides = computed(() => {
  const vext = (gameStore.games || []).slice(0, 5).map((g: any, i: number) => ({
    id: `vext-${g._id || g.id || i}`,
    title: g.game_name,
    desc: g.description || 'Disponible maintenant sur Vext.',
    image: g.image_url || [heroBg, heroBg2, heroBg3][i % 3],
    badge: 'VEXT',
    gameId: g._id || g.id || '',
    trailerUrl: g.trailer_url || g.trailerUrl || ''
  }))
  return [...fallbackSlides, ...vext]
})

let slideInterval: any = null

const nextSlide = () => {
  currentSlide.value = (currentSlide.value + 1) % slides.value.length
}

const goToGameDetails = (gameId: string) => {
  router.push({ name: 'game-details', params: { id: gameId } })
}

const findGameForSlide = (slide: any) => {
  if (slide.gameId) return { _id: slide.gameId }
  const title = slide.title.split(':')[0].split('\n')[0].trim().toLowerCase()
  return gameStore.games.find((g: any) =>
    g.game_name.toLowerCase().includes(title) ||
    title.includes(g.game_name.toLowerCase())
  )
}

const handlePlayNow = (slide: any) => {
  const game = findGameForSlide(slide)
  if (game) {
    goToGameDetails(game._id || game.id)
  } else {
    toastStore.info('Ce jeu arrive bientôt sur Vext !')
  }
}

const handleWatchTrailer = async (slide: any) => {
  if (slide.trailerUrl) {
    await tauriAPI.openExternalUrl(slide.trailerUrl)
    return
  }
  const game = findGameForSlide(slide)
  if (game) {
    goToGameDetails(game._id || game.id)
  } else {
    toastStore.info('Aucune bande-annonce disponible pour le moment.')
  }
}

const prevSlide = () => {
  currentSlide.value = (currentSlide.value - 1 + slides.value.length) % slides.value.length
}

const setSlide = (index: number) => {
  currentSlide.value = index
}

const SLIDE_INTERVAL_MS = 5000
let isUnmounted = false

/** Rotates the banner, unless the pointer is on it: a click must hit the slide the user is reading. */
const startAutoplay = () => {
  if (slideInterval || isUnmounted) return
  slideInterval = setInterval(nextSlide, SLIDE_INTERVAL_MS)
}

const stopAutoplay = () => {
  if (slideInterval) clearInterval(slideInterval)
  slideInterval = null
}

onMounted(async () => {
  await Promise.allSettled([
    gameStore.fetchHomeData(),
    gameStore.scanAllPlatforms()
  ])
  startAutoplay()
})

onUnmounted(() => {
  isUnmounted = true
  stopAutoplay()
})

// Filtres unifiés (Vext + Steam + Epic) : même liste pour toutes les sources
const categories = [
  { id: 'trending', name: 'Trending', icon: 'fas fa-fire' },
  { id: 'new_releases', name: 'New Releases', icon: 'fas fa-rocket' },
  { id: 'top_rated', name: 'Top Rated', icon: 'fas fa-star' },
  { id: 'promotions', name: 'Promotions', icon: 'fas fa-tags' },
  { id: 'free', name: 'Gratuits', icon: 'fas fa-gift' }
]
</script>

<template>
  <div class="home-container">
    <!-- Ambient Background -->
    <div class="bg-glow pink-glow"></div>
    <div class="bg-glow cyan-glow"></div>

    <div class="scroll-content">
      
      <!-- Centered Content Wrapper -->
      <div class="centered-wrapper">
        <!-- Hero Carousel Section -->
        <section class="hero-section">
          <div class="carousel-container" @mouseenter="stopAutoplay" @mouseleave="startAutoplay">
            <div class="carousel-track" :style="{ transform: `translateX(-${currentSlide * 100}%)` }">
              <div v-for="slide in slides" :key="slide.id" class="hero-card">
                <img :src="slide.image" :alt="slide.title" class="hero-bg" />
                <div class="hero-overlay"></div>
                <div class="hero-content">
                  <div class="hero-text">
                    <div class="badge">{{ slide.badge }}</div>
                    <h1>{{ slide.title }}</h1>
                    <p>{{ slide.desc }}</p>
                    <div class="hero-actions">
                      <button class="btn-neon btn-play" @click="handlePlayNow(slide)">PLAY NOW</button>
                      <button class="btn-glass" @click="handleWatchTrailer(slide)">WATCH TRAILER</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            
            <!-- Carousel Controls -->
            <button class="carousel-nav prev" @click="prevSlide"><i class="fas fa-chevron-left"></i></button>
            <button class="carousel-nav next" @click="nextSlide"><i class="fas fa-chevron-right"></i></button>
            
          </div>
          
          <div class="carousel-dots">
            <button 
              v-for="(slide, index) in slides" 
              :key="slide.id" 
              class="dot" 
              :class="{ active: currentSlide === index }"
              @click="setSlide(index)"
            ></button>
          </div>
        </section>

        <!-- Discover Section -->
        <section class="discover-section">
          <div class="section-header">
            <h2>
              <!-- <img src="@/assets/images/sakura-branch.svg" alt="Sakura" class="title-decoration"> -->
              DISCOVER
            </h2>
          </div>

          <!-- Search & Filter -->
          <div class="filter-bar">
            <div class="search-input">
              <i class="fas fa-search search-icon"></i>
              <input
                v-model="searchQuery"
                type="text"
                placeholder="Search games..."
              >
            </div>

            <div class="categories-row">
              <button 
                v-for="cat in categories" 
                :key="cat.id"
                class="cat-pill"
                type="button"
                :class="{ active: activeCategory === cat.id }"
                @click.prevent="activeCategory = cat.id"
              >
                <i :class="cat.icon"></i> {{ cat.name }}
              </button>
              <select v-model.number="genre" class="cat-pill genre-select" :class="{ active: genre > 0 }" title="Genre">
                <option :value="0">Tous les genres</option>
                <option v-for="g in GENRES" :key="g.id" :value="g.id">{{ g.name }}</option>
              </select>
            </div>
          </div>
        </section>
      </div>
      <!-- End Centered Wrapper -->

      <!-- Grille unifiée : jeux Vext + Steam (+ Epic) dans le même flux, une seule recherche -->
      <section class="games-grid-section">
        <DiscoverGrid :query="searchQuery" :category="activeCategory" :genre="genre" />
      </section>

    </div>
  </div>
</template>

<style scoped>
/* Variables */
:root {
  --neon-pink: #ff7eb3;
  --neon-cyan: #7afcff;
  --neon-pink: #ff7eb3;
  --neon-cyan: #7afcff;
  --glass-bg: var(--glass-bg);
  --text-main: var(--text-primary);
  --text-dim: var(--text-secondary);
}

.home-container {
  height: 100%;
  width: 100%;
  position: relative;
  overflow: hidden;
  background-color: transparent; /* Use global background */
  color: var(--text-primary);
}

/* Local glows removed in favor of global MainLayout glows */

.scroll-content {
  height: 100%;
  overflow-y: auto;
  padding: 30px;
  position: relative;
  z-index: 1;
}
.scroll-content::-webkit-scrollbar { width: 6px; }
.scroll-content::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 3px; }

/* Centered Wrapper */
.centered-wrapper {
  max-width: 1200px;
  margin: 0 auto;
  width: 100%;
}

/* Hero Section & Carousel */
.hero-section { margin-bottom: 50px; }

.carousel-container {
  position: relative;
  height: 450px;
  border-radius: 24px;
  overflow: hidden;
  box-shadow: 0 20px 50px rgba(0,0,0,0.5);
  border: 1px solid var(--glass-border);
}

.carousel-track {
  display: flex;
  height: 100%;
  transition: transform 0.5s ease-in-out;
}

.hero-card {
  min-width: 100%;
  position: relative;
  height: 100%;
}

.hero-bg {
  position: absolute; top: 0; left: 0; width: 100%; height: 100%;
  object-fit: fill;
  object-position: center;
}

.hero-overlay {
  position: absolute; top: 0; left: 0; width: 100%; height: 100%;
  background: linear-gradient(90deg, rgba(18,12,24,0.8) 0%, rgba(18,12,24,0.6) 70%, rgba(18,12,24,0.3) 100%);
}

.hero-content {
  position: relative; z-index: 2;
  height: 100%;
  width: 100%;
  display: flex;
  align-items: center;
  padding: 40px 60px;
}

.hero-text { width: 100%; max-width: 100%; }

.badge {
  background: linear-gradient(45deg, #ff7eb3, #ff758c);
  color: white;
  display: inline-block; padding: 6px 16px;
  border-radius: 20px; font-weight: 800; font-size: 0.8rem;
  margin-bottom: 16px; /* Reduced margin */
  letter-spacing: 1px;
  box-shadow: 0 4px 15px rgba(255, 118, 136, 0.4);
}

.hero-text h1 {
  font-size: 3rem; /* Reduced from 4rem */
  line-height: 1.1; 
  margin: 0 0 16px 0; /* Reduced margin */
  font-weight: 900;
  text-transform: uppercase;
  white-space: normal;
  background: linear-gradient(to right, #fff, #b0b9c3);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 0 20px rgba(255,255,255,0.1));
}

.hero-text p { 
  font-size: 1.1rem; 
  color: var(--text-secondary); 
  margin-bottom: 30px; /* Reduced from 40px */
  line-height: 1.5; 
  max-width: 80%; 
}

.hero-actions { display: flex; gap: 16px; }

.btn-neon {
  background: #ff7eb3; color: white;
  border: none; padding: 16px 40px;
  border-radius: 12px; font-weight: 800;
  box-shadow: 0 0 20px rgba(255, 126, 179, 0.4);
  cursor: pointer; transition: all 0.3s;
  text-transform: uppercase; letter-spacing: 1px;
}
.btn-neon:hover { transform: translateY(-2px); box-shadow: 0 0 40px rgba(255, 126, 179, 0.6); }

.btn-glass {
  background: rgba(255,255,255,0.05);
  border: 1px solid rgba(255,255,255,0.2);
  color: white; padding: 16px 40px;
  border-radius: 12px; font-weight: 700;
  cursor: pointer; transition: all 0.3s;
  backdrop-filter: blur(10px);
  text-transform: uppercase; letter-spacing: 1px;
}
.btn-glass:hover { background: rgba(255,255,255,0.15); border-color: white; }

/* Carousel Controls */
.carousel-nav {
  position: absolute; top: 50%; transform: translateY(-50%);
  background: rgba(0,0,0,0.5); border: 1px solid rgba(255,255,255,0.1);
  color: white; width: 40px; height: 40px; border-radius: 50%;
  cursor: pointer; z-index: 10; display: flex; align-items: center; justify-content: center;
  transition: all 0.3s ease;
  opacity: 0;
  transform: translateY(-50%) scale(0.9);
}
.carousel-container:hover .carousel-nav {
  opacity: 1;
  transform: translateY(-50%) scale(1);
}
.carousel-nav:hover { background: #ff7eb3; border-color: #ff7eb3; transform: translateY(-50%) scale(1.1) !important; }
.carousel-nav.prev { left: 20px; }
.carousel-nav.next { right: 20px; }

.carousel-dots {
  display: flex; 
  gap: 10px; 
  justify-content: center;
  margin-top: 20px;
}
.dot {
  width: 10px; height: 10px; border-radius: 50%;
  background: rgba(255,255,255,0.3); border: none; cursor: pointer;
  transition: all 0.3s;
}
.dot.active { background: #ff7eb3; transform: scale(1.2); box-shadow: 0 0 10px #ff7eb3; }

/* Discover Section */
.discover-section { 
  margin-bottom: 40px; 
  display: flex;
  flex-direction: column;
  align-items: center; /* Center everything in this section */
  text-align: center;
}

.section-header { 
  margin-bottom: 24px; 
  width: 100%;
  display: flex;
  justify-content: center;
}
.section-header h2 {
  font-size: 1.5rem; letter-spacing: 2px; margin: 0;
  color: #ff7eb3; font-weight: 700;
  display: flex; align-items: center; gap: 15px;
}

.title-decoration {
  height: 40px;
  width: auto;
  mix-blend-mode: lighten; /* Attempt to hide dark background */
  filter: brightness(1.2) contrast(1.1); /* Enhance visibility */
}

.filter-bar {
  display: flex; 
  flex-direction: column; /* Stack search and filters */
  gap: 20px; 
  align-items: stretch; /* Stretch children to match width */
  width: fit-content; /* Width determined by content (filters) */
  max-width: 100%; /* Ensure it doesn't overflow on small screens */
  margin: 0 auto; /* Center the whole block */
}

.search-input {
  position: relative;
  width: 80%;
  margin: 0 auto;
  width: 80%;
  margin: 0 auto;
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  transition: all 0.3s;
  display: flex;
  align-items: center;
  z-index: 100;
}

.search-input:focus-within {
  background: rgba(255,255,255,0.1);
  border-color: #7afcff;
  box-shadow: 0 0 20px rgba(122, 252, 255, 0.1);
}

.search-input input {
  width: 100%;
  padding: 14px 14px 14px 45px;
  background: transparent;
  border: none;
  color: var(--text-primary); 
  font-size: 1rem;
  outline: none;
}

.search-icon { 
  position: absolute; 
  left: 16px; 
  color: var(--text-secondary); 
  pointer-events: none;
}

.search-dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  width: 100%;
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 0 0 12px 12px;
  margin-top: 5px;
  overflow: hidden;
  box-shadow: 0 10px 30px rgba(0,0,0,0.5);
  backdrop-filter: blur(10px);
  animation: slideDown 0.2s ease-out;
}

@keyframes slideDown {
  from { opacity: 0; transform: translateY(-10px); }
  to { opacity: 1; transform: translateY(0); }
}

.search-dropdown ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.search-dropdown li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 15px;
  cursor: pointer;
  border-bottom: 1px solid var(--glass-border);
  transition: background 0.2s;
}

.search-dropdown li:last-child {
  border-bottom: none;
}

.search-dropdown li:hover {
  background: rgba(255, 126, 179, 0.1);
}

.search-dropdown .thumb {
  width: 40px;
  height: 40px;
  border-radius: 6px;
  object-fit: cover;
}

.search-dropdown .info {
  display: flex;
  flex-direction: column;
}

.search-dropdown .title {
  font-weight: bold;
  font-size: 0.95rem;
  color: var(--text-primary);
  text-align: left;
}

.search-dropdown .price {
  font-size: 0.8rem;
  color: #ff7eb3;
  text-align: left;
}

.categories-row { 
  display: flex; 
  gap: 10px; 
  flex-wrap: wrap; 
  justify-content: center; /* Center the pills */
}

.cat-pill {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  color: var(--text-secondary);
  padding: 10px 20px;
  border-radius: 10px;
  cursor: pointer;
  transition: all 0.3s;
  display: flex; align-items: center; gap: 8px; font-weight: 600;
}

.cat-pill:hover, .cat-pill.active {
  background: transparent;
  border-color: #ff7eb3;
  color: var(--text-primary);
  box-shadow: 0 0 15px rgba(255, 126, 179, 0.1);
}

.cat-pill:hover i, .cat-pill.active i {
  color: #ff7eb3;
}

/* Games Grid */
.games-grid-section { margin-bottom: 50px; }

.section-title { 
    font-size: 1.2rem; font-weight: 700;
    display: flex; align-items: center; gap: 10px; color: var(--text-secondary);
    margin-bottom: 24px;
}

.games-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 24px;
  /* If user wants grid full width, we don't constrain it. 
     If they want it aligned with the rest but "except the grid" meant something else...
     I'll leave it unconstrained here, but maybe add padding if it touches edges too much.
     The parent .scroll-content has 30px padding.
  */
}

.game-card-neon {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 16px;
  overflow: hidden;
  transition: all 0.3s;
  position: relative;
  display: flex; flex-direction: column;
}

.game-card-neon:hover {
  transform: translateY(-8px);
  border-color: rgba(255,255,255,0.2);
  box-shadow: 0 10px 30px rgba(0,0,0,0.3);
}

.card-image {
  height: 180px;
  position: relative;
  overflow: hidden;
}

.card-image img { width: 100%; height: 100%; object-fit: cover; transition: transform 0.5s; }
.game-card-neon:hover .card-image img { transform: scale(1.1); }

.card-overlay {
  position: absolute; top: 0; left: 0; width: 100%; height: 100%;
  background: rgba(18,12,24,0.8);
  display: flex; align-items: center; justify-content: center;
  opacity: 0; transition: opacity 0.3s;
  backdrop-filter: blur(2px);
}
.game-card-neon:hover .card-overlay { opacity: 1; }

.btn-view {
  background: transparent;
  border: 1px solid #ff7eb3; color: #ff7eb3;
  padding: 10px 24px; border-radius: 30px;
  font-weight: 700; cursor: pointer;
  transition: all 0.3s;
}
.btn-view:hover { background: #ff7eb3; color: white; box-shadow: 0 0 20px rgba(255, 126, 179, 0.4); }

.card-info { padding: 20px; flex: 1; display: flex; flex-direction: column; }
.card-info h3 { margin: 0 0 10px 0; font-size: 1.1rem; color: var(--text-primary); }

.card-meta { 
    display: flex; justify-content: space-between; align-items: center; 
    margin-top: auto; 
}
.genre { 
    font-size: 0.8rem; color: var(--text-secondary); 
    background: var(--glass-border); padding: 4px 10px; border-radius: 6px;
}
.price { color: #ff7eb3; font-weight: 700; }
.price.free { color: #ff7eb3; }

.genre-select { appearance: auto; cursor: pointer; }
.genre-select option { background: #1a1325; color: #fff; }

@media (max-width: 960px) {
  .scroll-content { padding: 20px; }
  .carousel-container { height: 360px; }
  .hero-content { padding: 28px 32px; }
  .hero-text h1 { font-size: 2.2rem; }
  .hero-text p { max-width: 100%; font-size: 1rem; margin-bottom: 20px; }
  .games-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }
}

@media (max-width: 680px) {
  .scroll-content { padding: 14px; }
  .hero-section { margin-bottom: 28px; }
  .carousel-container { height: 300px; border-radius: 16px; }
  .hero-content { padding: 20px; }
  .hero-text h1 { font-size: 1.6rem; }
  .hero-actions { flex-wrap: wrap; gap: 10px; }
  .btn-neon, .btn-glass { padding: 12px 20px; font-size: 0.85rem; }
  .games-grid { grid-template-columns: 1fr; gap: 14px; }
}
</style>
