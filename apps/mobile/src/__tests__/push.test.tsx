import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../api/errors';
import { purgeAll } from '../state/purge';
import { runReconnect } from '../state/resume';
import { AppState } from 'react-native';

const mockStore = new Map<string, string>();
const mockFail = { write: 0, read: false };
const mockRecord = jest.fn();
jest.mock('../observability/telemetry', () => ({ record: (...a: unknown[]) => mockRecord(...a) }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => { if (mockFail.read) throw new Error('locked'); return mockStore.get(k) ?? null; },
  setItemAsync: async (k: string, v: string) => { if (mockFail.write && --mockFail.write === 0) throw new Error('full'); mockStore.set(k, v); }, deleteItemAsync: async (k: string) => { mockStore.delete(k); },
}));
jest.mock('expo-application', () => ({ applicationId: 'com.contracttocozy.app' }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));
const mockPermission = { granted: false, canAskAgain: true };
const mockRequest = jest.fn();
const mockToken = jest.fn();
let mockTap: (r: unknown) => void; let mockNewToken: (t: unknown) => void;
let mockLaunch: unknown = null;
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default', IosAuthorizationStatus: { PROVISIONAL: 3 }, AndroidImportance: { DEFAULT: 5 },
  setNotificationHandler: () => undefined, getPermissionsAsync: async () => mockPermission, requestPermissionsAsync: () => mockRequest(), getDevicePushTokenAsync: () => mockToken(),
  addNotificationResponseReceivedListener: (l: typeof mockTap) => { mockTap = l; return { remove: () => undefined }; }, getLastNotificationResponse: () => mockLaunch, clearLastNotificationResponse: () => { mockLaunch = null; },
  addPushTokenListener: (l: typeof mockNewToken) => { mockNewToken = l; return { remove: () => undefined }; },
}));
let mockAuth: { phase: string; user: { id: string } | null };
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
const mockPush = { register: jest.fn(), unregister: jest.fn(), consent: jest.fn(), setConsent: jest.fn(), refinance: jest.fn(), setRefinance: jest.fn() };
jest.mock('../services', () => ({ api: { push: mockPush } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { PushBridge } = require('../push/PushBridge');
const { PushSettings } = require('../push/PushSettings');
const { maintain, readHere, turnOffHere, turnOn } = require('../push/devicePush');
const { RefinanceAlerts } = require('../push/RefinanceAlerts');
const { pendingDestination } = require('../links/pendingDestination');
/* eslint-enable @typescript-eslint/no-require-imports */

const show = (node: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>{node}</QueryClientProvider>);
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };
const calls: string[] = [];
let consented = false;
beforeEach(async () => {
  await purgeAll();
  Object.assign(mockFail, { write: 0, read: false }); mockRecord.mockReset();
  mockStore.clear(); calls.length = 0; consented = false; mockLaunch = null;
  Object.assign(mockPermission, { granted: false, canAskAgain: true });
  mockAuth = { phase: 'signedIn', user: { id: 'u1' } };
  for (const fn of [...Object.values(mockPush), mockRequest, mockToken]) fn.mockReset();
  mockRequest.mockImplementation(async () => { calls.push('prompt'); Object.assign(mockPermission, { granted: true }); return mockPermission; });
  mockToken.mockResolvedValue({ type: 'ios', data: 'a'.repeat(64) });
  mockPush.register.mockImplementation(async () => { calls.push('device'); });
  mockPush.setConsent.mockImplementation(async (g: boolean) => { calls.push('consent ' + g); consented = g; });
  mockPush.consent.mockImplementation(async () => ({ granted: consented }));
});

test('nothing is asked or registered until the person turns it on; then prompt, device, consent', async () => {
  await show(<><PushBridge /><PushSettings accountId="u1" /></>);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on app notifications' })).toBeTruthy());
  expect(calls).toEqual([]);
  await press('Turn on app notifications');
  await waitFor(() => expect(screen.getByText('App notifications are on for this device.')).toBeTruthy());
  expect(calls).toEqual(['prompt', 'device', 'consent true']);
  expect(mockPush.register).toHaveBeenCalledWith(expect.objectContaining({ platform: 'IOS', token: 'a'.repeat(64), bundleId: 'com.contracttocozy.app' }));
});

test('an account setting that did not load can be tried again in place', async () => {
  mockPush.consent.mockRejectedValueOnce(new Error('down'));
  await show(<PushSettings accountId="u1" />);
  await waitFor(() => screen.getByText('We couldn’t load your account’s notification setting.'));
  let answer!: (v: unknown) => void;
  mockPush.consent.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  await press('Try again');
  // Nothing on the screen goes away while it loads again.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled());
  expect(screen.getByText('We couldn’t load your account’s notification setting.')).toBeTruthy();
  expect(screen.getByText(/Your account’s choice covers/)).toBeTruthy();
  await act(async () => { answer({ granted: false }); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on app notifications' })).toBeTruthy());
  expect(screen.queryByText('We couldn’t load your account’s notification setting.')).toBeNull();
});

test('refinance alerts that did not load can be tried again in place', async () => {
  mockPush.refinance.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ enabled: false });
  await show(<RefinanceAlerts propertyId="A" homeName="Lake house" />);
  await waitFor(() => screen.getByText('We couldn’t load app alerts for refinancing.'));
  await press('Try again');
  await waitFor(() => expect(screen.getByLabelText('Refinance alerts in the app for Lake house')).toBeTruthy());
});

test('a refusal registers nothing, grants nothing and points to Settings', async () => {
  mockRequest.mockImplementation(async () => Object.assign(mockPermission, { granted: false, canAskAgain: false }));
  await show(<PushSettings accountId="u1" />);
  await waitFor(() => screen.getByRole('button', { name: 'Turn on app notifications' }));
  await press('Turn on app notifications');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open phone settings' })).toBeTruthy());
  expect(calls).toEqual([]);
});

test('this device and every device are turned off separately', async () => {
  mockStore.set('ctc.push', 'u1'); consented = true; mockPermission.granted = true;
  await show(<PushSettings accountId="u1" />);
  await waitFor(() => screen.getByRole('button', { name: 'Turn off on this device' }));
  await press('Turn off on this device');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn off on this device' })).toBeNull());
  expect(mockPush.unregister).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([]);
  await press('Turn off on all my devices');
  expect(calls).toEqual(['consent false']);
});

test('the device registers again at launch and with a new token, only for the account that turned it on', async () => {
  mockStore.set('ctc.push', 'u1'); mockPermission.granted = true;
  await show(<PushBridge />);
  await waitFor(() => expect(mockPush.register).toHaveBeenCalledTimes(1));
  await act(async () => { mockNewToken({ type: 'ios', data: 'b'.repeat(64) }); });
  expect(mockPush.register).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'b'.repeat(64) }));
  mockAuth = { phase: 'signedIn', user: { id: 'u2' } };
  await show(<PushBridge />);
  expect(mockPush.register).toHaveBeenCalledTimes(2);
  await purgeAll();
  expect(mockStore.has('ctc.push')).toBe(false);
});

