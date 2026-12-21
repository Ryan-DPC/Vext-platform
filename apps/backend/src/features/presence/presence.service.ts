import mongoose from 'mongoose';
import { UserModel } from '@vext/database';
import { FriendModel } from '@vext/database';
import { PlaySession } from '../stats/playSession.model';
import { relayToUsers } from '../../services/wsRelay';

/** Sans heartbeat depuis ce délai, la présence « en jeu » est considérée comme terminée. */
export const PRESENCE_TTL_MS = 3 * 60 * 1000;
/** Une session de jeu continue tant que deux heartbeats sont espacés de moins de ce délai. */
export const SESSION_GAP_MS = 3 * 60 * 1000;

export type PresenceStatus = 'online' | 'in-game' | 'offline';

export interface PresenceInput {
    status: 'online' | 'in-game';
    gameName?: string;
    gameKey?: string;
    platform?: string;
    details?: string;
}

export interface ComputedPresence {
    status: PresenceStatus;
    current_game?: string;
    platform?: string;
    details?: string;
    since?: Date | null;
}

/** Statut affiché d'un utilisateur à partir de son document (socket, bot, présence + fraîcheur). */
export function computePresence(user: any, now = Date.now()): ComputedPresence {
    if (user?.appear_offline === true && !user?.is_bot) return { status: 'offline' };
    const p = user?.presence;
    const updated = p?.updated_at ? new Date(p.updated_at).getTime() : 0;
    const fresh = updated > 0 && now - updated < PRESENCE_TTL_MS;
    if (fresh && p.status === 'in-game' && p.game_name) {
        return {
            status: 'in-game',
            current_game: p.game_name,
            platform: p.platform || undefined,
            details: p.details || undefined,
            since: p.started_at || null
        };
    }
    if (user?.socket_id || user?.is_bot || fresh) return { status: 'online' };
    return { status: 'offline' };
}

const clean = (v: unknown, max = 120) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

export class PresenceService {
    /** Whether the user currently appears offline to their friends. */
    static async getVisibility(userId: string): Promise<{ appearOffline: boolean }> {
        const user = await UserModel.findById(userId, { appear_offline: 1 }).lean<any>();
        if (!user) throw new Error('Utilisateur introuvable');
        return { appearOffline: user.appear_offline === true };
    }

    /**
     * Shows or hides the user's presence. Friends get the resulting status right away:
     * "offline" when hidden, otherwise the status computed from connections and game.
     */
    static async setVisibility(userId: string, appearOffline: boolean, now = Date.now()) {
        const user = await UserModel.findByIdAndUpdate(
            userId,
            { $set: { appear_offline: appearOffline } },
            { new: true, projection: { socket_id: 1, is_bot: 1, presence: 1, appear_offline: 1 } }
        ).lean<any>();
        if (!user) throw new Error('Utilisateur introuvable');

        const presence = computePresence(user, now);
        const friends = await this.friendIds(userId);
        await relayToUsers(friends, 'friend:status-changed', {
            userId,
            status: presence.status,
            gameName: presence.current_game ?? null,
            platform: presence.platform ?? null,
            details: presence.details ?? null
        });
        return { appearOffline, status: presence.status };
    }

    /** Ids des amis acceptés d'un utilisateur. */
    static async friendIds(userId: string): Promise<string[]> {
        const rows = await FriendModel.find({ user_id: userId, status: 'accepted' }, { friend_id: 1 }).lean();
        return rows.map((r: any) => r.friend_id.toString());
    }

    /**
     * Met à jour la présence d'un utilisateur, compte le temps de jeu (heartbeat)
     * et prévient ses amis en direct.
     */
    static async update(userId: string, input: PresenceInput, now = new Date()) {
        const inGame = input.status === 'in-game' && !!clean(input.gameName);
        const gameName = inGame ? clean(input.gameName) : null;
        const gameKey = inGame ? clean(input.gameKey, 80) || `name:${gameName!.toLowerCase()}` : null;

        const user = await UserModel.findById(userId, { presence: 1, appear_offline: 1 }).lean<any>();
        if (!user) throw new Error('Utilisateur introuvable');
        const prev = user.presence || {};
        const prevFresh = prev.updated_at && now.getTime() - new Date(prev.updated_at).getTime() < PRESENCE_TTL_MS;
        const sameGame = inGame && prevFresh && prev.status === 'in-game' && prev.game_key === gameKey;

        const presence = {
            status: inGame ? 'in-game' : 'online',
            game_name: gameName,
            game_key: gameKey,
            platform: inGame ? clean(input.platform, 20) : null,
            details: inGame ? clean(input.details) : null,
            started_at: inGame ? (sameGame ? prev.started_at || now : now) : null,
            updated_at: now
        };
        await UserModel.updateOne({ _id: userId }, { $set: { presence } });

        let session: { duration: number } | null = null;
        if (inGame) session = await this.recordPlaytime(userId, gameKey!, gameName!, presence.platform || 'desktop', now);

        // Notifie les amis seulement si le statut visible change (pas à chaque heartbeat)
        // et jamais pour un utilisateur qui apparaît hors ligne.
        if (!user.appear_offline && (!sameGame || (prev.details || null) !== presence.details)) {
            const friends = await this.friendIds(userId);
            await relayToUsers(friends, 'friend:status-changed', {
                userId,
                status: presence.status,
                gameName: presence.game_name,
                platform: presence.platform,
                details: presence.details
            });
        }

        return { presence: computePresence({ presence }, now.getTime()), session };
    }

    /**
     * Temps de jeu par heartbeat : prolonge la session en cours du même jeu
     * (si le dernier heartbeat date de moins de SESSION_GAP_MS), sinon en ouvre une nouvelle.
     */
    static async recordPlaytime(userId: string, gameKey: string, gameName: string, platform: string, now = new Date()) {
        const open = await PlaySession.findOne({
            userId,
            gameKey,
            endTime: { $gte: new Date(now.getTime() - SESSION_GAP_MS) }
        }).sort({ endTime: -1 });

        if (open) {
            const last = (open.endTime || open.startTime).getTime();
            const delta = Math.max(0, Math.round((now.getTime() - last) / 1000));
            open.endTime = now;
            open.duration = (open.duration || 0) + delta;
            open.gameName = gameName;
            await open.save();
            return { duration: open.duration };
        }

        const created = await PlaySession.create({
            userId: new mongoose.Types.ObjectId(userId),
            gameKey,
            gameName,
            platform,
            startTime: now,
            endTime: now,
            duration: 0
        });
        return { duration: created.duration };
    }

    /** Présence d'un bot ami (simulation) : seul un ami du bot peut la modifier. */
    static async updateBot(requesterId: string, input: PresenceInput) {
        const friendIds = await this.friendIds(requesterId);
        const bots = await UserModel.find({ _id: { $in: friendIds }, is_bot: true }, { _id: 1 }).lean();
        const results = [];
        for (const bot of bots) {
            results.push(await this.update(bot._id.toString(), input));
        }
        return { updated: bots.length, results };
    }
}
