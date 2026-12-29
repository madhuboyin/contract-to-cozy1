import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { ApiError } from '../api/errors';
import { APP_VERSION } from '../config';
import { record } from '../observability/telemetry';
import { api } from '../services';
import { registerPurge } from '../state/purge';

/**
 * This phone's part in app notifications. Three separate things have to be on, and are shown separately:
 *  - the phone's own permission (only the person can change it, in the system prompt or Settings);
 *  - this device's registration, bound to the signed-in session, so signing out ends it on the server;
 *  - the account's consent, which covers every device.
 * Nothing is requested or registered until the person turns notifications on.
 *
 * What they chose is written down before the server is told and settled after it answers, so a step that fails or whose
 * answer is lost leaves "not confirmed" behind, never a registration this phone does not know about.
 */
export type Permission = 'granted' | 'denied' | 'undetermined';
export type Here =
  | 'off' | 'on'
  /** Turned on, but not every step (or the latest registration) is confirmed. */
  | 'starting'
  /** Turned off, but the server has not confirmed it. Never registered again; turning it off is what is retried. */
  | 'stopping'
  /** This phone's secure storage could not be read. */
  | 'unknown';

const KEY = 'ctc.push';
const CHANNEL = 'updates';
const TOKEN_MS = 15_000;
const platform = Platform.OS === 'ios' ? 'IOS' as const : 'ANDROID' as const;

export class PushUnavailable extends Error {
  constructor() { super('We couldn’t reach your phone’s notification service. Check your connection and try again.'); }
}

/** The latest registration attempt failed, so the server may still hold an earlier token. */
let failing = false;
/** The token last registered in this run. */
let registered: string | null = null;
/** Bumped at sign-out: a step still running then belongs to the previous person. */
let account = 0;
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
export function onPushChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The person who asked has signed out since. Nothing more is done for them, and it is not an error to show anyone. */
class SignedOut extends Error {}
/**
 * Taken when something is asked for, before any prompt or waiting in line. `owned()` is called right before every
 * request and write, which otherwise would run as whoever is signed in by then.
 */
type Owned = () => void;
function ownership(): Owned {
  const mine = account;
  return () => { if (mine !== account) throw new SignedOut(); };
}

/** One at a time, so a background registration can never land after the person turned notifications off. */
let tail: Promise<unknown> = Promise.resolve();
function exclusive(owned: Owned, step: () => Promise<void>): Promise<void> {
  const result = tail.then(() => { owned(); return step(); }).catch(error => { if (!(error instanceof SignedOut)) throw error; });
  tail = result.catch(() => undefined).then(changed);
  return result;
}

const asPermission = (status: Notifications.NotificationPermissionsStatus): Permission =>
  status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ? 'granted'
    : status.canAskAgain ? 'undetermined' : 'denied';

export const readPermission = async (): Promise<Permission> => asPermission(await Notifications.getPermissionsAsync());

async function requestPermission(): Promise<Permission> {
  // Android shows its prompt only once a channel exists.
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Updates', importance: Notifications.AndroidImportance.DEFAULT });
  return asPermission(await Notifications.requestPermissionsAsync());
}

/** The raw APNs or FCM token (never an Expo token). Fails on simulators, without push credentials, or with no answer. */
async function deviceToken(): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PushUnavailable()), TOKEN_MS); });
    const { data } = await Promise.race([Notifications.getDevicePushTokenAsync(), timeout]);
    if (typeof data === 'string' && data) return data;
  } catch { /* reported below */ } finally { clearTimeout(timer); }
  throw new PushUnavailable();
}

async function register(token: string, owned: Owned) {
  owned();
  await api.push.register({ token, platform, appVersion: APP_VERSION, ...(Application.applicationId ? { bundleId: Application.applicationId } : {}) });
  owned();
  registered = token;
  failing = false;
}

/** The current token, and the one registered earlier if the phone has replaced it (or will not give one now). */
async function unregister(owned: Owned) {
  const now = await deviceToken().catch(error => { if (!registered) throw error; return null; });
  for (const token of new Set([registered, now])) {
    if (!token) continue;
    owned();
    await api.push.unregister({ token, platform });
  }
  owned();
  registered = null;
  failing = false;
}