test('a launch tap reported by both paths waits once, even while signed out', async () => {
  mockAuth = { phase: 'signedOut', user: null };
  const response = { actionIdentifier: 'default', notification: { date: 1, request: { identifier: 'r1', content: {}, trigger: { payload: { destination: { v: 1, kind: 'ASK_HOME', propertyId: null, notificationId: 'n' } } } } } };
  mockLaunch = response;
  await show(<PushBridge />);
  const { id, destination } = pendingDestination.current();
  expect(destination).toEqual({ kind: 'notification', propertyId: null, notificationId: 'n' });
  await act(async () => { mockTap(response); });
  expect(pendingDestination.current().id).toBe(id);
  expect(mockLaunch).toBeNull();
});

test('refinance alerts are their own choice, and say what is missing', async () => {
  mockPush.refinance.mockResolvedValue({ enabled: false });
  mockPush.setRefinance.mockRejectedValueOnce(new ApiError('Turn on Ask Cozy notifications first.', 409, 'NATIVE_PUSH_CONSENT_REQUIRED')).mockResolvedValueOnce({ enabled: true });
  await show(<RefinanceAlerts propertyId="A" homeName="Lake house" />);
  const name = 'Refinance alerts in the app for Lake house';
  await waitFor(() => screen.getByLabelText(name));
  await fireEvent(screen.getByLabelText(name), 'valueChange', true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Set up app notifications' })).toBeTruthy());
  expect(screen.getByLabelText(name).props.value).toBe(false);
  await fireEvent(screen.getByLabelText(name), 'valueChange', true);
  await waitFor(() => expect(screen.getByLabelText(name).props.value).toBe(true));
  expect(mockPush.setRefinance).toHaveBeenLastCalledWith('A', true);
});

const settings = async () => { const v = await show(<PushSettings accountId="u1" />); await waitFor(() => screen.getByText(/Your account’s choice covers/)); return v; };
const has = (name: string) => !!screen.queryByRole('button', { name });

test('a phone that can’t save the choice registers nothing', async () => {
  mockFail.write = 1;
  await settings();
  await press('Turn on app notifications');
  await waitFor(() => expect(screen.getByText(/notifications weren’t turned on/)).toBeTruthy());
  expect(calls).toEqual(['prompt']);
});

test('everything succeeded but the last save: shown as not confirmed, can be turned off, and settles by itself', async () => {
  mockFail.write = 2;
  await settings();
  await press('Turn on app notifications');
  await waitFor(() => expect(screen.getByText(/couldn’t confirm notifications/)).toBeTruthy());
  expect(has('Turn off on this device')).toBe(true);
  await act(() => maintain('u1'));
  await waitFor(() => expect(screen.getByText('App notifications are on for this device.')).toBeTruthy());
  expect(calls).toEqual(['prompt', 'device', 'consent true', 'device']);
});

test('consent already given elsewhere, and this request fails: never shown as off, and consent is never revoked', async () => {
  consented = true;
  mockPush.setConsent.mockRejectedValueOnce(new ApiError('down', 503));
  await settings();
  await press('Turn on app notifications');
  await waitFor(() => expect(has('Finish turning on')).toBe(true));
  await press('Turn off on this device');
  await waitFor(() => expect(has('Turn off on this device')).toBe(false));
  expect(mockPush.unregister).toHaveBeenCalledTimes(1);
  expect(mockPush.setConsent.mock.calls).toEqual([[true]]);
  expect(consented).toBe(true);
});

test('settling a half-finished turn-on never grants consent', async () => {
  mockStore.set('ctc.push', 'u1|starting'); mockPermission.granted = true;
  await maintain('u1');
  expect(calls).toEqual(['device']);
  expect(mockStore.get('ctc.push')).toBe('u1|starting');
});

test('a refused registration leaves it off; a lost answer does not', async () => {
  mockPush.register.mockRejectedValueOnce(new ApiError('no', 409, 'NATIVE_TRANSPORT_UNAVAILABLE')).mockRejectedValueOnce(new ApiError('net', 'NETWORK'));
  await expect(turnOn('u1')).rejects.toThrow();
  expect(await readHere('u1')).toBe('off');
  await expect(turnOn('u1')).rejects.toThrow();
  expect(await readHere('u1')).toBe('starting');
});

test('a turn-off that isn’t confirmed is finished later, never undone', async () => {
  mockStore.set('ctc.push', 'u1'); consented = true; mockPermission.granted = true;
  mockPush.unregister.mockRejectedValueOnce(new ApiError('net', 'NETWORK'));
  await settings();
  await press('Turn off on this device');
  await waitFor(() => expect(screen.getByText(/couldn’t confirm that notifications are off/)).toBeTruthy());
  await maintain('u1');
  expect(mockPush.unregister).toHaveBeenCalledTimes(2);
  expect(mockPush.register).not.toHaveBeenCalled();
  expect(await readHere('u1')).toBe('off');
});

test('this device can be turned off when the phone’s storage or the account’s setting can’t be read', async () => {
  mockFail.read = true; mockPermission.granted = true;
  mockPush.consent.mockRejectedValue(new ApiError('down', 503));
  await settings();
  await press('Turn off on this device');
  await waitFor(() => expect(mockPush.unregister).toHaveBeenCalledTimes(1));
  expect(mockPush.setConsent).not.toHaveBeenCalled();
});

test('a token replaced during an outage is registered on return and on reconnect; the gap is shown and recorded', async () => {
  let resume!: (s: string) => void;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, l: typeof resume) => { resume = l; return { remove: () => undefined }; }) as never);
  mockStore.set('ctc.push', 'u1'); mockPermission.granted = true;
  await show(<PushBridge />);
  await waitFor(() => expect(mockPush.register).toHaveBeenCalledTimes(1));
  const fresh = 'c'.repeat(64);
  mockToken.mockResolvedValue({ type: 'ios', data: fresh });
  mockPush.register.mockRejectedValueOnce(new ApiError('net', 'NETWORK'));
  await act(async () => { mockNewToken({ type: 'ios', data: fresh }); });
  expect(await readHere('u1')).toBe('starting');
  expect(mockRecord).toHaveBeenCalledWith('push_registration_failure', { stage: 'on', outcome: 'failed', status: 'NETWORK', code: null });
  expect(JSON.stringify(mockRecord.mock.calls)).not.toContain(fresh);
  await act(async () => { resume('active'); });
  expect(mockPush.register).toHaveBeenLastCalledWith(expect.objectContaining({ token: fresh }));
  expect(await readHere('u1')).toBe('on');
  await act(async () => { await runReconnect(() => true); });
  await waitFor(() => expect(mockPush.register).toHaveBeenCalledTimes(4));
  expect(mockPush.setConsent).not.toHaveBeenCalled();
  spy.mockRestore();
});

