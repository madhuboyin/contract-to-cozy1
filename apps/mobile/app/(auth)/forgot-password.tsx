import { router } from 'expo-router';
import { useState } from 'react';
import { ApiError } from '../../src/api/errors';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';

/** Requests the reset email. The link opens the existing web reset page; then sign in here. */
export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.auth.forgotPassword(email.trim());
      setSent(true);
    } catch (e) {
      // Same anti-enumeration behavior as web: only rate limits and outages are surfaced.
      if (e instanceof ApiError && e.status === 429) setError('Too many requests. Wait a few minutes and try again.');
      else if (e instanceof ApiError && (e.isNetwork || (typeof e.status === 'number' && e.status >= 500))) setError('We couldn’t reach Contract to Cozy. Try again.');
      else setSent(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title>Reset your password</Title>
      {sent ? (
        <>
          <Notice tone="success">If an account with that email exists, a password reset link has been sent.</Notice>
          <Body muted>Open the link in the email to choose a new password, then come back and sign in.</Body>
          <Button label="Back to sign in" onPress={() => router.back()} />
        </>
      ) : (
        <>
          <Body muted>Enter the email you use for Contract to Cozy.</Body>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
          <Button label="Send reset link" busy={busy} disabled={!email.trim()} onPress={submit} />
          <Button label="Back to sign in" kind="quiet" onPress={() => router.back()} />
        </>
      )}
    </Screen>
  );
}
