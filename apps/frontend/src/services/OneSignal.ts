import {
    isPermissionGranted,
    requestPermission,
    sendNotification
} from '@tauri-apps/plugin-notification';

export interface DesktopNotificationOptions {
    /** Force sending even if the window is currently focused */
    force?: boolean;
}

function isTauriRuntime(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export class OneSignal {
    /**
     * Returns true when the application window is hidden or unfocused.
     */
    static isAppInBackground(): boolean {
        if (typeof document === 'undefined') return false;
        return document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus());
    }

    /**
     * Checks and requests OS notification permission when needed.
     */
    static async ensurePermission(): Promise<boolean> {
        try {
            if (isTauriRuntime()) {
                let granted = await isPermissionGranted();
                if (!granted) {
                    const permission = await requestPermission();
                    granted = permission === 'granted';
                }
                return granted;
            }

            if (typeof Notification === 'undefined') {
                return false;
            }
            if (Notification.permission === 'granted') {
                return true;
            }
            if (Notification.permission === 'denied') {
                return false;
            }
            const result = await Notification.requestPermission();
            return result === 'granted';
        } catch {
            return false;
        }
    }

    /**
     * Sends a desktop system notification when the app is in the background (unless forced).
     */
    static async sendDesktopNotification(
        title: string,
        body: string,
        options: DesktopNotificationOptions = {}
    ): Promise<boolean> {
        if (!options.force && !this.isAppInBackground()) {
            return false;
        }

        const granted = await this.ensurePermission();
        if (!granted) {
            return false;
        }

        try {
            if (isTauriRuntime()) {
                sendNotification({ title, body });
                return true;
            }

            if (typeof Notification !== 'undefined') {
                new Notification(title, { body });
                return true;
            }
            return false;
        } catch {
            return false;
        }
    }
}

export const OneSignalService = OneSignal;
