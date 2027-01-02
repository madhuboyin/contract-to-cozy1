import { StyleSheet, Text, View } from 'react-native';
import type { HomeWeek, HomeWeekLine } from '../api/endpoints';
import { Icon, IconTile, type IconName } from '../ui/Icon';
import { Tap } from '../ui/Tap';
import { HEADING, lift, useTheme } from '../ui/theme';
import type { AskRequest } from './decode';

const ICONS: Record<HomeWeekLine['kind'], IconName> = { DUE: 'calendar', WARRANTY: 'shield', UPDATES: 'bell', DONE: 'check' };

/** What is coming up and what got done. Each line asks for its own list. Nothing to report: no card. */
export function HomeWeekCard({ week, failed, disabled, onPrompt }: { week?: HomeWeek; /** The whole of it could not be read. */ failed: boolean; disabled: boolean; onPrompt(request: AskRequest): void }) {
  const theme = useTheme();
  const missed = week?.unread ?? [];
  const words = failed ? 'We couldn’t check what’s coming up. Pull down to try again.' : missed.length ? `We couldn’t check ${missed.join(' or ')} just now.` : null;
  if (!week?.lines.length && !words) return null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>This week</Text>
      {week?.lines.map((line, i) => (
        <Tap key={line.kind} accessibilityRole="button" accessibilityLabel={[line.title, line.detail].filter(Boolean).join('. ')} accessibilityHint="Shows the list" disabled={disabled} accessibilityState={{ disabled }}
          onPress={() => onPrompt({ message: line.ask.message, launchContext: { surface: 'MOBILE_ASK', operationId: line.ask.operationId } })}
          style={({ pressed }) => [styles.line, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }, { opacity: disabled ? 0.5 : pressed ? 0.7 : 1 }]}>
          <IconTile name={ICONS[line.kind] ?? 'calendar'} size={40} />
          <View style={styles.fill}>
            <Text style={[styles.title, { color: theme.text }]}>{line.title}</Text>
            {line.detail ? <Text style={[styles.small, { color: theme.muted }]}>{line.detail}</Text> : null}
          </View>
          <Icon name="next" size={20} color={theme.muted} />
        </Tap>
      ))}
      {words ? <Text style={[styles.small, { color: theme.muted }]}>{words}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 32, padding: 20, gap: 8 },
  heading: { ...HEADING, fontSize: 18, lineHeight: 25 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56 },
  fill: { flex: 1 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20 },
});
