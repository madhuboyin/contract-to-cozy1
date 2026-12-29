import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '../api/errors';
import type { LoginResult, SessionUser } from '../api/types';
import { record } from '../observability/telemetry';
import { api, onSignedOut, session } from '../services';
import { purgeAll } from '../state/purge';
// Registers its sign-out purge even when no screen that uses it was opened.
import '../state/pendingOperations';
import { pendingDestination } from '../links/pendingDestination';

export type AuthPhase = 'loading' | 'locked' | 'offline' | 'unavailable' | 'signedOut' | 'signedIn';

export type SignInOutcome = { kind: 'done' } | { kind: 'mfa'; mfaToken: string } | { kind: 'unverified'; email: string };

interface AuthContextValue {
  phase: AuthPhase;
  user: SessionUser | null;
  /** Set when the last sign-out was not confirmed by the server (shown once on the login screen). */
  notice: string | null;
  biometricAvailable: boolean;
  biometricEnabled: boolean;
  signIn(email: string, password: string, useBiometric: boolean): Promise<SignInOutcome>;
  completeMfa(mfaToken: string, code: string, kind: 'totp' | 'recovery', useBiometric: boolean): Promise<void>;
  unlock(): Promise<void>;
  /** Confirm the session with the server (after a reconnect). 'retry': no answer; 'none': no usable session. */
  recheck(): Promise<'ok' | 'retry' | 'none'>;
  signOut(): Promise<void>;
  /** After account deactivation or deletion succeeded server-side: purge locally without calling logout. */
  closeLocally(): Promise<void>;
  setBiometric(enabled: boolean): Promise<void>;
  clearNotice(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const homeownerOnly = (user: SessionUser) => user.role === 'HOMEOWNER' && user.status === 'ACTIVE';

/**
 * The account can no longer use this session: revoked or expired elsewhere, suspended or deactivated. Anything
 * else (network, 5xx, 429, a response from an earlier session) keeps the current session.
 */
export const isTerminalAccountError = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === 401 || (error.status === 403 && (error.code === 'ACCOUNT_SUSPENDED' || error.code === 'ACCOUNT_INACTIVE')));

/** Shown when sign-out could neither delete the stored credential nor mark the device signed out. */
const LEFT_ON_DEVICE = 'We couldn’t remove your sign-in from this device’s secure storage. Sign in and out again, or reinstall the app, to remove it.';

/** No response, or a server-side failure: worth retrying, never a reason to sign out. */
export const isTransient = (error: unknown) =>
  error instanceof ApiError && (error.isNetwork || (typeof error.status === 'number' && error.status >= 500));

export function AuthProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<AuthPhase>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const finishSignedOut = useCallback(async (message: string | null) => {
    await purgeAll();
    setUser(null);
    setBiometricEnabled(false);
    setNotice(message);
    setPhase('signedOut');
  }, []);

  useEffect(() => onSignedOut(reason => {
    if (reason === 'expired') void finishSignedOut('Your session ended. Sign in again.');
    if (reason === 'storage') void finishSignedOut('Your sign-in could not be saved securely on this device. Sign in again.');
  }), [finishSignedOut]);

  const loadUser = useCallback(async () => {
    const me = await api.auth.me();
    if (!homeownerOnly(me)) {
      // Unsupported roles and closed accounts never see homeowner data.
      await session.dropLocal();
      await finishSignedOut(me.role !== 'HOMEOWNER'
        ? 'This app is for homeowners. Use the website for this account.'
        : 'This account is not active.');
      return false;
    }
    setUser(me);
    return true;
  }, [finishSignedOut]);

  const restore = useCallback(async () => {
    setPhase('loading');
    const result = await session.restore();
    setBiometricEnabled(session.biometricEnabled);
    if (result === 'locked') return setPhase('locked');
    if (result === 'offline') return setPhase('offline');
    if (result === 'unavailable') return setPhase('unavailable');
    if (result === 'none') return setPhase('signedOut');
    try {
      if (await loadUser()) setPhase('signedIn');
    } catch (error) {
      // An outage keeps the session for a retry; anything else ends it, credential included.
      if (isTransient(error)) return setPhase('offline');
      await session.dropLocal();
      await finishSignedOut('Your session ended. Sign in again.');
    }
  }, [loadUser, finishSignedOut]);

  // Asked again on return: Face ID or a fingerprint may have been set up, or been unavailable, since launch.
  const readBiometric = useCallback(async () => {
    const hardware = await LocalAuthentication.hasHardwareAsync().catch(() => false);
    const enrolled = hardware && (await LocalAuthentication.isEnrolledAsync().catch(() => false));
    setBiometricAvailable(Boolean(enrolled));
  }, []);
  useEffect(() => {
    void readBiometric();
    void restore();
  }, [readBiometric, restore]);

