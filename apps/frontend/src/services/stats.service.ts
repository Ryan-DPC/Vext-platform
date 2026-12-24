import axios from '../utils/axiosConfig';

export interface MatchRecord {
    played: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
}

export interface LeaderboardPlayer extends MatchRecord {
    position: number;
    userId: string;
    username: string;
}

/** Games whose servers report verified match results. */
export const GAMES_WITH_MATCH_STATS = ['breachline-overclock'];

/**
 * Statistiques de jeu. Le temps de jeu est compté par le serveur à partir de la présence
 * (heartbeats envoyés par services/presenceTracker.ts), pour les jeux Vext comme Steam.
 */
class StatsService {
    /** Wins and losses of the signed-in player; throws when the server cannot answer. */
    async getMatchRecord(gameKey: string): Promise<MatchRecord> {
        return (await axios.get(`/stats/matches/${gameKey}`)).data;
    }

    async getMatchLeaderboard(gameKey: string, limit: number): Promise<LeaderboardPlayer[]> {
        return (await axios.get(`/stats/leaderboard/${gameKey}`, { params: { limit } })).data.players;
    }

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
