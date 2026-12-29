import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { TOUCH, useTheme } from '../../src/ui/theme';

type Closure = 'deactivate' | 'delete';

const CLOSURE_COPY: Record<Closure, { title: string; body: string; button: string }> = {
  deactivate: {
    title: 'Deactivate your account?',
    body: 'You’ll be signed out everywhere and won’t be able to sign in until the account is reactivated. Your homes and records are kept.',
    button: 'Deactivate account',
  },
  delete: {
    title: 'Delete your account?',
    body: 'Your personal details are erased and homes you own alone are deleted with their records. This can’t be undone.',
    button: 'Delete account permanently',
  },
};

/** Account & settings, opened from the Ask avatar. */
export default function Settings() {
  const theme = useTheme();
  const { user, signOut, closeLocally, biometricAvailable, biometricEnabled, setBiometric } = useAuth();
  const homes = useHomes();
  const [closing, setClosing] = useState<Closure | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = async (kind: Closure) => {
    setBusy(true);
    setError(null);
    try {
      if (kind === 'deactivate') await api.account.deactivate();
      else await api.account.delete();
      await closeLocally();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'HOUSEHOLD_OWNERSHIP_BLOCKED') {
        setError('You own a home that other household members still use. Transfer ownership or remove them on that home first. Your account has not been changed.');
      } else if (e instanceof ApiError && (e.isNetwork || (typeof e.status === 'number' && e.status >= 500))) {
        // Ambiguous: check whether the account is still usable before claiming anything.
        try {
          const me = await api.auth.me();
          setError(me.status === 'ACTIVE' ? 'Your account was not changed. Try again.' : null);
          if (me.status !== 'ACTIVE') await closeLocally();
        } catch (check) {
          if (check instanceof ApiError && check.status === 401) await closeLocally();
          else setError('We couldn’t confirm whether that worked. Check your connection and look again before retrying.');
        }
      } else {
        setError(e instanceof Error ? e.message : 'That didn’t work.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (closing) {
    const copy = CLOSURE_COPY[closing];
    const word = closing === 'delete' ? 'DELETE' : 'DEACTIVATE';
    return (
      <Screen>
        <Title>{copy.title}</Title>
        <Body>{copy.body}</Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label={`Type ${word} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
        <Button label={copy.button} kind="danger" busy={busy} disabled={typed.trim() !== word} onPress={() => void close(closing)} />
        <Button label="Cancel" kind="secondary" onPress={() => { setClosing(null); setTyped(''); setError(null); }} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Account</Title>
      <View style={{ gap: 2 }}>
        <Text style={{ color: theme.text, fontSize: 18, fontWeight: '600' }}>{user?.firstName} {user?.lastName}</Text>
        <Text style={{ color: theme.muted, fontSize: 16 }}>{user?.email}</Text>
      </View>
      {homes.selected ? <Body>Home: {homeLabel(homes.selected)}</Body> : null}
      <Button label="Change home" kind="secondary" onPress={() => router.push('/homes')} />
      <Button label="Email notifications" kind="secondary" onPress={() => router.push('/notifications')} />
      {biometricAvailable ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: TOUCH }}>
          <Text style={{ color: theme.text, fontSize: 16, flex: 1 }}>Unlock with Face ID or fingerprint</Text>
          <Switch accessibilityLabel="Unlock with Face ID or fingerprint" value={biometricEnabled}
            onValueChange={value => void setBiometric(value).catch(() => Alert.alert('That didn’t work', 'Try again.'))} />
        </View>
      ) : null}
      <Button label="Sign out" onPress={() => void signOut()} />
      <View style={{ height: 16 }} />
      <Button label="Deactivate account" kind="secondary" onPress={() => setClosing('deactivate')} />
      <Button label="Delete account" kind="quiet" onPress={() => setClosing('delete')} />
      <Button label="Back to Ask" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
