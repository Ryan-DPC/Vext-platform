import axios from '../utils/axiosConfig';

/**
 * Statistiques de jeu. Le temps de jeu est compté par le serveur à partir de la présence
 * (heartbeats envoyés par services/presenceTracker.ts), pour les jeux Vext comme Steam.
 */
class StatsService {
    /** Conservé pour compatibilité : le suivi passe désormais par presenceTracker. */
    async startSession(_gameId: string): Promise<string | null> {
        return null;
    }

    async getGlobalStats(): Promise<any> {
        try {
            const response = await axios.get('/stats/global');
            return response.data;
        } catch (error) {
            console.error('Failed to fetch global stats:', error);
            return null;
        }
    }

    async getGameStats(gameId: string): Promise<any> {
        try {
            const response = await axios.get(`/stats/${gameId}`);
            return response.data;
        } catch (error) {
            console.error('Failed to fetch game stats:', error);
            return null;
        }
    }
}

export const statsService = new StatsService();
