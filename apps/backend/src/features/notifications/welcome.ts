import type { NotificationInput } from '@vext/database';
import { notifyUser } from './notifications.service';

/**
 * First steps shown to a new account: the library (where the games are) and the
 * launcher integrations. Dedupe keys make them one-off per user.
 */
export const WELCOME_NOTIFICATIONS: NotificationInput[] = [
    {
        title: 'Bienvenue sur VEXT !',
        message: 'Retrouvez tous vos jeux dans la Bibliothèque.',
        type: 'info',
        actionUrl: '/library',
        dedupeKey: 'welcome:library'
    },
    {
        title: 'Connectez vos launchers',
        message: 'Ajoutez Steam et vos autres launchers dans Paramètres › Intégrations.',
        type: 'info',
        actionUrl: '/settings?tab=Integrations',
        dedupeKey: 'welcome:integrations'
    }
];

export async function sendWelcomeNotifications(
    userId: string,
    notify: typeof notifyUser = notifyUser
): Promise<void> {
    // Sequential so the library tip stays the most recent, i.e. on top of the list.
    for (const n of [...WELCOME_NOTIFICATIONS].reverse()) await notify(userId, n);
}
