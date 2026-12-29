import { ApiError } from '../api/errors';
import type { CredentialStore } from './credentialStore';

export interface TokenPair { accessToken: string; refreshToken: string }

export type SignedOutReason = 'signed-out' | 'expired' | 'storage';

export interface SessionDeps {
  store: CredentialStore;
  /** POST a refresh-proof route with the refresh token as the only Bearer and no body. */
  postRefreshProof(path: '/api/auth/mobile/refresh' | '/api/auth/mobile/logout', refreshToken: string): Promise<unknown>;
  onSignedOut(reason: SignedOutReason): void;
  now?: () => number;
  /** How long sign-out waits for an in-flight rotation, and for the logout call. */
  signOutWaitMs?: number;
}

export type RestoreResult = 'signed-in' | 'none' | 'locked' | 'offline';

/** Seconds of headroom before access-token expiry at which we refresh ahead of time. */
const EXPIRY_SKEW_SECONDS = 60;

export function accessTokenExpiry(token: string): number | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const json = JSON.parse(globalThis.atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return typeof json.exp === 'number' ? json.exp : null;
  } catch {
    return null;
  }
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * The Expo session (plan Phase 1, step 2). Access token in memory only; refresh credential in SecureStore,
 * biometric-gated when the person opts in. One rotation at a time: every caller waits on the same
 * promise, which resolves only after the replacement credential is persisted. A transient failure keeps
 * the session; a refused credential or a failed secure write signs out locally. Never loops.
 */
export class Session {
  private access: string | null = null;
  private refresh: string | null = null;
  private biometric = false;
  private rotation: Promise<string | null> | null = null;
  private closing = false;
  private readonly now: () => number;

  constructor(private readonly deps: SessionDeps) {
    this.now = deps.now ?? Date.now;
  }

  get signedIn(): boolean {
    return this.refresh !== null;
  }

  get biometricEnabled(): boolean {
    return this.biometric;
  }

  /** After login or MFA. Persist first: no session is reported until the credential is stored. */
  async establish(pair: TokenPair, biometric: boolean): Promise<void> {
    await this.deps.store.write(pair.refreshToken, biometric);
    this.closing = false;
    this.biometric = biometric;
    this.refresh = pair.refreshToken;
    this.access = pair.accessToken;
  }

  /** Launch: unlock the stored credential (may prompt for biometrics) and rotate through Phase 0A. */
  async restore(): Promise<RestoreResult> {
    this.closing = false;
    this.biometric = await this.deps.store.biometricEnabled();
    const stored = await this.deps.store.read();
    if (stored.status === 'cancelled') return 'locked';
    if (stored.status !== 'ok') {
      if (stored.status === 'invalidated') await this.deps.store.clear();
      return 'none';
    }
    this.refresh = stored.token;
    const access = await this.rotate();
    if (access) return 'signed-in';
    return this.refresh ? 'offline' : 'none';
  }

  /**
   * Change biometric protection by rewriting the stored credential. If the new write fails, the
   * credential is put back under its previous protection; if that also fails, the device no longer
   * holds a usable credential, so sign out instead of appearing signed in until the next launch.
   */
  async setBiometric(enabled: boolean): Promise<void> {
    if (!this.refresh || enabled === this.biometric) return;
    try {
      await this.deps.store.write(this.refresh, enabled);
      this.biometric = enabled;
    } catch (error) {
      try {
        await this.deps.store.write(this.refresh, this.biometric);
      } catch {
        await this.dropLocal();
        this.deps.onSignedOut('storage');
      }
      throw error;
    }
  }

  /** Revoke a credential that was never stored (for example, an account this app cannot serve). */
  async revoke(refreshToken: string): Promise<void> {
    const wait = this.deps.signOutWaitMs ?? 3000;
    await Promise.race([
      this.deps.postRefreshProof('/api/auth/mobile/logout', refreshToken).catch(() => undefined),
      delay(wait),
    ]);
  }

  async accessToken(): Promise<string | null> {
    if (!this.refresh || this.closing) return null;
    const exp = this.access ? accessTokenExpiry(this.access) : null;
    if (this.access && (exp === null || exp - EXPIRY_SKEW_SECONDS > this.now() / 1000)) return this.access;
    return this.rotate();
  }

  async refreshAfterRejection(rejected: string): Promise<string | null> {
    // Another caller already rotated: use its token instead of rotating again.
    if (this.access && this.access !== rejected) return this.access;
    return this.rotate();
  }

  private rotate(): Promise<string | null> {
    if (this.closing || !this.refresh) return Promise.resolve(null);
    if (!this.rotation) {
      this.rotation = this.rotateOnce().finally(() => { this.rotation = null; });
    }
    return this.rotation;
  }

  private async rotateOnce(): Promise<string | null> {
    const presented = this.refresh!;
    let pair: TokenPair;
    try {
      pair = await this.refreshWithOneRetry(presented);
    } catch (error) {
      if (this.closing) return null;
      if (error instanceof ApiError && error.status === 401) {
        await this.dropLocal();
        this.deps.onSignedOut('expired');
      }
      // Network, 429 and 5xx (including MOBILE_AUTH_UNAVAILABLE) keep the session for a later try.
      return null;
    }
    if (this.closing) return null; // a late response after sign-out is ignored
    try {
      await this.deps.store.write(pair.refreshToken, this.biometric);
    } catch {
      await this.dropLocal();
      this.deps.onSignedOut('storage');
      return null;
    }
    this.refresh = pair.refreshToken;
    this.access = pair.accessToken;
    return this.access;
  }

  /**
   * A lost refresh response is recovered by presenting the same credential again: within the server's
   * 45-second window it returns the identical pair instead of rotating twice.
   */
  private async refreshWithOneRetry(presented: string): Promise<TokenPair> {
    try {
      return asPair(await this.deps.postRefreshProof('/api/auth/mobile/refresh', presented));
    } catch (error) {
      if (!(error instanceof ApiError) || !error.isNetwork || this.closing) throw error;
      return asPair(await this.deps.postRefreshProof('/api/auth/mobile/refresh', presented));
    }
  }

  /**
   * Sign-out: stop new work, wait (bounded) for an in-flight rotation, revoke with the latest
   * credential, and always clear locally. Returns whether the server confirmed revocation.
   */
  async signOut(): Promise<{ remoteConfirmed: boolean }> {
    this.closing = true;
    const wait = this.deps.signOutWaitMs ?? 3000;
    if (this.rotation) await Promise.race([this.rotation.catch(() => null), delay(wait)]);
    const latest = this.refresh;
    let remoteConfirmed = false;
    if (latest) {
      remoteConfirmed = await Promise.race([
        this.deps.postRefreshProof('/api/auth/mobile/logout', latest).then(() => true, () => false),
        delay(wait).then(() => false),
      ]);
    }
    await this.dropLocal();
    this.deps.onSignedOut('signed-out');
    return { remoteConfirmed };
  }

  /** Clear local credentials without contacting the server (account closed, credential refused). */
  async dropLocal(): Promise<void> {
    this.access = null;
    this.refresh = null;
    this.biometric = false;
    await this.deps.store.clear().catch(() => undefined);
  }
}

function asPair(data: unknown): TokenPair {
  const pair = data as Partial<TokenPair> | null;
  if (!pair || typeof pair.accessToken !== 'string' || typeof pair.refreshToken !== 'string') {
    throw new ApiError('The server returned an unexpected sign-in response.', 500);
  }
  return { accessToken: pair.accessToken, refreshToken: pair.refreshToken };
}
