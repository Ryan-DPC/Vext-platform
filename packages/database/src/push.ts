import mongoose from 'mongoose';
import { UserModel } from './models/User';

/**
 * Notifications push mobiles via le service push d'Expo (https://docs.expo.dev/push-notifications/sending-notifications/).
 * Partagé entre le backend HTTP et le serveur WebSocket : chaque envoi est « fire and forget »
 * et n'interrompt jamais la requête qui l'a déclenché.
 *
 * On passe par la collection MongoDB brute : le serveur WebSocket enregistre son propre schéma « User »
 * (sans push_tokens) et Mongoose retirerait alors ce champ des requêtes et des mises à jour.
 */

const users = () => UserModel.collection;

function toObjectId(id: unknown): mongoose.Types.ObjectId | null {
    const str = String(id ?? '');
    return mongoose.isValidObjectId(str) ? new mongoose.Types.ObjectId(str) : null;
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_TOKEN_RE = /^Expo(nent)?PushToken\[[^\]]+\]$/;
const MAX_TOKENS_PER_USER = 10;
const CHUNK_SIZE = 100;

export type PushLocale = 'fr' | 'en';

export type PushEvent =
    | { kind: 'chat'; fromUserId: string; fromUsername: string; content: string }
    | { kind: 'group'; groupId: string; groupName: string; fromUsername: string; content: string }
    | { kind: 'group-invite'; groupId: string; groupName: string; fromUserId: string; fromUsername: string }
    | { kind: 'friend-request'; fromUsername: string }
    | { kind: 'friend-accepted'; fromUsername: string }
    | { kind: 'new-login' };

export function isExpoPushToken(token: unknown): token is string {
    return typeof token === 'string' && token.length <= 200 && EXPO_TOKEN_RE.test(token);
}

function truncate(text: string, max = 140): string {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function render(event: PushEvent, locale: PushLocale): { title: string; body: string; data: Record<string, string> } {
    const fr = locale === 'fr';
    switch (event.kind) {
        case 'chat':
            return {
                title: event.fromUsername,
                body: truncate(event.content),
                data: { type: 'chat', userId: event.fromUserId, username: event.fromUsername }
            };
        case 'group':
            return {
                title: event.groupName,
                body: truncate(`${event.fromUsername}: ${event.content}`),
                data: { type: 'group', groupId: event.groupId }
            };
        case 'group-invite':
            return {
                title: event.groupName,
                body: fr
                    ? `${event.fromUsername} t'invite à rejoindre le groupe.`
                    : `${event.fromUsername} invited you to join the group.`,
                // The invitee is not a member yet: open the DM that holds the Accept / Decline card.
                data: { type: 'chat', userId: event.fromUserId, username: event.fromUsername }
            };
        case 'friend-request':
            return {
                title: fr ? "Nouvelle demande d'ami" : 'New friend request',
                body: fr ? `${event.fromUsername} veut t'ajouter en ami.` : `${event.fromUsername} wants to add you as a friend.`,
                data: { type: 'friend-request' }
            };
        case 'friend-accepted':
            return {
                title: fr ? 'Demande acceptée' : 'Friend request accepted',
                body: fr ? `${event.fromUsername} a accepté ta demande d'ami.` : `${event.fromUsername} accepted your friend request.`,
                data: { type: 'friend-accepted' }
            };
        case 'new-login':
            return {
                title: fr ? 'Nouvelle connexion' : 'New sign-in',
                body: fr
                    ? "Ton compte VEXT vient d'être connecté sur un autre appareil. Si ce n'est pas toi, change ton mot de passe."
                    : 'Your VEXT account was just signed in on another device. If this wasn\'t you, change your password.',
                data: { type: 'new-login' }
            };
    }
}

/** Associe un jeton à l'utilisateur (et le retire de tout autre compte : un téléphone = un compte). */
export async function registerPushToken(userId: string, token: string, opts: { platform?: string; locale?: string } = {}) {
    if (!isExpoPushToken(token)) throw new Error('Jeton push invalide.');
    const locale: PushLocale | null = opts.locale === 'fr' || opts.locale === 'en' ? opts.locale : null;
    const platform = typeof opts.platform === 'string' ? opts.platform.slice(0, 20) : null;

    const _id = toObjectId(userId);
    if (!_id) throw new Error('Utilisateur invalide.');
    await users().updateMany({ 'push_tokens.token': token }, { $pull: { push_tokens: { token } } } as any);
    await users().updateOne(
        { _id },
        {
            $push: {
                push_tokens: {
                    $each: [{ token, platform, locale, updated_at: new Date() }],
                    $slice: -MAX_TOKENS_PER_USER
                }
            }
        } as any
    );
}

export async function removePushToken(userId: string, token: string) {
    const _id = toObjectId(userId);
    if (!_id) return;
    await users().updateOne({ _id }, { $pull: { push_tokens: { token } } } as any);
}

async function deliver(messages: Array<Record<string, unknown>>): Promise<string[]> {
    const invalid: string[] = [];
    const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json'
    };
    if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;

    for (let i = 0; i < messages.length; i += CHUNK_SIZE) {
        const chunk = messages.slice(i, i + CHUNK_SIZE);
        const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(chunk) });
        const json: any = await res.json().catch(() => null);
        if (!res.ok) {
            console.error('[VEXT Push] Expo push error:', res.status, json?.errors || json);
            continue;
        }
        const tickets: any[] = Array.isArray(json?.data) ? json.data : [];
        tickets.forEach((ticket, idx) => {
            if (ticket?.status === 'error') {
                if (ticket?.details?.error === 'DeviceNotRegistered') invalid.push(chunk[idx].to as string);
                else console.warn('[VEXT Push] Ticket error:', ticket?.message);
            }
        });
    }
    return invalid;
}

/** Envoie une notification à des utilisateurs (ceux qui ont désactivé les push sont ignorés). Ne lève jamais. */
export async function sendPushToUsers(userIds: string[], event: PushEvent): Promise<void> {
    try {
        const ids = [...new Set(userIds.map(String))]
            .map(toObjectId)
            .filter((id): id is mongoose.Types.ObjectId => id !== null);
        if (!ids.length) return;

        const recipients = await users()
            .find(
                { _id: { $in: ids }, 'push_tokens.0': { $exists: true } },
                { projection: { push_tokens: 1, notification_preferences: 1 } }
            )
            .toArray();

        const messages: Array<Record<string, unknown>> = [];
        for (const user of recipients as any[]) {
            if (user?.notification_preferences?.push_notifications === false) continue;
            for (const entry of user.push_tokens || []) {
                if (!isExpoPushToken(entry?.token)) continue;
                const { title, body, data } = render(event, entry.locale === 'fr' ? 'fr' : 'en');
                messages.push({ to: entry.token, title, body, data, sound: 'default', priority: 'high' });
            }
        }
        if (!messages.length) return;

        const invalid = await deliver(messages);
        if (invalid.length) {
            await users().updateMany(
                { 'push_tokens.token': { $in: invalid } },
                { $pull: { push_tokens: { token: { $in: invalid } } } } as any
            );
        }
    } catch (err) {
        console.error('[VEXT Push] Failed to send push notification:', err);
    }
}
