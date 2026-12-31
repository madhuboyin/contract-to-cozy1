import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { IconTile } from '../../src/ui/Icon';
import { useTheme } from '../../src/ui/theme';

/** Requests the reset email. The link opens the existing web reset page; then sign in here. */
export default function ForgotPassword() {
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email.trim() || busy) return;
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
    <Screen onBack={() => router.back()}>
      <View style={styles.hero}>
        <IconTile name={sent ? 'mail' : 'lock'} size={52} />
        <Title>{sent ? 'Check your email' : 'Reset your password'}</Title>
        {sent ? (
          <Body muted>
            We’ve sent reset instructions if{' '}
            <Text style={[styles.emailBold, { color: theme.text }]}>{email.trim()}</Text>
            {' '}has an account.
          </Body>
        ) : (
          <Body muted>Enter the email you use for Contract to Cozy and we’ll send a reset link.</Body>
        )}
      </View>
      {sent ? (
        <>
          <Notice tone="success">If an account with that email exists, a password reset link has been sent.</Notice>
          <Body muted>Open the link in the email to choose a new password, then come back and sign in.</Body>
          <Button label="Back to sign in" onPress={() => router.back()} />
        </>
      ) : (
        <>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field
            label="Email"
            placeholder="you@example.com"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
          <Button label="Send reset link" busy={busy} disabled={!email.trim()} onPress={() => void submit()} />
          <Button label="Back to sign in" kind="quiet" onPress={() => router.back()} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 8, marginTop: 4 },
  emailBold: { fontWeight: '700' },
});
