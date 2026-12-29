import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LoginPage from '@/app/(auth)/login/page';

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace, push: jest.fn() };
let mockQuery = '';
const mockAuth = { user: null as null | { role: string }, login: jest.fn(), completeMfaChallenge: jest.fn(), completeMfaRecoveryChallenge: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter, useSearchParams: () => new URLSearchParams(mockQuery) }));
jest.mock('@/lib/auth/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('@/components/auth/AuthTemplate', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock('@/components/auth/ResendVerificationEmail', () => ({ __esModule: true, default: () => null }));

const target = '/dashboard/ask?propertyId=p1&sessionId=s1&executionId=e1';
const signedIn = (role: string) => ({ success: true, user: { role } });
const signIn = async () => {
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'a@b.co' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
};
beforeEach(() => { mockReplace.mockReset(); mockAuth.user = null; mockQuery = `returnUrl=${encodeURIComponent(target)}`; });

test('returns to the Ask link after a password sign-in', async () => {
  mockAuth.login.mockResolvedValue(signedIn('HOMEOWNER'));
  await signIn();
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(target));
});

test('returns to the Ask link after MFA', async () => {
  mockAuth.login.mockResolvedValue({ mfaRequired: true, mfaToken: 't' });
  mockAuth.completeMfaChallenge.mockResolvedValue(signedIn('HOMEOWNER'));
  await signIn();
  fireEvent.change(await screen.findByLabelText('Authenticator code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and continue' }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(target));
});

test('an already signed-in homeowner goes to the link; other roles and other addresses keep the default', async () => {
  mockAuth.user = { role: 'HOMEOWNER' };
  const { unmount } = render(<LoginPage />);
  expect(mockReplace).toHaveBeenLastCalledWith(target);
  unmount();
  mockAuth.user = { role: 'ADMIN' };
  render(<LoginPage />).unmount();
  expect(mockReplace).toHaveBeenLastCalledWith('/dashboard/admin');
  mockAuth.user = { role: 'HOMEOWNER' };
  mockQuery = 'returnUrl=https%3A%2F%2Fevil.test';
  render(<LoginPage />);
  expect(mockReplace).toHaveBeenLastCalledWith('/dashboard');
});
