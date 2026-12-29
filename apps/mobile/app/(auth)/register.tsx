import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, Switch, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { TOUCH, useTheme } from '../../src/ui/theme';
import { WEB_URL } from '../../src/config';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordProblem = (p: string) =>
  p.length < 8 ? 'At least 8 characters.' : !/[A-Z]/.test(p) ? 'Include an uppercase letter.'
    : !/[a-z]/.test(p) ? 'Include a lowercase letter.' : !/\d/.test(p) ? 'Include a number.' : null;

export default function Register() {
  const theme = useTheme();
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', password: '' });
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm(f => ({ ...f, [key]: value }));
  const pwProblem = form.password ? passwordProblem(form.password) : null;
  const valid = form.firstName.trim() && form.lastName.trim() && EMAIL.test(form.email.trim()) && !passwordProblem(form.password) && accepted;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.auth.register({ ...form, email: form.email.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim(), acceptedTerms: true });
      router.replace({ pathname: '/check-email', params: { email: form.email.trim(), reason: 'registered' } });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? 'An account with that email already exists. Sign in instead.'
        : e instanceof Error ? e.message : 'Could not create your account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scene>
      <Title>Create your account</Title>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field label="First name" value={form.firstName} onChangeText={set('firstName')} autoComplete="given-name" maxLength={50} />
      <Field label="Last name" value={form.lastName} onChangeText={set('lastName')} autoComplete="family-name" maxLength={50} />
      <Field label="Email" value={form.email} onChangeText={set('email')} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
      <Field label="Password" value={form.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password" textContentType="newPassword" error={pwProblem} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH }}>
        <Switch accessibilityLabel="I agree to the Terms of Service and Privacy Policy" value={accepted} onValueChange={setAccepted} />
        <Text style={{ color: theme.text, fontSize: 16, flex: 1 }}>
          I agree to the{' '}
          <Text accessibilityRole="link" style={{ color: theme.brand }} onPress={() => void Linking.openURL(WEB_URL + '/terms')}>Terms</Text>
          {' '}and{' '}
          <Text accessibilityRole="link" style={{ color: theme.brand }} onPress={() => void Linking.openURL(WEB_URL + '/privacy')}>Privacy Policy</Text>
        </Text>
      </View>
      <Button label="Create account" busy={busy} disabled={!valid} onPress={submit} />
      <Pressable accessibilityRole="link" onPress={() => router.back()} style={{ minHeight: TOUCH, justifyContent: 'center' }}>
        <Text style={{ color: theme.brand, fontSize: 16 }}>Already have an account? Sign in</Text>
      </Pressable>
      <Body muted>We’ll email you a link to verify your address before you can sign in.</Body>
    </Screen>
  );
}
