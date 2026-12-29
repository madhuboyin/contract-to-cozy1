'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';

const COOLDOWN_SECONDS = 60;

interface ResendVerificationEmailProps {
  /** The address to resend to. When absent, the user types it. */
  email?: string;
  className?: string;
}

/**
 * "Resend verification email" for an account that cannot sign in until it is verified.
 * Uses the public resend, which answers the same way for every account, and counts down
 * 60 seconds after each request (matching the server-side cooldown).
 */
export default function ResendVerificationEmail({ email, className }: ResendVerificationEmailProps) {
  const [address, setAddress] = useState(email ?? '');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (email !== undefined) setAddress(email);
  }, [email]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setTimeout(() => setSecondsLeft(s => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft]);

  const trimmed = address.trim();
  const disabled = sending || secondsLeft > 0 || !trimmed;

  const resend = async () => {
    if (disabled) return;
    setSending(true);
    setError(null);
    try {
      const result = await api.requestVerificationEmail(trimmed);
      setMessage(result.message);
      setSecondsLeft(COOLDOWN_SECONDS);
    } catch (err: any) {
      setError(err?.message || 'Could not request another email. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={className}>
      {email === undefined ? (
        <div className="mb-3">
          <label htmlFor="resend-verification-email" className="mb-1 block text-sm font-medium text-slate-700">
            Email address
          </label>
          <input
            id="resend-verification-email"
            type="email"
            autoComplete="email"
            value={address}
            onChange={e => setAddress(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      ) : null}
      <button
        type="button"
        onClick={resend}
        disabled={disabled}
        className="inline-flex rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {sending
          ? 'Sending…'
          : secondsLeft > 0
            ? `Resend available in ${secondsLeft}s`
            : 'Resend verification email'}
      </button>
      <p className="mt-2 text-xs text-slate-500" aria-live="polite">
        {error ?? message ?? "Check your spam folder if you don't see it."}
      </p>
    </div>
  );
}
