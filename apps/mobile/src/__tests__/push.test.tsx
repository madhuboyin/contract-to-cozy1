import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../api/errors';
import { purgeAll } from '../state/purge';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null, setItemAsync: async (k: string, v: string) => { mockStore.set(k, v); }, deleteItemAsync: async (k: string) => { mockStore.delete(k); },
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
const { RefinanceAlerts } = require('../push/RefinanceAlerts');
const { pendingDestination } = require('../links/pendingDestination');
/* eslint-enable @typescript-eslint/no-require-imports */

const show = (node: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>{node}</QueryClientProvider>);
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };
const calls: string[] = [];
let consented = false;
beforeEach(() => {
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
