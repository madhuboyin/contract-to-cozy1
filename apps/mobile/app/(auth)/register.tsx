import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { Icon } from '../../src/ui/Icon';
import { TOUCH, useTheme } from '../../src/ui/theme';
import { WEB_URL } from '../../src/config';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PASSWORD_RULES = [
  { key: 'len', label: '8+ characters', test: (p: string) => p.length >= 8 },
  { key: 'upper', label: 'Uppercase letter', test: (p: string) => /[A-Z]/.test(p) },
  { key: 'lower', label: 'Lowercase letter', test: (p: string) => /[a-z]/.test(p) },
  { key: 'num', label: 'Number', test: (p: string) => /\d/.test(p) },
] as const;

export default function Register() {
  const theme = useTheme();
  const lastNameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', password: '' });
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof typeof form) => (value: string) => {
    setForm(f => ({ ...f, [key]: value }));
    if (key === 'email' && conflict) { setConflict(false); setError(null); }
  };

  const passwordValid = PASSWORD_RULES.every(r => r.test(form.password));
  const valid = Boolean(form.firstName.trim() && form.lastName.trim() && EMAIL.test(form.email.trim()) && passwordValid && accepted);

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      await api.auth.register({ ...form, email: form.email.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim(), acceptedTerms: true });
      router.replace({ pathname: '/check-email', params: { email: form.email.trim(), reason: 'registered' } });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflict(true);
        setError('An account with that email already exists.');
      } else {
        setError(e instanceof Error ? e.message : 'Could not create your account.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scene="compact">
      <View style={styles.header}>
        <Title>Create your account</Title>
        <Body muted>Start tracking your home with Cozy.</Body>
      </View>
      {error ? (
        <Notice
          tone="error"
          action={conflict ? { label: 'Sign in with this email', onPress: () => router.replace({ pathname: '/login', params: { email: form.email.trim() } }) } : undefined}
        >
          {error}
        </Notice>
      ) : null}
      <View style={styles.nameRow}>
        <Field
          containerStyle={styles.half}
          label="First name"
          placeholder="Alex"
          value={form.firstName}
          onChangeText={set('firstName')}
          autoComplete="given-name"
          textContentType="givenName"
          maxLength={50}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => lastNameRef.current?.focus()}
        />
        <Field
          inputRef={lastNameRef}
          containerStyle={styles.half}
          label="Last name"
          placeholder="Rivera"
          value={form.lastName}
          onChangeText={set('lastName')}
          autoComplete="family-name"
          textContentType="familyName"
          maxLength={50}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => emailRef.current?.focus()}
        />
      </View>
      <Field
        inputRef={emailRef}
        label="Email"
        placeholder="you@example.com"
        value={form.email}
        onChangeText={set('email')}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
        blurOnSubmit={false}
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <View style={styles.pwGroup}>
        <Field
          inputRef={passwordRef}
          label="Password"
          placeholder="Create a password"
          value={form.password}
          onChangeText={set('password')}
          passwordToggle
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="done"
        />
        <View style={styles.rulesGrid} accessibilityLiveRegion="polite">
          {PASSWORD_RULES.map(rule => {
            const met = rule.test(form.password);
            return (
              <View key={rule.key} style={styles.ruleItem}>
                <View style={[styles.ruleBadge, { backgroundColor: met ? theme.positive : theme.border }]}>
                  {met ? <Icon name="check" size={11} color={theme.brandText} strokeWidth={3} /> : null}
                </View>
                <Text style={[styles.ruleText, { color: met ? theme.positive : theme.muted }]}>{rule.label}</Text>
              </View>
            );
          })}
        </View>
      </View>
      <View style={styles.termsRow}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel="I agree to the Terms of Service and Privacy Policy"
          accessibilityState={{ checked: accepted }}
          onPress={() => setAccepted(a => !a)}
          hitSlop={8}
          style={styles.checkboxHit}
        >
          <View style={[styles.checkbox, { borderColor: accepted ? theme.brand : theme.control, backgroundColor: accepted ? theme.brand : theme.surface }]}>
            {accepted ? <Icon name="check" size={15} color={theme.brandText} strokeWidth={3} /> : null}
          </View>
        </Pressable>
        <Text style={[styles.termsText, { color: theme.text }]}>
          I agree to the{' '}
          <Text accessibilityRole="link" style={[styles.termsLink, { color: theme.brand }]} onPress={() => void Linking.openURL(WEB_URL + '/terms')}>Terms</Text>
          {' '}and{' '}
          <Text accessibilityRole="link" style={[styles.termsLink, { color: theme.brand }]} onPress={() => void Linking.openURL(WEB_URL + '/privacy')}>Privacy Policy</Text>
        </Text>
      </View>
      <Button label="Create account" busy={busy} disabled={!valid} onPress={() => void submit()} />
      <View style={styles.footer}>
        <Pressable accessibilityRole="link" onPress={() => router.back()} style={styles.footerBtn}>
          <Text style={[styles.footerText, { color: theme.muted }]}>
            Already have an account?{' '}
            <Text style={[styles.footerAccent, { color: theme.brand }]}>Sign in</Text>
          </Text>
        </Pressable>
        <Text style={[styles.verifyNote, { color: theme.muted }]}>
          We’ll email you a link to verify your address before you sign in.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: 4 },
  nameRow: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  pwGroup: { gap: 8 },
  rulesGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, columnGap: 12, paddingHorizontal: 2 },
  ruleItem: { flexDirection: 'row', alignItems: 'center', gap: 6, width: '46%' },
  ruleBadge: { width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  ruleText: { fontSize: 13, fontWeight: '500' },
  termsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH },
  checkboxHit: { width: TOUCH - 6, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.75, alignItems: 'center', justifyContent: 'center' },
  termsText: { fontSize: 15, lineHeight: 21, flex: 1 },
  termsLink: { fontWeight: '600' },
  footer: { alignItems: 'center', gap: 4, marginTop: 2 },
  footerBtn: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 8 },
  footerText: { fontSize: 15, textAlign: 'center' },
  footerAccent: { fontWeight: '700' },
  verifyNote: { fontSize: 13, lineHeight: 18, textAlign: 'center', paddingHorizontal: 12 },
});
