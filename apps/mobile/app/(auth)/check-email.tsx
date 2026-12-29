import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ApiError } from '../../src/api/errors';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';

const COOLDOWN = 60;
const GENERIC = 'If your account requires verification, a verification email will be sent.';

/**
 * After registration, a login refused with EMAIL_NOT_VERIFIED, or an expired link: resend through the
 * public endpoint with a 60-second countdown (same as web), then return to sign in once verified.
 */
export default function CheckEmail() {
  const params = useLocalSearchParams<{ email?: string; reason?: 'registered' | 'login' | 'link' }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds(s => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const resend = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.auth.resendVerification(email.trim());
      setMessage(GENERIC);
      setSeconds(COOLDOWN);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? 'Too many requests. Please wait a few minutes and try again.'
        : 'Could not request another email. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const intro = params.reason === 'registered'
    ? 'Account created. We sent a verification link to your email address.'
    : params.reason === 'login'
      ? 'Verify your email address before signing in. Use the link we emailed you, or request a new one.'
      : 'Need a new verification link? Enter your email and we’ll send another.';

  return (
    <Screen>
      <Title>Check your email</Title>
      <Body>{intro}</Body>
      <Body muted>Check your spam folder if you don’t see it. Open the link, then come back and sign in.</Body>
      {!params.email ? <Field label="Email address" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" /> : null}
      {message ? <Notice tone="success">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button
        label={seconds > 0 ? `Resend available in ${seconds}s` : 'Resend verification email'}
        kind="secondary"
        busy={busy}
        disabled={seconds > 0 || !email.trim()}
        onPress={resend}
      />
      <Button label="I’ve verified — sign in" onPress={() => router.replace('/login')} />
    </Screen>
  );
}
