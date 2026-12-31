import { Redirect } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../src/auth/AuthProvider';
import { Body, Button, Screen, Title } from '../src/ui/controls';
import { IconTile } from '../src/ui/Icon';

/** Locked (biometric prompt dismissed), offline, or secure storage unreadable at launch: retry, or sign out locally. */
export default function Unlock() {
  const { phase, unlock, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  if (phase === 'signedIn' || phase === 'signedOut') return <Redirect href="/" />;
  const offline = phase === 'offline';
  const unavailable = phase === 'unavailable';
  return (
    <Screen>
      <View style={styles.hero}>
        <IconTile name={offline || unavailable ? 'alert' : 'face'} size={56} />
        <Title>{offline ? 'You’re offline' : unavailable ? 'We couldn’t check your sign-in' : 'Contract to Cozy is locked'}</Title>
        <Body muted>
          {offline
            ? 'We couldn’t reach Contract to Cozy. You’re still signed in; try again when you’re connected.'
            : unavailable
              ? 'This device’s secure storage didn’t respond. Try again in a moment.'
              : 'Unlock with Face ID, Touch ID or your fingerprint to continue.'}
        </Body>
      </View>
      <Button label={offline || unavailable ? 'Try again' : 'Unlock'} busy={busy} onPress={async () => { setBusy(true); try { await unlock(); } finally { setBusy(false); } }} />
      <Button label="Sign out" kind="secondary" onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 10, marginTop: 24, marginBottom: 8 },
});
