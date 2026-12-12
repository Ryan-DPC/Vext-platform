import { Notifications, type NotificationDto, type NotificationInput } from '@vext/database';
import { WebSocketService } from './websocket.service';

/** WebSocket event carrying a freshly persisted notification (same name as the backend relay). */
export const NOTIFICATION_EVENT = 'notification:new';

/**
 * Persists a notification and publishes it to the user's topic.
 * Never throws: a notification must not break the action that produced it.
 */
export async function notifyUser(userId: string, input: NotificationInput): Promise<NotificationDto | null> {
    try {
        const saved = await Notifications.create(String(userId), input);
        if (saved) WebSocketService.publish(`user:${userId}`, NOTIFICATION_EVENT, saved);
        return saved;
    } catch (err: any) {
        console.error(`[notify] could not notify ${userId}:`, err?.message || err);
        return null;
    }
}
