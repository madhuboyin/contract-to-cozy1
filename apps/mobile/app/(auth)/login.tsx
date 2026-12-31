import { Link, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { TOUCH, useTheme } from '../../src/ui/theme';

export default function Login() {
  const params = useLocalSearchParams<{ email?: string }>();
  const { signIn, notice, clearNotice, biometricAvailable } = useAuth();
  const theme = useTheme();
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [email, setEmail] = useState(params.email ?? '');
  const [password, setPassword] = useState('');
  const [useBiometric, setUseBiometric] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (params.email && !email) setEmail(params.email);
  }, [params.email, email]);

  const submit = async () => {
    if (!email.trim() || !password || busy) return;
    setError(null);
    clearNotice();
    setBusy(true);
    try {
      const outcome = await signIn(email.trim(), password, useBiometric);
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
      <View style={styles.header}>
        <Title>Sign in</Title>
        <Body muted>Ask Cozy about your home.</Body>
      </View>
      {notice ? <Notice>{notice}</Notice> : null}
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
        textContentType="username"
        returnKeyType="next"
        blurOnSubmit={false}
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <Field
        inputRef={passwordRef}
        label="Password"
        placeholder="Enter your password"
        labelRight={(
          <Link href="/forgot-password" asChild>
            <Pressable accessibilityRole="link" hitSlop={8}>
              <Text style={[styles.inlineLink, { color: theme.brand }]}>Forgot password?</Text>
            </Pressable>
          </Link>
        )}
        value={password}
        onChangeText={setPassword}
        passwordToggle
        autoComplete="password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
      {biometricAvailable ? (
        <View style={[styles.bioRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.bioText, { color: theme.text }]}>Unlock with Face ID or fingerprint next time</Text>
          <Switch accessibilityLabel="Unlock with Face ID or fingerprint next time" value={useBiometric} onValueChange={setUseBiometric} />
        </View>
      ) : null}
      <View style={styles.ctaWrap}>
        <Button label="Sign in" busy={busy} disabled={!email.trim() || !password} onPress={() => void submit()} />
      </View>
      <View style={styles.footer}>
        <Link href="/register" asChild>
          <Pressable accessibilityRole="link" style={styles.footerBtn}>
            <Text style={[styles.footerText, { color: theme.muted }]}>
              New to Contract to Cozy?{' '}
              <Text style={[styles.footerAccent, { color: theme.brand }]}>Create an account</Text>
            </Text>
          </Pressable>
        </Link>
        <Link href={{ pathname: '/check-email', params: { reason: 'link' } }} asChild>
          <Pressable accessibilityRole="link" style={styles.helperBtn}>
            <Text style={[styles.helperText, { color: theme.muted }]}>Verification link expired?</Text>
          </Pressable>
        </Link>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 4 },
  inlineLink: { fontSize: 14, fontWeight: '600' },
  bioRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: TOUCH + 8, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8, gap: 12 },
  bioText: { fontSize: 15, flex: 1 },
  ctaWrap: { marginTop: 4 },
  footer: { alignItems: 'center', gap: 2, marginTop: 6 },
  footerBtn: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 8 },
  footerText: { fontSize: 15, textAlign: 'center' },
  footerAccent: { fontWeight: '700' },
  helperBtn: { minHeight: TOUCH - 6, justifyContent: 'center', paddingHorizontal: 8 },
  helperText: { fontSize: 14, textDecorationLine: 'underline' },
});
