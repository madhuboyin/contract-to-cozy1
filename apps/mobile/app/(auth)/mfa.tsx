import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';

export default function Mfa() {
  const { token, biometric } = useLocalSearchParams<{ token: string; biometric?: string }>();
  const { completeMfa } = useAuth();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid = recovery ? code.trim().length >= 6 : /^\d{6}$/.test(code.trim());
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await completeMfa(token, code.trim(), recovery ? 'recovery' : 'totp', biometric === '1');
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

  return (
    <Screen>
      <Title>{recovery ? 'Use a recovery code' : 'Enter your code'}</Title>
      <Body muted>{recovery ? 'Each recovery code works once.' : 'Enter the 6-digit code from your authenticator app.'}</Body>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field
        label={recovery ? 'Recovery code' : 'Authentication code'}
        value={code}
        onChangeText={setCode}
        autoCapitalize="none"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        keyboardType={recovery ? 'default' : 'number-pad'}
        maxLength={recovery ? 32 : 6}
        onSubmitEditing={() => valid && void submit()}
      />
      <Button label="Continue" busy={busy} disabled={!valid} onPress={submit} />
      <Button label={recovery ? 'Use authenticator code' : 'Use a recovery code'} kind="quiet" onPress={() => { setRecovery(r => !r); setCode(''); setError(null); }} />
      <Button label="Back to sign in" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
