import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { apiClient } from './api';

/** Payload `data` sent by the backend (packages/database/src/push.ts). */
export type PushData =
  | { type: 'chat'; userId: string; username: string }
  | { type: 'group'; groupId: string }
  | { type: 'friend-request' }
  | { type: 'friend-accepted' }
  | { type: 'new-login' };

// Conversation on screen ("friend:<id>" / "group:<id>"): its messages don't need a banner.
let activeConversation: string | null = null;
let registeredToken: string | null = null;

export function setActiveConversation(key: string | null) {
  activeConversation = key;
}

function conversationKey(data: Partial<PushData> | undefined): string | null {
  if (data?.type === 'chat' && 'userId' in data) return `friend:${data.userId}`;
  if (data?.type === 'group' && 'groupId' in data) return `group:${data.groupId}`;
  return null;
}

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data as Partial<PushData> | undefined;
    const key = conversationKey(data);
    const show = !(key && key === activeConversation);
    return {
      shouldShowBanner: show,
      shouldShowList: show,
      shouldPlaySound: show,
      shouldSetBadge: false
    };
  }
});

function projectId(): string | undefined {
  return (
    (Constants.expoConfig?.extra as any)?.eas?.projectId ??
    (Constants as any).easConfig?.projectId ??
    undefined
  );
}

/**
 * Asks for permission (once), gets the Expo push token and registers it with the backend.
 * Returns the token, or null when push isn't available (denied, no EAS project, simulator…).
 */
export async function registerForPushNotifications(locale: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'VEXT',
      importance: Notifications.AndroidImportance.HIGH
    });
  }

  let { status } = await Notifications.getPermissionsAsync();
  if (status === 'undetermined') {
    ({ status } = await Notifications.requestPermissionsAsync());
  }
  if (status !== 'granted') return null;

  const id = projectId();
  if (!id) {
    console.info('[VEXT Push] No EAS projectId in app config: run `eas init` to enable push notifications.');
    return null;
  }
  if (!Device.isDevice) {
    // Simulators can't always get an APNs token; try anyway but don't fail loudly.
    console.info('[VEXT Push] Running on a simulator: remote push may be unavailable.');
  }

  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await apiClient.registerPushToken(token, Platform.OS, locale);
    registeredToken = token;
    return token;
  } catch (err) {
    console.warn('[VEXT Push] Registration failed:', err);
    return null;
  }
}

/** Detaches this device from the account (call before clearing the auth token). */
export async function unregisterPushNotifications(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  if (!token) return;
  try {
    await apiClient.removePushToken(token);
  } catch {
    // Best effort: the server also drops tokens Expo reports as unregistered.
  }
}

/** Calls `onOpen` when the user taps a notification (including the one that launched the app). */
export function subscribeToNotificationTaps(onOpen: (data: Partial<PushData>) => void): () => void {
  let handledLaunch = false;
  void Notifications.getLastNotificationResponseAsync().then((response) => {
    if (handledLaunch || !response) return;
    handledLaunch = true;
    onOpen((response.notification.request.content.data || {}) as Partial<PushData>);
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
  });

  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    handledLaunch = true;
    onOpen((response.notification.request.content.data || {}) as Partial<PushData>);
  });
  return () => sub.remove();
}
