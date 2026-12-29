import * as SecureStore from 'expo-secure-store';

export type StoredCredential =
  | { status: 'none' }
  | { status: 'ok'; token: string }
  /** The person dismissed the Face ID / fingerprint prompt: stay locked, keep the credential. */
  | { status: 'cancelled' }
  /** The key is gone (biometrics changed, OS reset) or unreadable: sign in again. */
  | { status: 'invalidated' };

export interface CredentialStore {
  read(): Promise<StoredCredential>;
  /** Throws when the write fails; the caller then requires sign-in. */
  write(token: string, biometric: boolean): Promise<void>;
  clear(): Promise<void>;
  biometricEnabled(): Promise<boolean>;
}

const REFRESH_KEY = 'ctc.refresh';
const BIOMETRIC_KEY = 'ctc.biometric';
const PROMPT = 'Unlock Contract to Cozy';

const base: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
// With biometrics on, the OS Keychain / Keystore gates the refresh credential itself
// (requireAuthentication), not only a screen in the app.
const gated: SecureStore.SecureStoreOptions = { ...base, requireAuthentication: true, authenticationPrompt: PROMPT };

/** Classify a SecureStore failure: a dismissed prompt keeps the credential, anything else needs sign-in. */
export function classifyReadFailure(error: unknown): 'cancelled' | 'invalidated' {
  const message = String((error as { message?: string })?.message ?? error);
  return /cancel|user ?canceled|authentication was canceled|ERR_SECURESTORE_AUTH_CANCELLED/i.test(message) ? 'cancelled' : 'invalidated';
}

export const secureCredentialStore: CredentialStore = {
  async read() {
    const biometric = await this.biometricEnabled();
    try {
      const token = await SecureStore.getItemAsync(REFRESH_KEY, biometric ? gated : base);
      return token ? { status: 'ok', token } : { status: 'none' };
    } catch (error) {
      return { status: classifyReadFailure(error) };
    }
  },
  async write(token, biometric) {
    // Changing the protection class means replacing the item, so delete first.
    const current = await this.biometricEnabled();
    if (current !== biometric) await SecureStore.deleteItemAsync(REFRESH_KEY, current ? gated : base).catch(() => undefined);
    await SecureStore.setItemAsync(REFRESH_KEY, token, biometric ? gated : base);
    await SecureStore.setItemAsync(BIOMETRIC_KEY, biometric ? '1' : '0', base);
  },
  async clear() {
    const biometric = await this.biometricEnabled();
    await SecureStore.deleteItemAsync(REFRESH_KEY, biometric ? gated : base).catch(() => undefined);
    await SecureStore.deleteItemAsync(BIOMETRIC_KEY, base).catch(() => undefined);
  },
  async biometricEnabled() {
    try { return (await SecureStore.getItemAsync(BIOMETRIC_KEY, base)) === '1'; } catch { return false; }
  },
};
