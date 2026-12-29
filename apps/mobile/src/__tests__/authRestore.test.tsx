import { render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ApiError } from '../api/errors';

const mockSession = { restore: jest.fn(), dropLocal: jest.fn(async () => undefined), establish: jest.fn(), revoke: jest.fn(async () => undefined), biometricEnabled: false };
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
