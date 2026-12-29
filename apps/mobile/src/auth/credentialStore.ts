import * as SecureStore from 'expo-secure-store';

export type StoredCredential =
  | { status: 'none' }
  | { status: 'ok'; token: string }
  /** The person dismissed the Face ID / fingerprint prompt: stay locked, keep the credential. */
  | { status: 'cancelled' }
  /** The key is gone (biometrics changed, OS reset) or unreadable: sign in again. */
  | { status: 'invalidated' }
  /** Secure storage could not say whether the device is signed out: restore nothing, keep everything, retry. */
  | { status: 'unavailable' };

export interface CredentialStore {
  read(): Promise<StoredCredential>;
  /** Throws when the write fails; the caller then requires sign-in. */
  write(token: string, biometric: boolean): Promise<void>;
  /**
   * Record the device as signed out, then delete the credential. Rejects only when neither happened: a relaunch
   * could then restore the account. While the signed-out marker is set, read() never returns a credential.
   */
  clear(): Promise<void>;
  biometricEnabled(): Promise<boolean>;
}

const REFRESH_KEY = 'ctc.refresh';
const BIOMETRIC_KEY = 'ctc.biometric';
/** '1' after sign-out until the next successful sign-in write; stops a credential that failed to delete from restoring. */
const SIGNED_OUT_KEY = 'ctc.signedOut';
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
    // Fail closed: a credential is only ever restored after the sign-out marker was read and is not set.
    let signedOut: boolean;
    try {
      signedOut = (await SecureStore.getItemAsync(SIGNED_OUT_KEY, base)) === '1';
    } catch {
      return { status: 'unavailable' };
    }
    if (signedOut) {
      // A credential left behind by a failed delete is never restored; try the delete again.
      await this.clear().catch(() => undefined);
      return { status: 'none' };
    }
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
    // Only now is the device signed in again; if this fails the caller requires sign-in (fail closed).
    await SecureStore.setItemAsync(SIGNED_OUT_KEY, '0', base);
  },
  async clear() {
    const marked = await SecureStore.setItemAsync(SIGNED_OUT_KEY, '1', base).then(() => true, () => false);
    const biometric = await this.biometricEnabled();
    const deleted = await SecureStore.deleteItemAsync(REFRESH_KEY, biometric ? gated : base).then(() => true, () => false);
    await SecureStore.deleteItemAsync(BIOMETRIC_KEY, base).catch(() => undefined);
    if (!marked && !deleted) throw new Error('The sign-in could not be removed from this device.');
  },
  async biometricEnabled() {
    try { return (await SecureStore.getItemAsync(BIOMETRIC_KEY, base)) === '1'; } catch { return false; }
  },
};
