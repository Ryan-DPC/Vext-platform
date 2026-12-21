import mongoose from 'mongoose';
import { FriendModel, Users } from '@vext/database';

const BACKEND_SERVICE_ID = 'backend-service';

export interface FriendRef {
    id: string;
}

export class UsersService {
    static async saveSocketId(userId: string, socketId: string): Promise<void> {
        if (userId === BACKEND_SERVICE_ID) return;
        await Users.saveSocketId(userId, socketId);
    }

    static async getUserBySocketId(socketId: string) {
        return Users.getUserBySocketId(socketId);
    }

    /** True when the user chose to appear offline: their connections must not be announced. */
    static async isAppearingOffline(userId: string): Promise<boolean> {
        if (userId === BACKEND_SERVICE_ID || !mongoose.isValidObjectId(userId)) return false;
        return Users.isAppearingOffline(userId);
    }

    static async removeSocketId(socketId: string) {
        return Users.removeSocketId(socketId);
    }

    /** Returns the ids of every accepted friend of `userId`, used to fan out presence events. */
    static async getFriends(userId: string): Promise<FriendRef[]> {
        if (userId === BACKEND_SERVICE_ID || !mongoose.isValidObjectId(userId)) return [];
        const rows = await FriendModel.find({ user_id: userId, status: 'accepted' }, { friend_id: 1 }).lean();
        return rows
            .filter((row) => row.friend_id)
            .map((row) => ({ id: row.friend_id.toString() }));
    }
}