test('signing out while a registration waits for its token registers nothing afterwards', async () => {
  mockStore.set('ctc.push', 'u1'); mockPermission.granted = true;
  let token!: (t: unknown) => void;
  mockToken.mockReturnValueOnce(new Promise(r => { token = r; }));
  const running = maintain('u1');
  await act(async () => { await new Promise(r => setTimeout(r, 5)); });
  await purgeAll();
  token({ data: 'x' });
  await running;
  expect(mockPush.register).not.toHaveBeenCalled();
});

describe('an account change never lets the previous person’s request run as the next one', () => {
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 5)); });
  const held = <T,>() => { let give!: (v: T) => void; const promise = new Promise<T>(r => { give = r; }); return { promise, give }; };
  /** A signs out and B, who has notifications on here, signs in. */
  const switchToB = async () => { await purgeAll(); mockStore.set('ctc.push', 'u2'); };
  const untouched = () => {
    expect(mockPush.register).not.toHaveBeenCalled();
    expect(mockPush.unregister).not.toHaveBeenCalled();
    expect(mockPush.setConsent).not.toHaveBeenCalled();
    expect(mockStore.get('ctc.push')).toBe('u2');
  };

  for (const [label, request] of [
    ['turning on', () => turnOn('u1')], ['turning off', () => turnOffHere('u1')], ['upkeep', () => maintain('u1')],
  ] as const) {
    test(`${label}, still waiting in line`, async () => {
      mockStore.set('ctc.push', 'u1'); mockPermission.granted = true;
      const token = held<unknown>();
      mockToken.mockReturnValueOnce(token.promise);
      const running = maintain('u1');
      await settle();
      const queued = request();
      await settle();
      await switchToB();
      token.give({ data: 'x' });
      await Promise.all([running, queued]);
      untouched();
      // B's own requests still go through.
      await maintain('u2');
      expect(mockPush.register).toHaveBeenCalledTimes(1);
    });
  }

  test('turning on, while the permission prompt is open', async () => {
    const answer = held<unknown>();
    mockRequest.mockReturnValueOnce(answer.promise);
    const turning = turnOn('u1');
    await switchToB();
    answer.give({ granted: true });
    await turning;
    untouched();
  });

  test('turning on, while waiting for the phone’s token', async () => {
    const token = held<unknown>();
    mockToken.mockReturnValueOnce(token.promise);
    const turning = turnOn('u1');
    await settle();
    await switchToB();
    token.give({ data: 'x' });
    await turning;
    untouched();
  });

  test('turning on, while its registration is on the way: no consent, and nothing remembered for the next person', async () => {
    const reply = held<void>();
    mockPush.register.mockReturnValueOnce(reply.promise);
    const turning = turnOn('u1');
    await settle();
    expect(mockPush.register).toHaveBeenCalledTimes(1);
    await switchToB();
    reply.give();
    await turning;
    expect(mockPush.setConsent).not.toHaveBeenCalled();
    expect(mockStore.get('ctc.push')).toBe('u2');
    mockToken.mockResolvedValue({ data: 'b-token' });
    await turnOffHere('u2');
    expect(mockPush.unregister.mock.calls.map(([d]: [{ token: string }]) => d.token)).toEqual(['b-token']);
  });

  test('turning off, while waiting for the token or the first removal', async () => {
    mockStore.set('ctc.push', 'u1');
    const token = held<unknown>();
    mockToken.mockReturnValueOnce(token.promise);
    const turning = turnOffHere('u1');
    await settle();
    await switchToB();
    token.give({ data: 'x' });
    await turning;
    untouched();
    const reply = held<void>();
    mockStore.set('ctc.push', 'u1');
    mockPush.unregister.mockReturnValueOnce(reply.promise);
    const second = turnOffHere('u1');
    await settle();
    await switchToB();
    reply.give();
    await second;
    expect(mockStore.get('ctc.push')).toBe('u2');
  });

  test('upkeep, while consent is being read, or when it fails after the change', async () => {
    mockStore.set('ctc.push', 'u1|starting'); mockPermission.granted = true;
    const consent = held<{ granted: boolean }>();
    mockPush.consent.mockReturnValueOnce(consent.promise);
    const running = maintain('u1');
    await settle();
    await switchToB();
    consent.give({ granted: true });
    await running;
    expect(mockStore.get('ctc.push')).toBe('u2');
    let fail!: (e: unknown) => void;
    mockStore.set('ctc.push', 'u1');
    mockPush.register.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const failing = maintain('u1');
    await settle();
    await switchToB();
    fail(new ApiError('changed', 0, 'SESSION_CHANGED'));
    await failing;
    expect(await readHere('u2')).toBe('on');
    expect(mockRecord).not.toHaveBeenCalled();
  });
});
