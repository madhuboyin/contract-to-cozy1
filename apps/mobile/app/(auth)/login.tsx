import { Link, router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { TOUCH, useTheme } from '../../src/ui/theme';

export default function Login() {
  const { signIn, notice, clearNotice, biometricAvailable } = useAuth();
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [useBiometric, setUseBiometric] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    clearNotice();
    setBusy(true);
    try {
      const outcome = await signIn(email, password, useBiometric);
      if (outcome.kind === 'mfa') router.push({ pathname: '/mfa', params: { token: outcome.mfaToken, biometric: useBiometric ? '1' : '0' } });
      if (outcome.kind === 'unverified') router.push({ pathname: '/check-email', params: { email: outcome.email, reason: 'login' } });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'That email and password don’t match.'
        : e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a few minutes and try again.'
        : e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scene>
      <Title>Sign in</Title>
      <Body muted>Ask Cozy about your home.</Body>
      {notice ? <Notice>{notice}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={submit} />
      {biometricAvailable ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: TOUCH }}>
          <Text style={{ color: theme.text, fontSize: 16, flex: 1 }}>Unlock with Face ID or fingerprint next time</Text>
          <Switch accessibilityLabel="Unlock with Face ID or fingerprint next time" value={useBiometric} onValueChange={setUseBiometric} />
        </View>
      ) : null}
      <Button label="Sign in" busy={busy} disabled={!email.trim() || !password} onPress={submit} />
      <Link href="/forgot-password" asChild><Pressable accessibilityRole="link" style={{ minHeight: TOUCH, justifyContent: 'center' }}><Text style={{ color: theme.brand, fontSize: 16 }}>Forgot your password?</Text></Pressable></Link>
      <Link href={{ pathname: '/check-email', params: { reason: 'link' } }} asChild><Pressable accessibilityRole="link" style={{ minHeight: TOUCH, justifyContent: 'center' }}><Text style={{ color: theme.brand, fontSize: 16 }}>Verification link expired?</Text></Pressable></Link>
      <Link href="/register" asChild><Pressable accessibilityRole="link" style={{ minHeight: TOUCH, justifyContent: 'center' }}><Text style={{ color: theme.brand, fontSize: 16 }}>Create an account</Text></Pressable></Link>
    </Screen>
  );
}
