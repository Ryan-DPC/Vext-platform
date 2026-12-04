import { randomBytes } from 'node:crypto';
import { UserModel } from '@vext/database';
import { FriendModel } from '../friends/friends.model';
import GroupModel from '../groups/group.model';
import { relayToUsers } from '../../services/wsRelay';

export const TEST_BOT_USERNAME = 'VextBot#0000';
export const TEST_BOT_EMAIL = 'vextbot@bots.vext.local';
export const TEST_GROUP_NAME = 'Escouade Test';

/**
 * Ami « bot » pour tester le social : toujours en ligne, passe « En jeu » quand un jeu le lance
 * (bot local de Breachline), membre d'un groupe de test avec l'utilisateur.
 */
export class TestBotService {
    static async ensureBotUser() {
        const existing = await UserModel.findOne({ username: TEST_BOT_USERNAME });
        if (existing) {
            if (!existing.is_bot) await UserModel.updateOne({ _id: existing._id }, { $set: { is_bot: true } });
            return existing;
        }
        // Mot de passe aléatoire jamais communiqué : le bot ne se connecte pas.
        const password = await Bun.password.hash(randomBytes(32).toString('hex'), { algorithm: 'bcrypt', cost: 10 });
        return UserModel.create({
            username: TEST_BOT_USERNAME,
            email: TEST_BOT_EMAIL,
            password,
            is_verified: true,
            is_bot: true,
            bio: "Bot de test Vext : il rejoint tes parties pour vérifier que le social marche.",
            status_message: 'Prêt à jouer',
            presence: { status: 'online', updated_at: new Date() }
        });
    }

    static async ensureForUser(userId: string) {
        const bot = await this.ensureBotUser();
        const botId = bot._id.toString();

        for (const [a, b] of [[userId, botId], [botId, userId]]) {
            await FriendModel.updateOne(
                { user_id: a, friend_id: b },
                { $set: { status: 'accepted' } },
                { upsert: true }
            );
        }

        let group = await GroupModel.findOne({ owner_id: userId, name: TEST_GROUP_NAME });
        if (!group) {
            group = await GroupModel.create({
                name: TEST_GROUP_NAME,
                description: 'Groupe de test avec VextBot',
                owner_id: userId,
                members: [userId, botId]
            });
        } else if (!group.members.some((m: any) => m.toString() === botId)) {
            group.members.push(bot._id as any);
            await group.save();
        }

        await relayToUsers([userId], 'friend:status-changed', { userId: botId, status: 'online' });

        return {
            bot: { id: botId, username: bot.username },
            group: { id: group._id.toString(), name: group.name, members: group.members.length }
        };
    }
}
