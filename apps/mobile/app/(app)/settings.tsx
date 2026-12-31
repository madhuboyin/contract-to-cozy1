import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, StyleSheet, Switch, Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthProvider';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { IconTile } from '../../src/ui/Icon';
import { Group, Row } from '../../src/ui/List';
import { HEADING, lift, useTheme } from '../../src/ui/theme';
import { WEB_URL } from '../../src/config';

type Closure = 'deactivate' | 'delete';

const CLOSURE_COPY: Record<Closure, { title: string; summary: string; points: string[]; button: string }> = {
  deactivate: {
    title: 'Deactivate your account?',
    summary: 'Your account will be paused until you reactivate it.',
    points: [
      'You’ll be signed out on all devices.',
      'Your homes, documents, and history are kept safe.',
      'You won’t be able to sign in until reactivated.',
    ],
    button: 'Deactivate account',
  },
  delete: {
    title: 'Delete your account?',
    summary: 'This permanently erases your account and can’t be undone.',
    points: [
      'Your personal profile and login details are erased.',
      'Homes you own alone are deleted with all their records.',
      'You’ll be signed out everywhere immediately.',
    ],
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

  const confirmSignOut = () => {
    Alert.alert(
      'Sign out?',
      'You’ll need to sign in again to access your homes.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
      ],
    );
  };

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

  const exitClosure = () => { setClosing(null); setTyped(''); setError(null); };

  if (closing) {
    const copy = CLOSURE_COPY[closing];
    const word = closing === 'delete' ? 'DELETE' : 'DEACTIVATE';
    const impactTone = closing === 'delete' ? theme.tints[1] : theme.tints[4];
    return (
      <Screen title={closing === 'delete' ? 'Delete account' : 'Deactivate account'} onBack={exitClosure}>
        <View style={styles.closureHero}>
          <IconTile name={closing === 'delete' ? 'trash' : 'lock'} size={52} />
          <Title>{copy.title}</Title>
          <Body muted>{copy.summary}</Body>
        </View>
        <View style={[styles.impactCard, { backgroundColor: impactTone.bg }]}>
          {copy.points.map(point => (
            <View key={point} style={styles.impactRow}>
              <Text style={[styles.impactBullet, { color: impactTone.fg }]}>•</Text>
              <Text style={[styles.impactText, { color: impactTone.fg }]}>{point}</Text>
            </View>
          ))}
        </View>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field
          label={`Type ${word} to confirm`}
          placeholder={word}
          value={typed}
          onChangeText={setTyped}
          autoCapitalize="characters"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
        />
        <Button label={copy.button} kind="danger" busy={busy} disabled={typed.trim() !== word} onPress={() => void close(closing)} />
        <Button label="Cancel" kind="secondary" onPress={exitClosure} />
      </Screen>
    );
  }

  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || '?';
  const homeCount = homes.homes.length;
  const appVersion = Constants.expoConfig?.version ?? '0.3.0';

  return (
    <Screen title="Account" onBack={() => router.back()}>
      <View style={[styles.profileCard, { backgroundColor: theme.surface }, lift(theme)]}>
        <View style={[styles.avatar, { backgroundColor: theme.brand }]}>
          <Text accessible={false} maxFontSizeMultiplier={1.3} style={[styles.avatarText, { color: theme.brandText }]}>{initials}</Text>
        </View>
        <View style={styles.profileInfo}>
          {name ? <Text style={[styles.profileName, { color: theme.text }]} numberOfLines={1}>{name}</Text> : null}
          <Text style={[styles.profileEmail, { color: theme.muted }]} numberOfLines={1}>{user?.email}</Text>
          <View style={styles.pillsRow}>
            {homeCount > 0 ? (
              <View style={[styles.pill, { backgroundColor: theme.tint }]}>
                <Text style={[styles.pillText, { color: theme.onTint }]}>{homeCount === 1 ? '1 home' : `${homeCount} homes`}</Text>
              </View>
            ) : null}
            <View style={[styles.pill, { backgroundColor: theme.tints[2].bg }]}>
              <Text style={[styles.pillText, { color: theme.tints[2].fg }]}>Verified</Text>
            </View>
          </View>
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

      <Group title="Legal">
        <Row icon="document" label="Terms of Service" hint="Opens in your browser" onPress={() => void Linking.openURL(WEB_URL + '/terms')} />
        <Row icon="shield" label="Privacy Policy" hint="Opens in your browser" onPress={() => void Linking.openURL(WEB_URL + '/privacy')} />
      </Group>

      <Group>
        <Row icon="signOut" label="Sign out" plain onPress={confirmSignOut} />
      </Group>

      <Group title="Account management">
        <Row icon="lock" label="Deactivate account" onPress={() => setClosing('deactivate')} />
        <Row icon="trash" label="Delete account" danger onPress={() => setClosing('delete')} />
      </Group>

      <Text style={[styles.versionFooter, { color: theme.muted }]}>Contract to Cozy · v{appVersion}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 24, padding: 16 },
  avatar: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...HEADING, fontSize: 21 },
  profileInfo: { flex: 1, gap: 2 },
  profileName: { ...HEADING, fontSize: 20, lineHeight: 26 },
  profileEmail: { fontSize: 14, lineHeight: 20 },
  pillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontSize: 12, fontWeight: '600' },
  closureHero: { gap: 8, marginTop: 4 },
  impactCard: { borderRadius: 16, padding: 14, gap: 8 },
  impactRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  impactBullet: { fontSize: 16, lineHeight: 21, fontWeight: '700' },
  impactText: { flex: 1, fontSize: 15, lineHeight: 21, fontWeight: '500' },
  versionFooter: { fontSize: 13, textAlign: 'center', marginTop: 6, marginBottom: 4 },
});
