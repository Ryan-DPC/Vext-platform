
import { PlaySession } from './playSession.model';
import { UserGameStats } from './userGameStats.model';
import { MatchResult, type MatchOutcome } from './matchResult.model';

/** Lobby ids of matches reported by a dedicated server; a player's own report can never use them. */
export const SERVER_MATCH_PREFIX = 'server:';

export interface ServerMatchReport {
    gameKey: string;
    matchId: string;
    team0Score: number;
    team1Score: number;
    players: { userId: string; team: 0 | 1 }[];
}
import mongoose from 'mongoose';

/** Results shown to players: a self-reported one can be false, or repeat a match that the server reported too. */
const VERIFIED_ONLY = { verified: true } as const;
const count = (outcome: MatchOutcome) => ({ $sum: { $cond: [{ $eq: ['$outcome', outcome] }, 1, 0] } });
const winRate = (wins: number, played: number) => (played > 0 ? Math.round((wins / played) * 100) : 0);
/** A username that contains an e-mail address is never shown to other players. */
const publicName = (username: unknown) => (typeof username === 'string' && !username.includes('@') ? username : 'Player');

export class StatsService {
    // --- Session Management ---

    static async startSession(userId: string, gameId: string) {
        if (!gameId) throw new Error('Missing gameId');

        // Anciennes versions de l'app : gameId = dossier/slug du jeu (pas un ObjectId)
        if (!mongoose.isValidObjectId(gameId)) {
            const s = await PlaySession.create({ userId, gameKey: `vext:${gameId}`, gameName: gameId, startTime: new Date() });
            return { sessionId: s._id, startTime: s.startTime };
        }

        const session = await PlaySession.create({
            userId,
            gameId,
            startTime: new Date()
        });

        // Ensure UserGameStats entry exists
        await UserGameStats.updateOne(
            { userId, gameId },
            { $setOnInsert: { installDate: new Date() } },
            { upsert: true }
        );

        return { sessionId: session._id, startTime: session.startTime };
    }

    static async endSession(userId: string, sessionId: string) {
        if (!sessionId || !mongoose.isValidObjectId(sessionId)) throw new Error('Missing sessionId');

        // Only the player who started the session may end it.
        const session = await PlaySession.findOne({ _id: sessionId, userId });
        if (!session) throw new Error('Session not found');

        // If already ended, return existing duration
        if (session.endTime) {
            return { message: 'Session already ended', duration: session.duration };
        }

        const endTime = new Date();
        const duration = Math.round((endTime.getTime() - session.startTime.getTime()) / 1000); // Seconds

        session.endTime = endTime;
        session.duration = duration;
        await session.save();

        if (!session.gameId) return { success: true, duration };

        // Update user total playtime for this game
        await UserGameStats.updateOne(
            { userId: session.userId, gameId: session.gameId },
            {
                $inc: { totalPlaytime: duration },
                $set: { lastPlayed: endTime }
            }
        );

        return { success: true, duration };
    }

    // --- Match Results ---

    /**
     * Stores the result of one match for the calling player. A second report for the same
     * lobby is ignored, so a game may retry safely.
     */
    static async recordMatchResult(userId: string, input: {
        gameKey: string;
        lobbyId?: string;
        outcome: MatchOutcome;
        teamScore: number;
        opponentScore: number;
    }) {
        let lobbyId = input.lobbyId?.trim() || undefined;
        // Otherwise a player could store a result first and make the server's one look like a duplicate.
        if (lobbyId?.startsWith(SERVER_MATCH_PREFIX)) lobbyId = undefined;
        // Field by field: a player must not be able to mark its own report as verified.
        const { gameKey, outcome, teamScore, opponentScore } = input;
        return this.storeMatchResult({ userId, gameKey, lobbyId, outcome, teamScore, opponentScore });
    }

    /**
     * Stores the result of every player of a match hosted by a dedicated server. The match id makes it
     * idempotent: after a failure the server sends the same report again and only the missing results are added.
     */
    static async recordServerMatch(report: ServerMatchReport) {
        const stored = await Promise.all(report.players.map(({ userId, team }) => {
            const [teamScore, opponentScore] = team === 0
                ? [report.team0Score, report.team1Score]
                : [report.team1Score, report.team0Score];
            const outcome: MatchOutcome = teamScore === opponentScore ? 'draw' : teamScore > opponentScore ? 'win' : 'loss';
            return this.storeMatchResult({
                userId, gameKey: report.gameKey, lobbyId: SERVER_MATCH_PREFIX + report.matchId,
                outcome, teamScore, opponentScore, verified: true
            });
        }));
        const duplicates = stored.filter((r) => r.duplicate).length;
        return { success: true, recorded: stored.length - duplicates, duplicates };
    }

