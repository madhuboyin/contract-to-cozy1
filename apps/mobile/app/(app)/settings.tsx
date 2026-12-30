import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Switch, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { Group, Row } from '../../src/ui/List';
import { HEADING, useTheme } from '../../src/ui/theme';
import { WEB_URL } from '../../src/config';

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

  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || '?';
  return (
    <Screen title="Account" onBack={() => router.back()}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 6 }}>
        <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: theme.brand, alignItems: 'center', justifyContent: 'center' }}>
          <Text accessible={false} maxFontSizeMultiplier={1.3} style={{ ...HEADING, color: theme.brandText, fontSize: 22 }}>{initials}</Text>
        </View>
        <View style={{ flex: 1 }}>
          {name ? <Text style={{ ...HEADING, color: theme.text, fontSize: 21, lineHeight: 29 }}>{name}</Text> : null}
          <Text style={{ color: theme.muted, fontSize: 15 }}>{user?.email}</Text>
        </View>
      </View>
      <Group title="Your home">
        <Row icon="home" label="Change home" value={homes.selected ? homeLabel(homes.selected) : undefined} onPress={() => router.push('/homes')} />
      </Group>
      <Group title="Preferences">
        <Row icon="bell" label="Notifications" onPress={() => router.push('/notifications')} />
        {biometricAvailable ? (
          <Row icon="face" label="Unlock with Face ID or fingerprint" right={(
            <Switch accessibilityLabel="Unlock with Face ID or fingerprint" value={biometricEnabled} trackColor={{ true: theme.brand }}
              onValueChange={value => void setBiometric(value).catch(() => Alert.alert('That didn’t work', 'Try again.'))} />
          )} />
        ) : null}
      </Group>
      <Group title="Privacy and account">
        <Row icon="document" label="Terms of Service" hint="Opens in your browser" onPress={() => void Linking.openURL(WEB_URL + '/terms')} />
        <Row icon="shield" label="Privacy Policy" hint="Opens in your browser" onPress={() => void Linking.openURL(WEB_URL + '/privacy')} />
        <Row icon="signOut" label="Sign out" plain onPress={() => void signOut()} />
        <Row icon="lock" label="Deactivate account" onPress={() => setClosing('deactivate')} />
        <Row icon="trash" label="Delete account" danger onPress={() => setClosing('delete')} />
      </Group>
    </Screen>
  );
}
