import { act, fireEvent, render, screen } from '@testing-library/react-native';

const mockResend = jest.fn(async () => undefined);
jest.mock('../services', () => ({ api: { auth: { resendVerification: mockResend } } }));
jest.mock('expo-router', () => ({
  router: { replace: jest.fn() },
  useLocalSearchParams: () => ({ email: 'owner@example.com', reason: 'login' }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const CheckEmail = require('../../app/(auth)/check-email').default;

test('resends to the address that was refused, then counts down 60 seconds', async () => {
  jest.useFakeTimers();
  await render(<CheckEmail />);
  expect(screen.getByText(/Verify your email address before signing in/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Resend verification email' }));
  expect(mockResend).toHaveBeenCalledWith('owner@example.com');
  expect(screen.getByText('If your account requires verification, a verification email will be sent.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Resend available in 60s' })).toBeTruthy();
  for (let i = 0; i < 60; i++) await act(async () => { jest.advanceTimersByTime(1000); });
  expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeTruthy();
  jest.useRealTimers();
});