    private static async storeMatchResult(result: {
        userId: string;
        gameKey: string;
        lobbyId?: string;
        outcome: MatchOutcome;
        teamScore: number;
        opponentScore: number;
        verified?: boolean;
    }) {
        try {
            const match = await MatchResult.create({ ...result, playedAt: new Date() });
            return { success: true, matchId: String(match._id), duplicate: false };
        } catch (error: any) {
            if (error?.code === 11000) return { success: true, duplicate: true };
            throw error;
        }
    }

    /** Record of one player in one game, from verified results only. */
    static async getMatchRecord(userId: string, gameKey: string) {
        const [totals] = await MatchResult.aggregate([
            { $match: { userId: new mongoose.Types.ObjectId(userId), gameKey, ...VERIFIED_ONLY } },
            { $group: { _id: null, played: { $sum: 1 }, wins: count('win'), losses: count('loss'), draws: count('draw'), lastPlayed: { $max: '$playedAt' } } }
        ]);
        const { played = 0, wins = 0, losses = 0, draws = 0, lastPlayed = null } = totals ?? {};
        return { gameKey, played, wins, losses, draws, winRate: winRate(wins, played), lastPlayed };
    }

    /** Players of one game by wins, then by fewest matches; verified results only, public names only. */
    static async getMatchLeaderboard(gameKey: string, limit: number) {
        const rows = await MatchResult.aggregate([
            { $match: { gameKey, ...VERIFIED_ONLY } },
            { $group: { _id: '$userId', played: { $sum: 1 }, wins: count('win'), losses: count('loss'), draws: count('draw') } },
            { $lookup: { from: 'users', localField: '_id', foreignField: '_id', pipeline: [{ $project: { username: 1 } }], as: 'user' } },
            { $unwind: '$user' }, // deleted accounts leave the board
            { $sort: { wins: -1, played: 1, _id: 1 } },
            { $limit: limit }
        ]);
        return rows.map((row: any, index: number) => ({
            position: index + 1,
            userId: String(row._id),
            username: publicName(row.user.username),
            played: row.played,
            wins: row.wins,
            losses: row.losses,
            draws: row.draws,
            winRate: winRate(row.wins, row.played)
        }));
    }

    // --- Statistics Aggregation ---

    static async getGlobalStats(userId: string) {
        const uid = new mongoose.Types.ObjectId(userId);

        // 1. Temps de jeu total : somme des sessions (Vext, Steam, etc.)
        const totalStats = await PlaySession.aggregate([
            { $match: { userId: uid } },
            { $group: { _id: null, totalSeconds: { $sum: '$duration' } } }
        ]);
        const totalSeconds = totalStats.length ? totalStats[0].totalSeconds : 0;
        const totalHours = (totalSeconds / 3600).toFixed(1);

        // 2. Jeux les plus joués
        const top = await PlaySession.aggregate([
            { $match: { userId: uid, duration: { $gt: 0 } } },
            {
                $group: {
                    _id: { $ifNull: ['$gameKey', { $toString: '$gameId' }] },
                    name: { $last: '$gameName' },
                    platform: { $last: '$platform' },
                    seconds: { $sum: '$duration' },
                    lastPlayed: { $max: '$endTime' }
                }
            },
            { $sort: { seconds: -1 } },
            { $limit: 5 }
        ]);
        const topGames = top.map((g: any) => ({
            id: g._id,
            name: g.name || g._id,
            platform: g.platform,
            image: null,
            hours: (g.seconds / 3600).toFixed(1),
            minutes: Math.round(g.seconds / 60),
            lastPlayed: g.lastPlayed
        }));

        // 3. Activité des 7 derniers jours (heures par jour, en heure de Zurich)
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const sessions = await PlaySession.find({
            userId,
            $or: [{ endTime: { $gte: sevenDaysAgo } }, { startTime: { $gte: sevenDaysAgo } }]
        }).select('startTime endTime duration').lean();

        const dayKey = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
        const last7Days: Record<string, number> = {};
        for (let i = 0; i < 7; i++) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            last7Days[dayKey(d)] = 0;
        }
        sessions.forEach((s: any) => {
            const key = dayKey(new Date(s.endTime || s.startTime));
            if (last7Days[key] !== undefined) last7Days[key] += (s.duration || 0) / 3600;
        });

        const activityData = Object.entries(last7Days)
            .map(([date, hours]) => ({ date, hours: (hours as number).toFixed(2) }))
            .reverse();

        return {
            totalHours,
            totalMinutes: Math.round(totalSeconds / 60),
            topGames,
            activityData
        };
    }

    static async getGameStats(userId: string, gameId: string) {
        // Aggregated stats only exist for games stored in the database, not for folder names.
        const stats = mongoose.isValidObjectId(gameId)
            ? await UserGameStats.findOne({ userId, gameId }).lean()
            : null;
        if (!stats) return { totalPlaytime: 0, lastPlayed: null, achievements: [] };

        return {
            totalPlaytime: stats.totalPlaytime,
            lastPlayed: stats.lastPlayed,
            achievements: stats.achievements || []
        };
    }
}
