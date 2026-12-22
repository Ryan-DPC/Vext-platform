
import { GameSessionModel } from './gameSession.model';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { execSync } from 'child_process';
import Games from '../games/game.model';

interface LobbyPlayer {
    socketId: string;
    userId: string;
}

/** Bounds of the in-memory store: every lobby lives in the API process memory. */
export const LOBBY_LIMITS = {
    maxLobbies: 5_000,
    maxLobbiesPerUser: 3,
    maxPlayersPerLobby: 10,
    ttlMs: 6 * 60 * 60 * 1000
} as const;

interface Lobby {
    players: LobbyPlayer[];
    createdAt: number;
    timeout: ReturnType<typeof setTimeout> | null;
}

export type JoinLobbyResult = 'joined' | 'not_found' | 'full';

// In-memory lobby store
class LobbyStore {
    // Prototype-less map: a lobby id such as "constructor" or "__proto__" must not resolve to an inherited property.
    private lobbies: { [key: string]: Lobby } = Object.create(null);

    /** Creates a lobby, or returns null when the caller or the server already holds too many. */
    createLobby(socketId: string, userId: string): string | null {
        this.removeExpired();
        const ids = Object.keys(this.lobbies);
        if (ids.length >= LOBBY_LIMITS.maxLobbies) return null;
        const owned = ids.filter((id) => this.lobbies[id].players[0]?.userId === userId).length;
        if (owned >= LOBBY_LIMITS.maxLobbiesPerUser) return null;

        let lobbyId: string;
        do {
            lobbyId = crypto.randomBytes(6).toString('base64url').slice(0, 8);
        } while (this.lobbies[lobbyId]);
        this.lobbies[lobbyId] = {
            players: [{ socketId, userId }],
            createdAt: Date.now(),
            timeout: null,
        };
        return lobbyId;
    }

    /** Adds a player once; a full or expired lobby refuses new players. */
    joinLobby(lobbyId: string, socketId: string, userId: string): JoinLobbyResult {
        const lobby = this.lobbies[lobbyId];
        if (!lobby || this.isExpired(lobby)) return 'not_found';
        if (lobby.players.some((p) => p.socketId === socketId && p.userId === userId)) return 'joined';
        if (lobby.players.length >= LOBBY_LIMITS.maxPlayersPerLobby) return 'full';
        lobby.players.push({ socketId, userId });
        return 'joined';
    }

    /** Removes a player entry; only the user who added it may do so. */
    leaveLobby(socketId: string, userId: string) {
        for (const lobbyId in this.lobbies) {
            const lobby = this.lobbies[lobbyId];
            const index = lobby.players.findIndex((p: LobbyPlayer) => p.socketId === socketId && p.userId === userId);

            if (index !== -1) {
                lobby.players.splice(index, 1);
                if (lobby.players.length === 0) {
                    delete this.lobbies[lobbyId];
                }
                return lobbyId;
            }
        }
        return null;
    }

    getPlayers(lobbyId: string) {
        return (this.lobbies[lobbyId]?.players || []).map((p: LobbyPlayer) => p.socketId);
    }

    removePlayer(socketId: string, userId: string) {
        return this.leaveLobby(socketId, userId);
    }

    getAllLobbies() {
        return this.lobbies;
    }

    getLobby(lobbyId: string) {
        return this.lobbies[lobbyId] || null;
    }

    private isExpired(lobby: Lobby) {
        return Date.now() - lobby.createdAt > LOBBY_LIMITS.ttlMs;
    }

    /** Drops lobbies older than the TTL: a client that crashes never calls leave. */
    private removeExpired() {
        for (const lobbyId in this.lobbies) {
            if (this.isExpired(this.lobbies[lobbyId])) delete this.lobbies[lobbyId];
        }
    }
}

const lobbyStore = new LobbyStore();

export class LobbyService {
    // --- Lobby Management (In-Memory) ---
    static createLobby(socketId: string, userId: string) {
        return lobbyStore.createLobby(socketId, userId);
    }

    static joinLobby(lobbyId: string, socketId: string, userId: string): JoinLobbyResult {
        return lobbyStore.joinLobby(lobbyId, socketId, userId);
    }

    static getPlayers(lobbyId: string) {
        return lobbyStore.getPlayers(lobbyId);
    }

    static removePlayer(socketId: string, userId: string) {
        return lobbyStore.removePlayer(socketId, userId);
    }

