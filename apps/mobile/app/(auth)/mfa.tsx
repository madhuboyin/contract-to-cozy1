import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { IconTile } from '../../src/ui/Icon';
import { HEADING, useTheme } from '../../src/ui/theme';

const DIGITS = [0, 1, 2, 3, 4, 5] as const;

export default function Mfa() {
  const theme = useTheme();
  const { token, biometric } = useLocalSearchParams<{ token: string; biometric?: string }>();
  const { completeMfa } = useAuth();
  const otpRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid = recovery ? code.trim().length >= 6 : /^\d{6}$/.test(code.trim());

  const submit = async (override?: string) => {
    const value = (override ?? code).trim();
    if (busy) return;
    if (recovery ? value.length < 6 : !/^\d{6}$/.test(value)) return;
    setBusy(true);
    setError(null);
    try {
      await completeMfa(token, value, recovery ? 'recovery' : 'totp', biometric === '1');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && /challenge|expired/i.test(e.message)) {
        setError('This sign-in attempt expired. Start again.');
      } else {
        setError(recovery ? 'That recovery code didn’t work.' : 'That code didn’t work. Check your authenticator app.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOtpChange = (text: string) => {
    const cleaned = text.replace(/\D/g, '').slice(0, 6);
    setCode(cleaned);
    if (error) setError(null);
    if (cleaned.length === 6) void submit(cleaned);
  };

  return (
    <Screen onBack={() => router.back()}>
      <View style={styles.hero}>
        <IconTile name="shield" size={52} />
        <Title>{recovery ? 'Use a recovery code' : 'Two-factor verification'}</Title>
        <Body muted>{recovery ? 'Each recovery code works once.' : 'Enter the 6-digit code from your authenticator app.'}</Body>
      </View>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {recovery ? (
        <Field
          label="Recovery code"
          placeholder="XXXX-XXXX"
          value={code}
          onChangeText={setCode}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          maxLength={32}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      ) : (
        <Pressable
          accessibilityRole="none"
          onPress={() => otpRef.current?.focus()}
          style={styles.otpWrap}
        >
          <TextInput
            ref={otpRef}
            accessibilityLabel="Authentication code"
            value={code}
            onChangeText={handleOtpChange}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            keyboardType="number-pad"
            maxLength={6}
            autoFocus
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={styles.hiddenInput}
          />
          <View style={styles.otpRow} pointerEvents="none">
            {DIGITS.map(i => {
              const char = code[i] ?? '';
              const active = focused && (i === code.length || (i === 5 && code.length === 6));
              return (
                <View
                  key={i}
                  style={[
                    styles.otpCell,
                    {
                      backgroundColor: theme.surface,
                      borderColor: error ? theme.critical : active ? theme.brand : char ? theme.text : theme.control,
                      borderWidth: active || error ? 2 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.otpDigit, { color: theme.text }]}>{char}</Text>
                </View>
              );
            })}
          </View>
        </Pressable>
      )}
      <Button label="Continue" busy={busy} disabled={!valid} onPress={() => void submit()} />
      <Button label={recovery ? 'Use authenticator code' : 'Use a recovery code'} kind="quiet" onPress={() => { setRecovery(r => !r); setCode(''); setError(null); }} />
      <Button label="Back to sign in" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 8, marginTop: 4 },
  otpWrap: { position: 'relative', marginVertical: 4 },
  hiddenInput: { position: 'absolute', opacity: 0.01, width: '100%', height: 58 },
  otpRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  otpCell: { flex: 1, height: 58, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  otpDigit: { ...HEADING, fontSize: 24, fontVariant: ['tabular-nums'] },
});
