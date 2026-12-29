import { StyleSheet, Text, View } from 'react-native';
import { Btn } from '../ask/Interactions';
import { useTheme } from '../ui/theme';
import { useConnection, useOnline } from './connection';

const TEXT = {
  offline: 'You’re offline. You can read what’s on screen; sending is off until you’re connected.',
  checking: 'Reconnecting. Sending is off until we’ve checked your account.',
  unconfirmed: 'You’re connected, but we couldn’t check your account and homes. Sending is off until we can.',
};

/** Why sending is off, wherever something can be sent. Nothing when it is on. */
export function ConnectionBanner() {
  const theme = useTheme();
  const { state, retry } = useConnection();
  if (useOnline()) return null;
  const shown = state === 'ready' ? 'offline' : state;
  return (
    <View style={[styles.wrap, { backgroundColor: theme.subtle }]}>
      <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.text }]}>{TEXT[shown]}</Text>
      {shown === 'unconfirmed' ? <Btn theme={theme} label="Try now" onPress={retry} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { paddingHorizontal: 14, paddingVertical: 8, gap: 8 }, text: { fontSize: 15, lineHeight: 21 } });