    static leaveLobby(socketId: string, userId: string) {
        return lobbyStore.leaveLobby(socketId, userId);
    }

    static getLobby(lobbyId: string) {
        return lobbyStore.getLobby(lobbyId);
    }

    static getAllLobbies() {
        return lobbyStore.getAllLobbies();
    }

    // --- Game Session Management (Database) ---

    static async getActiveSession(userId: string) {
        try {
            const session = await GameSessionModel.findOne({
                user_id: new mongoose.Types.ObjectId(userId),
                status: 'active'
            }).lean();

            if (session) {
                // Check if session is expired (no heartbeat for 5 mins)
                const fiveMinutesAgo = Date.now() - (5 * 60 * 1000);
                if (new Date(session.last_heartbeat).getTime() < fiveMinutesAgo) {
                    await GameSessionModel.updateOne(
                        { _id: session._id },
                        { $set: { status: 'timeout' } }
                    );
                    return null;
                }

                if (session.process_id) {
                    try {
                        const isWindows = process.platform === 'win32';
                        try {
                            if (isWindows) {
                                execSync(`tasklist /FI "PID eq ${session.process_id}" /FO CSV`, { stdio: 'ignore' });
                            } else {
                                execSync(`ps -p ${session.process_id} -o pid=`, { stdio: 'ignore' });
                            }
                        } catch (checkError) {
                            // Process dead
                            await GameSessionModel.updateOne(
                                { _id: session._id },
                                { $set: { status: 'ended', ended_at: new Date() } } // ended_at not in schema but useful if added
                            );
                            return null;
                        }
                    } catch (processCheckError: any) {
                        console.warn('[Lobby] Process check error:', processCheckError.message);
                    }
                }
            }
            return session;
        } catch (error) {
            console.error('Error getting active session:', error);
            throw error;
        }
    }

    static async createSession(userId: string, gameId: string, gameFolderName: string, ownershipToken: string) {
        try {
            const activeSession = await this.getActiveSession(userId);
            if (activeSession) {
                throw new Error(`Un jeu est déjà en cours: ${activeSession.game_folder_name}. Veuillez le fermer.`);
            }

            const sessionToken = crypto.randomBytes(32).toString('hex');

            let gameObjectId: any = gameId;
            if (typeof gameId === 'string' && mongoose.Types.ObjectId.isValid(gameId)) {
                gameObjectId = new mongoose.Types.ObjectId(gameId);
            } else {
                // Try to find game by name if ID is not ObjectId
                const game = await Games.getGameByName(gameId);
                if (game) {
                    gameObjectId = new mongoose.Types.ObjectId(game.id);
                } else {
                    gameObjectId = null;
                }
            }

            const session = await GameSessionModel.create({
                user_id: new mongoose.Types.ObjectId(userId),
                game_id: gameObjectId,
                game_folder_name: gameFolderName,
                ownership_token: ownershipToken,
                session_token: sessionToken,
                status: 'active'
            });

            return {
                id: session._id.toString(),
                sessionToken: sessionToken,
                gameFolderName: gameFolderName,
                startedAt: session.started_at
            };
        } catch (error) {
            console.error('Error creating session:', error);
            throw error;
        }
    }

    static async updateHeartbeat(sessionToken: string) {
        try {
            const result = await GameSessionModel.updateOne(
                { session_token: sessionToken, status: 'active' },
                { $set: { last_heartbeat: new Date() } }
            );
            return result.modifiedCount > 0;
        } catch (error) {
            console.error('Error updating heartbeat:', error);
            return false;
        }
    }

    static async endSession(sessionToken: string) {
        try {
            const result = await GameSessionModel.updateOne(
                { session_token: sessionToken },
                { $set: { status: 'ended' } }
            );
            return result.modifiedCount > 0;
        } catch (error) {
            console.error('Error ending session:', error);
            return false;
        }
    }

    static async endAllUserSessions(userId: string) {
        try {
            const result = await GameSessionModel.updateMany(
                { user_id: new mongoose.Types.ObjectId(userId), status: 'active' },
                { $set: { status: 'ended' } }
            );
            return result.modifiedCount;
        } catch (error) {
            console.error('Error ending all sessions:', error);
            throw error;
        }
    }

    static async getSession(sessionToken: string) {
        try {
            return await GameSessionModel.findOne({ session_token: sessionToken }).lean();
        } catch (error) {
            console.error('Error getting session:', error);
            return null;
        }
    }
}

export const lobbyService = LobbyService;