  const check = useCallback(async (): Promise<'ok' | 'retry' | 'none'> => {
    if (phaseRef.current === 'offline' || phaseRef.current === 'unavailable') { await restore(); return 'none'; }
    if (phaseRef.current !== 'signedIn') return 'none';
    try {
      return (await loadUser()) ? 'ok' : 'none';
    } catch (error) {
      // Suspended, deactivated or revoked elsewhere: purge and return to sign-in. Transient failures and
      // responses from an earlier session keep the current one.
      if (!isTerminalAccountError(error)) return 'retry';
      const cleared = await session.dropLocal();
      await finishSignedOut(cleared
        ? (error as ApiError).status === 401 ? 'Your session ended. Sign in again.' : 'This account is not active.'
        : LEFT_ON_DEVICE);
      return 'none';
    }
  }, [loadUser, restore, finishSignedOut]);
  // Reopening the app and the connection returning often come together: one check, and one unlock prompt.
  const checking = useRef<ReturnType<typeof check> | null>(null);
  const recheck = useCallback(() => (checking.current ??= check().finally(() => { checking.current = null; })), [check]);

  // Refresh account status on resume (plan Phase 1: verification and closure take effect without relaunch).
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state === 'active') { void readBiometric(); void recheck(); } });
    return () => sub.remove();
  }, [readBiometric, recheck]);

  const establish = useCallback(async (result: Extract<LoginResult, { user: SessionUser }>, useBiometric: boolean) => {
    if (!homeownerOnly(result.user)) {
      // Revoke the session the server just created without ever storing its credential.
      await session.revoke(result.refreshToken);
      throw new ApiError('This app is for homeowners. Use the website for this account.', 403, 'UNSUPPORTED_ROLE');
    }
    await session.establish(result, useBiometric && biometricAvailable);
    setBiometricEnabled(session.biometricEnabled);
    setUser(result.user);
    setNotice(null);
    setPhase('signedIn');
  }, [biometricAvailable]);

  const value = useMemo<AuthContextValue>(() => ({
    phase, user, notice, biometricAvailable, biometricEnabled,
    async signIn(email, password, useBiometric) {
      try {
        const result = await api.auth.login(email.trim(), password);
        if ('mfaRequired' in result) return { kind: 'mfa', mfaToken: result.mfaToken };
        await establish(result, useBiometric);
        return { kind: 'done' };
      } catch (error) {
        if (error instanceof ApiError) {
          record('auth_failure', { code: error.code ?? String(error.status), stage: 'login', correlationId: error.correlationId });
          if (error.code === 'EMAIL_NOT_VERIFIED') return { kind: 'unverified', email: email.trim() };
        }
        throw error;
      }
    },
    async completeMfa(mfaToken, code, kind, useBiometric) {
      try {
        const result = kind === 'totp' ? await api.auth.mfa(mfaToken, code) : await api.auth.mfaRecovery(mfaToken, code);
        if ('mfaRequired' in result) throw new ApiError('Unexpected response.', 500);
        await establish(result, useBiometric);
      } catch (error) {
        if (error instanceof ApiError) record('auth_failure', { code: error.code ?? String(error.status), stage: 'mfa', correlationId: error.correlationId });
        throw error;
      }
    },
    unlock: restore,
    recheck,
    async signOut() {
      // Chosen, so whatever was waiting to open goes too (the next person may not be the same one).
      pendingDestination.clear();
      const { remoteConfirmed, localCleared } = await session.signOut();
      record('sign_out', { outcome: remoteConfirmed ? 'confirmed' : 'unconfirmed' });
      await finishSignedOut(!localCleared ? LEFT_ON_DEVICE
        : remoteConfirmed ? null : 'You’re signed out on this device. We couldn’t confirm that with the server; it will expire on its own.');
    },
    async closeLocally() {
      pendingDestination.clear();
      const cleared = await session.dropLocal();
      await finishSignedOut(cleared ? null : LEFT_ON_DEVICE);
    },
    async setBiometric(enabled) {
      if (enabled) {
        const check = await LocalAuthentication.authenticateAsync({ promptMessage: 'Turn on Face ID / fingerprint unlock' });
        if (!check.success) return;
      }
      await session.setBiometric(enabled);
      setBiometricEnabled(session.biometricEnabled);
    },
    clearNotice: () => setNotice(null),
  }), [phase, user, notice, biometricAvailable, biometricEnabled, establish, restore, recheck, finishSignedOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
