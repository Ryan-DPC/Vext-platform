<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { statsService, type LeaderboardPlayer, type MatchRecord } from '@/services/stats.service'
import { useUserStore } from '@/stores/userStore'
import UsernameLabel from './UsernameLabel.vue'

/** Match record of the signed-in player and top 20 of a game. Only results checked by the game servers count. */
const props = defineProps<{ gameKey: string }>()

const LEADERBOARD_SIZE = 20
const userStore = useUserStore()
const record = ref<MatchRecord | null>(null)
const players = ref<LeaderboardPlayer[]>([])
const state = ref<'loading' | 'ready' | 'error'>('loading')
let request = 0

const load = async () => {
    const current = ++request
    state.value = 'loading'
    try {
        const [own, board] = await Promise.all([
            statsService.getMatchRecord(props.gameKey),
            statsService.getMatchLeaderboard(props.gameKey, LEADERBOARD_SIZE)
        ])
        if (current !== request) return
        record.value = own
        players.value = board
        state.value = 'ready'
    } catch (error) {
        if (current !== request) return
        console.error('Failed to load match stats:', error)
        state.value = 'error'
    }
}
watch(() => props.gameKey, load, { immediate: true })

const myId = computed(() => String(userStore.user?.id ?? userStore.user?._id ?? ''))
/** An account named after an e-mail address stays anonymous. */
const publicName = (username: string) => (username.includes('@') ? 'Joueur' : username)
</script>

<template>
    <section class="match-stats">
        <h2 class="stats-title">Statistiques</h2>

        <p v-if="state === 'loading'" class="stats-note">Chargement des statistiques...</p>
        <div v-else-if="state === 'error'" class="stats-note" role="alert">
            Statistiques indisponibles pour le moment.
            <button type="button" class="stats-retry" @click="load">Réessayer</button>
        </div>
        <template v-else>
            <dl v-if="record && record.played > 0" class="record">
                <div><dt>Victoires</dt><dd class="wins">{{ record.wins }}</dd></div>
                <div><dt>Défaites</dt><dd class="losses">{{ record.losses }}</dd></div>
                <div v-if="record.draws > 0"><dt>Nuls</dt><dd>{{ record.draws }}</dd></div>
                <div><dt>Taux de victoire</dt><dd>{{ record.winRate }} %</dd></div>
            </dl>
            <p v-else class="stats-note">Joue un match en ligne jusqu'au bout pour voir tes résultats ici.</p>

            <h3 class="board-title">Top {{ LEADERBOARD_SIZE }}</h3>
            <p v-if="players.length === 0" class="stats-note">Aucun match classé pour l'instant.</p>
            <div v-else class="board-scroll">
                <table class="board">
                    <thead>
                        <tr><th scope="col">#</th><th scope="col" class="name">Joueur</th><th scope="col">Victoires</th><th scope="col">Défaites</th><th scope="col">Taux</th></tr>
                    </thead>
                    <tbody>
                        <tr v-for="player in players" :key="player.userId" :class="{ me: player.userId === myId }">
                            <td>{{ player.position }}</td>
                            <td class="name"><UsernameLabel :username="publicName(player.username)" /><span v-if="player.userId === myId" class="you">toi</span></td>
                            <td>{{ player.wins }}</td>
                            <td>{{ player.losses }}</td>
                            <td>{{ player.winRate }} %</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p class="stats-note small">Seuls les matchs en ligne vérifiés par les serveurs du jeu comptent.</p>
        </template>
    </section>
</template>

<style scoped>
.match-stats {
    margin-bottom: 32px;
    padding: 20px;
    color: var(--text-main);
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 14px;
}
.stats-title { margin: 0 0 14px; font-size: 1.35rem; font-weight: 700; }
.stats-note { margin: 0; color: var(--text-muted); }
.stats-note.small { margin-top: 12px; font-size: 0.8rem; }
.stats-retry {
    margin-left: 8px;
    padding: 4px 12px;
    color: inherit;
    background: transparent;
    border: 1px solid var(--glass-border);
    border-radius: 8px;
    cursor: pointer;
}
.record { display: flex; flex-wrap: wrap; gap: 12px 40px; margin: 0; }
.record dt { font-size: 0.85rem; color: var(--text-muted); }
.record dd { margin: 2px 0 0; font-size: 1.75rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.wins { color: var(--primary-color); }
.losses { color: #f87171; }
.board-title { margin: 24px 0 8px; font-size: 1rem; font-weight: 600; }
.board-scroll { max-height: 420px; overflow: auto; }
.board { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.board th, .board td { padding: 8px 10px; text-align: right; white-space: nowrap; border-bottom: 1px solid var(--glass-border); }
.board th { font-size: 0.8rem; font-weight: 500; color: var(--text-muted); }
.board .name { width: 100%; max-width: 0; text-align: left; }
.board .me td { font-weight: 700; background: rgba(0, 220, 130, 0.1); }
.you { margin-left: 8px; font-size: 0.75rem; color: var(--primary-color); }
</style>
