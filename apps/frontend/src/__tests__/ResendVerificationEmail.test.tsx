import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ResendVerificationEmail from '@/components/auth/ResendVerificationEmail';
import { api } from '@/lib/api/client';

jest.mock('@/lib/api/client', () => ({
  api: { requestVerificationEmail: jest.fn() },
}));

const request = api.requestVerificationEmail as jest.Mock;
const GENERIC = 'If your account requires verification, a verification email will be sent.';

afterEach(() => {
  jest.useRealTimers();
  request.mockReset();
});

test('sends to the given address, then counts down 60 seconds before allowing another', async () => {
  jest.useFakeTimers();
  request.mockResolvedValue({ message: GENERIC });
  render(<ResendVerificationEmail email="owner@example.com" />);
  expect(screen.queryByLabelText('Email address')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await waitFor(() => expect(screen.getByText(GENERIC)).toBeTruthy());
  expect(request).toHaveBeenCalledWith('owner@example.com');

  const button = screen.getByRole('button');
  expect(button.textContent).toBe('Resend available in 60s');
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button);
  expect(request).toHaveBeenCalledTimes(1);

  for (let i = 0; i < 60; i++) {
    await act(async () => { jest.advanceTimersByTime(1000); });
  }
  expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeTruthy();
});

test('without an address the user types one; empty input cannot be sent', async () => {
  request.mockResolvedValue({ message: GENERIC });
  render(<ResendVerificationEmail />);
  const button = screen.getByRole('button', { name: 'Resend verification email' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: '  typed@example.com ' } });
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledWith('typed@example.com'));
});

test('a rate limit is shown and does not start the countdown', async () => {
  request.mockRejectedValue(new Error('Too many requests. Please wait a few minutes and try again.'));
  render(<ResendVerificationEmail email="owner@example.com" />);
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));
  await waitFor(() => expect(screen.getByText('Too many requests. Please wait a few minutes and try again.')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeTruthy();
});
