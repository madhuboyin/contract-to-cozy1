import { render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { ApiError } from '../api/errors';

const mockSession = { restore: jest.fn(), dropLocal: jest.fn(async () => true), establish: jest.fn(), revoke: jest.fn(async () => undefined), biometricEnabled: false };
const mockMe = jest.fn();
const mockLogin = jest.fn();
jest.mock('../services', () => ({ session: mockSession, api: { auth: { me: mockMe, login: mockLogin } }, onSignedOut: () => () => undefined }));
jest.mock('expo-local-authentication', () => ({ hasHardwareAsync: async () => false, isEnrolledAsync: async () => false }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AuthProvider, useAuth } = require('../auth/AuthProvider');

let auth: { signIn(e: string, p: string, b: boolean): Promise<unknown> };
function Phase() {
  const value = useAuth();
  auth = value;
  const { phase } = value;
  return <Text>{phase}</Text>;
}

beforeEach(() => {
  mockSession.restore.mockResolvedValue('signed-in');
  mockSession.dropLocal.mockClear();
});

test('a server error loading the account at launch is retryable and keeps the credential', async () => {
  mockMe.mockRejectedValueOnce(new ApiError('down', 503));
  await render(<AuthProvider><Phase /></AuthProvider>);
  await waitFor(() => expect(screen.getByText('offline')).toBeTruthy());
  expect(mockSession.dropLocal).not.toHaveBeenCalled();
});

test('a refused account at launch signs out and clears the stored credential', async () => {
  mockMe.mockRejectedValueOnce(new ApiError('revoked', 401, 'TOKEN_REVOKED'));
  await render(<AuthProvider><Phase /></AuthProvider>);
  await waitFor(() => expect(screen.getByText('signedOut')).toBeTruthy());
  expect(mockSession.dropLocal).toHaveBeenCalled();
});

test('an account this app cannot serve is revoked without its credential ever being stored', async () => {
  mockSession.restore.mockResolvedValue('none');
  mockLogin.mockResolvedValueOnce({
    user: { id: 'u', email: 'p@example.com', firstName: 'P', lastName: 'R', role: 'PROVIDER', emailVerified: true, status: 'ACTIVE' },
    accessToken: 'a', refreshToken: 'provider-refresh', sessionEstablished: true,
  });
  await render(<AuthProvider><Phase /></AuthProvider>);
  await waitFor(() => expect(screen.getByText('signedOut')).toBeTruthy());
  await expect(auth.signIn('p@example.com', 'pw', false)).rejects.toMatchObject({ code: 'UNSUPPORTED_ROLE' });
  expect(mockSession.revoke).toHaveBeenCalledWith('provider-refresh');
  expect(mockSession.establish).not.toHaveBeenCalled();
});

// ---- Phase 1 review: account status on foreground resume ----

const ACTIVE_ME = { id: 'u', email: 'h@example.com', firstName: 'H', lastName: 'O', role: 'HOMEOWNER', emailVerified: true, status: 'ACTIVE' };

async function signedInThenResume(error: unknown) {
  let onChange: ((state: string) => void) | undefined;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: (state: string) => void) => {
    onChange = handler;
    return { remove: () => undefined };
  }) as never);
  mockMe.mockResolvedValueOnce(ACTIVE_ME);
  await render(<AuthProvider><Phase /></AuthProvider>);
  await waitFor(() => expect(screen.getByText('signedIn')).toBeTruthy());
  mockMe.mockRejectedValueOnce(error);
  onChange!('active');
  spy.mockRestore();
}

for (const [label, error] of [
  ['suspended', new ApiError('no', 403, 'ACCOUNT_SUSPENDED')],
  ['deactivated', new ApiError('no', 403, 'ACCOUNT_INACTIVE')],
  ['revoked elsewhere', new ApiError('no', 401, 'TOKEN_REVOKED')],
] as const) {
  test(`an account ${label} elsewhere is signed out and purged on resume`, async () => {
    await signedInThenResume(error);
    await waitFor(() => expect(screen.getByText('signedOut')).toBeTruthy());
    expect(mockSession.dropLocal).toHaveBeenCalled();
  });
}

for (const [label, error] of [
  ['an outage', new ApiError('down', 503)],
  ['no connection', new ApiError('net', 'NETWORK')],
  ['a response from an earlier session', new ApiError('late', 0, 'SESSION_CHANGED')],
  ['an unrelated 403', new ApiError('no', 403, 'FORBIDDEN')],
] as const) {
  test(`${label} on resume keeps the session`, async () => {
    await signedInThenResume(error);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByText('signedIn')).toBeTruthy();
    expect(mockSession.dropLocal).not.toHaveBeenCalled();
  });
}
