import { Notifications, type NotificationDto, type NotificationInput } from '@vext/database';
import { relayToUsers } from '../../services/wsRelay';
import { logger } from '../../utils/logger';

/** WebSocket event carrying a freshly persisted notification to the user's clients. */
export const NOTIFICATION_EVENT = 'notification:new';

export interface NotificationDeps {
    create: (userId: string, input: NotificationInput) => Promise<NotificationDto | null>;
    relay: (userIds: string[], type: string, data: unknown) => Promise<boolean>;
}

const defaultDeps: NotificationDeps = {
    create: (userId, input) => Notifications.create(userId, input),
    relay: relayToUsers
};

/**
 * Persists a notification and pushes it live to the user's connected clients.
 * Never throws: a notification must not break the action that produced it.
 */
export async function notifyUser(
    userId: string,
    input: NotificationInput,
    deps: NotificationDeps = defaultDeps
): Promise<NotificationDto | null> {
    try {
        const saved = await deps.create(String(userId), input);
        if (saved) await deps.relay([String(userId)], NOTIFICATION_EVENT, saved);
        return saved;
    } catch (err: any) {
        logger.warn(`[notifications] could not notify ${userId}: ${err?.message || err}`);
        return null;
    }
}
