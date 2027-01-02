import { StyleSheet, Text, View } from 'react-native';
import { IconTile } from '../ui/Icon';
import { Tap } from '../ui/Tap';
import { HEADING, lift, useTheme } from '../ui/theme';
import { RESUME, toolRequest, type PurchaseCard as Purchase } from './buying';
import type { AskRequest } from './decode';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const daysUntil = (iso: string): { label: string; urgent: boolean; past: boolean } | null => {
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const targetDate = new Date(target);
  const targetUtc = Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate());
  const diff = Math.round((targetUtc - todayUtc) / 86_400_000);
  if (diff < 0) return { label: `${Math.abs(diff)}d past target`, urgent: true, past: true };
  if (diff === 0) return { label: 'Closes today', urgent: true, past: false };
  if (diff === 1) return { label: '1 day left', urgent: true, past: false };
  return { label: `${diff} days left`, urgent: diff <= 14, past: false };
};

/** The home being bought, or just bought: where it stands, what comes next, and the way to everything else about it. */
export function PurchaseCard({ purchase, disabled, onPrompt, onAll }: { purchase: Purchase; disabled: boolean; onPrompt(request: AskRequest): void; onAll(): void }) {
  const theme = useTheme();
  const closing = purchase.closing && Number.isFinite(Date.parse(purchase.closing)) ? `Target closing ${day(purchase.closing)}`
    : purchase.owned ? `Yours since ${day(purchase.owned.since)} · ${purchase.owned.days < 1 ? 'first day' : `day ${purchase.owned.days} of 90`}` : null;
  const countdown = purchase.closing ? daysUntil(purchase.closing) : null;
  const pct = Math.round(Math.min(100, Math.max(0, purchase.percent)));
  const button = (label: string, onPress: () => void, primary?: boolean, off = disabled) => (
    <Tap key={label} accessibilityRole="button" accessibilityLabel={label} disabled={off} accessibilityState={{ disabled: off }} onPress={onPress}
      style={({ pressed }) => [styles.button, primary && styles.primaryButton, { backgroundColor: primary ? theme.brand : theme.subtle, opacity: off ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Text style={[styles.buttonText, { color: primary ? theme.brandText : theme.text }]}>{label}</Text>
    </Tap>
  );
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      <View style={styles.top}>
        <IconTile name="home" size={48} />
        <View style={styles.fill}>
          <View style={styles.kickerRow}>
            <Text style={[styles.small, styles.strong, { color: theme.brand }]}>{purchase.stage === 'owned' ? 'Your new home' : 'Your purchase'}</Text>
            {countdown ? (
              <View style={[styles.badge, { backgroundColor: countdown.urgent ? theme.caution + '20' : theme.subtle }]}>
                <Text style={[styles.badgeText, { color: countdown.urgent ? theme.caution : theme.muted }]}>{countdown.label}</Text>
              </View>
            ) : null}
          </View>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{purchase.label}</Text>
          {closing ? <Text style={[styles.small, { color: theme.muted }]}>{closing}</Text> : null}
        </View>
      </View>
      {countdown?.past && purchase.stage === 'buying' && !purchase.paused ? (
        <View style={[styles.pastBox, { backgroundColor: theme.caution + '14', borderColor: theme.caution + '40' }]}>
          <Text style={[styles.small, styles.strong, { color: theme.text }]}>Your target closing date has passed</Text>
          <Text style={[styles.small, { color: theme.muted }]}>Did you close on this home? Review closing day or update your contract dates.</Text>
          <View style={styles.buttons}>
            {button('Review closing day', () => onPrompt({ message: 'What do I need for closing day?', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_CLOSING_DAY_READINESS' } }))}
            {button('Update closing date', () => onPrompt({ message: 'Which contract dates still need confirmation?', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_CONTRACT_TIMELINE' } }))}
          </View>
        </View>
      ) : null}
      {purchase.total ? (
        <View style={styles.progress}>
          <View style={[styles.track, { backgroundColor: theme.subtle }]}>
            <View style={[styles.bar, { backgroundColor: theme.brand, width: `${pct}%` }]} />
          </View>
          <View style={styles.progressMeta}>
            <Text style={[styles.small, { color: theme.muted }]}>{purchase.done} of {purchase.total} steps done</Text>
            <Text style={[styles.small, styles.strong, { color: theme.brand }]}>{pct}%</Text>
          </View>
        </View>
      ) : null}
      {purchase.next ? <Text style={[styles.body, { color: theme.text }]}>Next: {purchase.next}</Text> : null}
      {purchase.left ? <Text style={[styles.body, { color: theme.text }]}>{purchase.left === 1 ? '1 task' : `${purchase.left} tasks`} from before closing still open</Text> : null}
      <View style={styles.actionsWrap}>
        {button(purchase.first.label, () => onPrompt(toolRequest(purchase.first)), true)}
        <View style={styles.buttons}>
          {purchase.paused ? button('Resume purchase', () => onPrompt(RESUME)) : purchase.tools.map(t => button(t.label, () => onPrompt(toolRequest(t))))}
          {button(purchase.stage === 'owned' ? 'More for new owners' : 'All buying tools', onAll, false, false)}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 32, padding: 20, gap: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  fill: { flex: 1, gap: 2 },
  kickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  pastBox: { borderRadius: 20, borderWidth: 1, padding: 14, gap: 8 },
  heading: { ...HEADING, fontSize: 20, lineHeight: 27 },
  strong: { fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20 },
  body: { fontSize: 16, lineHeight: 22 },
  progress: { gap: 6 },
  progressMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  track: { height: 7, borderRadius: 4, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 4 },
  actionsWrap: { gap: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { flexGrow: 1, flexBasis: 130, minHeight: 46, borderRadius: 23, paddingHorizontal: 12, paddingVertical: 9, alignItems: 'center', justifyContent: 'center' },
  primaryButton: { flexGrow: 0, flexBasis: 'auto', width: '100%', minHeight: 50, borderRadius: 25 },
  buttonText: { fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
});
