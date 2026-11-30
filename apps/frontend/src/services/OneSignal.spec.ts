import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tauri-apps/plugin-notification', () => ({
    isPermissionGranted: vi.fn(),
    requestPermission: vi.fn(),
    sendNotification: vi.fn()
}));

import {
    isPermissionGranted,
    requestPermission,
    sendNotification
} from '@tauri-apps/plugin-notification';
import { OneSignal } from './OneSignal';

describe('OneSignal desktop notifications', () => {
    const originalHasFocus = document.hasFocus;

    beforeEach(() => {
        vi.clearAllMocks();
        (window as any).__TAURI_INTERNALS__ = {};
    });

    afterEach(() => {
        delete (window as any).__TAURI_INTERNALS__;
        document.hasFocus = originalHasFocus;
    });

    it('does not send notification when app is in foreground unless forced', async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.hasFocus = () => true;

        const sent = await OneSignal.sendDesktopNotification('Test', 'Hello');
        expect(sent).toBe(false);
        expect(sendNotification).not.toHaveBeenCalled();
    });

    it('sends Tauri notification when app is in background and permission is granted', async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        vi.mocked(isPermissionGranted).mockResolvedValue(true);

        const sent = await OneSignal.sendDesktopNotification('Nouveau message', 'Salut !');
        expect(sent).toBe(true);
        expect(sendNotification).toHaveBeenCalledWith({
            title: 'Nouveau message',
            body: 'Salut !'
        });
    });

    it('requests permission if not yet granted and sends when accepted', async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.hasFocus = () => false;
        vi.mocked(isPermissionGranted).mockResolvedValue(false);
        vi.mocked(requestPermission).mockResolvedValue('granted');

        const sent = await OneSignal.sendDesktopNotification('Invitation', 'Rejoins le lobby');
        expect(sent).toBe(true);
        expect(requestPermission).toHaveBeenCalledOnce();
        expect(sendNotification).toHaveBeenCalledWith({
            title: 'Invitation',
            body: 'Rejoins le lobby'
        });
    });

    it('returns false when permission is denied', async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        vi.mocked(isPermissionGranted).mockResolvedValue(false);
        vi.mocked(requestPermission).mockResolvedValue('denied');

        const sent = await OneSignal.sendDesktopNotification('Test', 'Denied');
        expect(sent).toBe(false);
        expect(sendNotification).not.toHaveBeenCalled();
    });
});
