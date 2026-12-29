import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { homeLabel } from '../home/HomeProvider';
import { Btn, Panel } from '../ask/Interactions';
import { useTheme } from '../ui/theme';
import type { DestinationState } from './useDestination';

/** Where a tapped notification or opened link stands. Never says what it was about unless the person may see it. */
export function DestinationNotice({ state, onAgree, onRetry, onDismiss }: { state: DestinationState; onAgree(): void; onRetry(): void; onDismiss(): void }) {
  const theme = useTheme();
  if (!state) return null;
  if (state.kind === 'opening') return <ActivityIndicator accessibilityLabel="Opening" style={styles.wrap} color={theme.brand} />;
  const text = state.kind === 'switch' ? `This is about ${homeLabel(state.home)}. Switch to that home to open it?`
    : state.kind === 'retry' ? 'We couldn’t open that just now. Check your connection and try again.'
    : 'That isn’t available. It may have been removed, or you may no longer have access to it.';
  return (
    <View style={styles.wrap}>
      <Panel theme={theme} label="Opening a link">
        <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.text }]}>{text}</Text>
        <View style={styles.row}>
          {state.kind === 'switch' ? <Btn theme={theme} kind="primary" label="Switch home" onPress={onAgree} /> : null}
          {state.kind === 'retry' ? <Btn theme={theme} kind="primary" label="Try again" onPress={onRetry} /> : null}
          <Btn theme={theme} label={state.kind === 'switch' ? 'Stay here' : 'Back to Ask'} onPress={onDismiss} />
        </View>
      </Panel>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: 12, marginTop: 8 },
  text: { fontSize: 16, lineHeight: 22 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
