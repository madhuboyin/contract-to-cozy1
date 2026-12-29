import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { APP_VERSION } from '../config';
import { api } from '../services';
import { registerPurge } from '../state/purge';

/**
 * This phone's part in app notifications. Three separate things have to be on, and are shown separately:
 *  - the phone's own permission (only the person can change it, in the system prompt or Settings);
 *  - this device's registration, bound to the signed-in session, so signing out ends it on the server;
 *  - the account's consent, which covers every device.
 * Nothing is requested or registered until the person turns notifications on.
 */
export type Permission = 'granted' | 'denied' | 'undetermined';

const KEY = 'ctc.push';
const CHANNEL = 'updates';
const platform = Platform.OS === 'ios' ? 'IOS' as const : 'ANDROID' as const;

export class PushUnavailable extends Error {
  constructor() { super('Notifications aren’t available in this version of the app yet.'); }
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

/** The raw APNs or FCM token (never an Expo token). Fails on simulators and on builds without push credentials. */
async function deviceToken(): Promise<string> {
  try {
    const { data } = await Notifications.getDevicePushTokenAsync();
    if (typeof data === 'string' && data) return data;
  } catch { /* reported below */ }
  throw new PushUnavailable();
}

const register = (token: string) => api.push.register({
  token, platform, appVersion: APP_VERSION, ...(Application.applicationId ? { bundleId: Application.applicationId } : {}),
});

/** Whether this account turned notifications on, on this device. An unreadable store reads as "no". */
export const isOnHere = async (accountId: string) => (await SecureStore.getItemAsync(KEY).catch(() => null)) === accountId;

/** The person turned notifications on: the system prompt, this device, then the account's consent. */
export async function turnOn(accountId: string): Promise<Permission> {
  const permission = await requestPermission();
  if (permission !== 'granted') return permission;
  await register(await deviceToken());
  await api.push.setConsent(true);
  await SecureStore.setItemAsync(KEY, accountId);
  return permission;
}

/** This device only. The account's consent and its other devices are left as they are. */
export async function turnOffHere(): Promise<void> {
  await api.push.unregister({ token: await deviceToken(), platform });
  await SecureStore.deleteItemAsync(KEY);
}

/** Every device: the account's consent is withdrawn. */
export const turnOffEverywhere = () => api.push.setConsent(false);

/** After sign-in, launch or a new token: register again under the current session, only where it was turned on. */
export async function keepRegistered(accountId: string, token?: string): Promise<void> {
  if (!(await isOnHere(accountId)) || (await readPermission()) !== 'granted') return;
  await register(token ?? (await deviceToken()));
}

// The server ends this device's registration with the session; the next person signs in with notifications off.
registerPurge(() => SecureStore.deleteItemAsync(KEY));
