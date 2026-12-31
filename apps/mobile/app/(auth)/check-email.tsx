import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { IconTile } from '../../src/ui/Icon';
import { useTheme } from '../../src/ui/theme';

const COOLDOWN = 60;
const GENERIC = 'If your account requires verification, a verification email will be sent.';

/**
 * After registration, a login refused with EMAIL_NOT_VERIFIED, or an expired link: resend through the
 * public endpoint with a 60-second countdown (same as web), then return to sign in once verified.
 */
export default function CheckEmail() {
  const theme = useTheme();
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

  const openMailApp = () => {
    const url = Platform.OS === 'ios' ? 'message://' : 'mailto:';
    void Linking.openURL(url).catch(() => undefined);
  };

  const intro = params.reason === 'registered'
    ? 'Account created. We sent a verification link to your email address.'
    : params.reason === 'login'
      ? 'Verify your email address before signing in. Use the link we emailed you, or request a new one.'
      : 'Need a new verification link? Enter your email and we’ll send another.';

  return (
    <Screen onBack={() => router.replace('/login')}>
      <View style={styles.hero}>
        <IconTile name="mail" size={52} />
        <Title>Check your email</Title>
        <Body>{intro}</Body>
        {params.email ? (
          <View style={[styles.emailChip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.emailChipText, { color: theme.text }]} numberOfLines={1}>{params.email}</Text>
          </View>
        ) : null}
      </View>
      <Body muted>Check your spam folder if you don’t see it. Open the link, then come back and sign in.</Body>
      {!params.email ? (
        <Field
          label="Email address"
          placeholder="you@example.com"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          keyboardType="email-address"
          autoComplete="email"
          textContentType="emailAddress"
        />
      ) : null}
      {message ? <Notice tone="success">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button label="I’ve verified — sign in" onPress={() => router.replace({ pathname: '/login', params: email.trim() ? { email: email.trim() } : undefined })} />
      <Button
        label={seconds > 0 ? `Resend available in ${seconds}s` : 'Resend verification email'}
        kind="secondary"
        busy={busy}
        disabled={seconds > 0 || !email.trim()}
        onPress={resend}
      />
      {params.email ? <Button label="Open Mail app" kind="quiet" onPress={openMailApp} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 8, marginTop: 4 },
  emailChip: { alignSelf: 'flex-start', borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  emailChipText: { fontSize: 15, fontWeight: '600' },
});
