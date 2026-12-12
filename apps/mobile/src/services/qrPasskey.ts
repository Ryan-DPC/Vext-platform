import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const META_KEY = 'vext_mobile_qr_passkey_meta';
const SECRET_KEY = 'vext_mobile_qr_passkey_secret';
// Biometric-protected items need their own keychain service, apart from the plain items.
const SECRET_SERVICE = 'vext.qr-passkey';

export interface QrPasskeyMeta {
  keyId: string;
  userId: string;
  serverUrl: string;
}

export class QrPasskeyCancelledError extends Error {
  constructor() {
    super('Biometric authentication was cancelled.');
    Object.setPrototypeOf(this, QrPasskeyCancelledError.prototype);
    this.name = 'QrPasskeyCancelledError';
  }
}

/**
 * Passkey used to approve a desktop QR sign-in: a server-issued secret kept in the keychain /
 * keystore behind Face ID or fingerprint. Reading it requires the device owner's biometrics,
 * and the OS invalidates it if the enrolled biometrics change.
 */
export const qrPasskey = {
  isSupported(): boolean {
    if (Platform.OS === 'web') return false;
    try {
      return SecureStore.canUseBiometricAuthentication();
    } catch {
      return false;
    }
  },

  async getEnrollment(userId: string, serverUrl: string): Promise<QrPasskeyMeta | null> {
    if (Platform.OS === 'web') return null;
    try {
      const raw = await SecureStore.getItemAsync(META_KEY);
      if (!raw) return null;
      const meta = JSON.parse(raw) as Partial<QrPasskeyMeta>;
      if (!meta.keyId || meta.userId !== userId || meta.serverUrl !== serverUrl) return null;
      return { keyId: meta.keyId, userId: meta.userId, serverUrl: meta.serverUrl };
    } catch {
      return null;
    }
  },

  async save(meta: QrPasskeyMeta, keySecret: string, prompt: string): Promise<void> {
    await this.clear();
    try {
      await SecureStore.setItemAsync(SECRET_KEY, keySecret, {
        keychainService: SECRET_SERVICE,
        requireAuthentication: true,
        authenticationPrompt: prompt,
        keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY
      });
    } catch {
      throw new QrPasskeyCancelledError();
    }
    await SecureStore.setItemAsync(META_KEY, JSON.stringify(meta));
  },

  /** Prompts for Face ID / fingerprint and returns the secret, or null if the key was invalidated. */
  async unlockSecret(prompt: string): Promise<string | null> {
    let secret: string | null;
    try {
      secret = await SecureStore.getItemAsync(SECRET_KEY, {
        keychainService: SECRET_SERVICE,
        requireAuthentication: true,
        authenticationPrompt: prompt
      });
    } catch {
      throw new QrPasskeyCancelledError();
    }
    if (!secret) {
      await this.clear();
    }
    return secret;
  },

  async clear(): Promise<void> {
    if (Platform.OS === 'web') return;
    await SecureStore.deleteItemAsync(META_KEY).catch(() => undefined);
    await SecureStore.deleteItemAsync(SECRET_KEY, { keychainService: SECRET_SERVICE }).catch(() => undefined);
  }
};
