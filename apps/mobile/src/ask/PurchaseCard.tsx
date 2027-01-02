import { StyleSheet, Text, View } from 'react-native';
import { IconTile } from '../ui/Icon';
import { Tap } from '../ui/Tap';
import { HEADING, lift, useTheme } from '../ui/theme';
import { RESUME, toolRequest, type PurchaseCard as Purchase } from './buying';
import type { AskRequest } from './decode';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

/** The home being bought, or just bought: where it stands, what comes next, and the way to everything else about it. */
export function PurchaseCard({ purchase, disabled, onPrompt, onAll }: { purchase: Purchase; disabled: boolean; onPrompt(request: AskRequest): void; onAll(): void }) {
  const theme = useTheme();
  const closing = purchase.closing && Number.isFinite(Date.parse(purchase.closing)) ? `Target closing ${day(purchase.closing)}`
    : purchase.owned ? `Yours since ${day(purchase.owned.since)} · ${purchase.owned.days < 1 ? 'first day' : `day ${purchase.owned.days} of 90`}` : null;
  const button = (label: string, onPress: () => void, primary?: boolean, off = disabled) => (
    <Tap key={label} accessibilityRole="button" accessibilityLabel={label} disabled={off} accessibilityState={{ disabled: off }} onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: primary ? theme.brand : theme.subtle, opacity: off ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Text style={[styles.buttonText, { color: primary ? theme.brandText : theme.text }]}>{label}</Text>
    </Tap>
  );
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      <View style={styles.top}>
        <IconTile name="home" size={48} />
        <View style={styles.fill}>
          <Text style={[styles.small, styles.strong, { color: theme.brand }]}>{purchase.stage === 'owned' ? 'Your new home' : 'Your purchase'}</Text>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{purchase.label}</Text>
          {closing ? <Text style={[styles.small, { color: theme.muted }]}>{closing}</Text> : null}
        </View>
      </View>
      {purchase.total ? (
        <View style={styles.progress}>
          <View style={[styles.track, { backgroundColor: theme.subtle }]}>
            <View style={[styles.bar, { backgroundColor: theme.brand, width: `${Math.min(100, Math.max(0, purchase.percent))}%` }]} />
          </View>
          <Text style={[styles.small, { color: theme.muted }]}>{purchase.done} of {purchase.total} steps done</Text>
        </View>
      ) : null}
      {purchase.next ? <Text style={[styles.body, { color: theme.text }]}>Next: {purchase.next}</Text> : null}
      {purchase.left ? <Text style={[styles.body, { color: theme.text }]}>{purchase.left === 1 ? '1 task' : `${purchase.left} tasks`} from before closing still open</Text> : null}
      <View style={styles.buttons}>
        {button(purchase.first.label, () => onPrompt(toolRequest(purchase.first)), true)}
        {purchase.paused ? button('Resume purchase', () => onPrompt(RESUME)) : purchase.tools.map(t => button(t.label, () => onPrompt(toolRequest(t))))}
        {button(purchase.stage === 'owned' ? 'More for new owners' : 'All buying tools', onAll, false, false)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 32, padding: 20, gap: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  fill: { flex: 1, gap: 1 },
  heading: { ...HEADING, fontSize: 20, lineHeight: 27 },
  strong: { fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20 },
  body: { fontSize: 16, lineHeight: 22 },
  progress: { gap: 6 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 3 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { flexGrow: 1, flexBasis: 130, minHeight: 48, borderRadius: 24, paddingHorizontal: 12, paddingVertical: 9, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
});