async function readChoice(accountId: string): Promise<Here> {
  let saved: string | null;
  try { saved = await SecureStore.getItemAsync(KEY); } catch { return 'unknown'; }
  const [owner, step] = (saved ?? '').split('|');
  if (owner !== accountId) return 'off';
  return step === 'starting' || step === 'stopping' ? step : 'on';
}
const writeChoice = (accountId: string, step?: 'starting' | 'stopping') => SecureStore.setItemAsync(KEY, step ? `${accountId}|${step}` : accountId);

export async function readHere(accountId: string): Promise<Here> {
  const choice = await readChoice(accountId);
  return choice === 'on' && failing ? 'starting' : choice;
}

/** The person turned notifications on: the system prompt, this device, then the account's consent. */
export async function turnOn(accountId: string): Promise<Permission> {
  const owned = ownership();
  const permission = await requestPermission();
  if (permission !== 'granted') return permission;
  await exclusive(owned, async () => {
    const token = await deviceToken();
    const before = await readChoice(accountId);
    owned();
    // Nothing is registered that this phone could not later show and turn off.
    await writeChoice(accountId, 'starting').catch(() => { throw new Error('Your phone couldn’t save this, so notifications weren’t turned on. Try again.'); });
    try {
      await register(token, owned);
    } catch (error) {
      owned();
      // Refused outright: there is no registration. Anything else may have reached the server.
      const refused = error instanceof ApiError && typeof error.status === 'number' && error.status >= 400 && error.status < 500;
      if (refused && before === 'off') await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
      throw error;
    }
    owned();
    await api.push.setConsent(true);
    owned();
    // If this write fails it stays "not confirmed", and `maintain` settles it.
    await writeChoice(accountId).catch(() => undefined);
  });
  return permission;
}

/** This device only. The account's consent and its other devices are left as they are. */
export function turnOffHere(accountId: string): Promise<void> {
  const owned = ownership();
  return exclusive(owned, async () => {
    // Unregistering goes ahead even when this cannot be saved.
    const saved = await writeChoice(accountId, 'stopping').then(() => true, () => false);
    await unregister(owned);
    owned();
    await SecureStore.deleteItemAsync(KEY).catch(() => {
      if (!saved) throw new Error('Notifications are off for now, but your phone couldn’t save that. Turn them off again later to be sure.');
    });
  });
}

/** Every device: the account's consent is withdrawn. */
export const turnOffEverywhere = () => api.push.setConsent(false);

/**
 * Brings the server back in line with what the person chose here: at launch, on return to the app, after a reconnect and
 * when the phone replaces its token. It finishes turning off, or registers again (a heartbeat when nothing changed).
 * Consent is only ever read. Failures are recorded and shown in settings as "not confirmed"; the next pass retries.
 */
export function maintain(accountId: string, token?: string): Promise<void> {
  const owned = ownership();
  return exclusive(owned, async () => {
    const choice = await readChoice(accountId);
    if (choice === 'off' || choice === 'unknown') return;
    try {
      if (choice === 'stopping') {
        await unregister(owned);
        owned();
        await SecureStore.deleteItemAsync(KEY);
        return;
      }
      if ((await readPermission()) !== 'granted') return;
      await register(token ?? (await deviceToken()), owned);
      if (choice !== 'starting') return;
      owned();
      const { granted } = await api.push.consent();
      owned();
      if (granted) await writeChoice(accountId);
    } catch (error) {
      owned();
      if (choice !== 'stopping') failing = true;
      record('push_registration_failure', {
        stage: choice, outcome: error instanceof PushUnavailable ? 'no_token' : 'failed',
        ...(error instanceof ApiError ? { status: error.status, code: error.code } : {}),
      });
    }
  });
}

// The server ends this device's registration with the session; the next person signs in with notifications off.
registerPurge(() => {
  account += 1;
  failing = false;
  registered = null;
  return SecureStore.deleteItemAsync(KEY);
});
