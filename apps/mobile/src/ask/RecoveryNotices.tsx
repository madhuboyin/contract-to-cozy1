import { StyleSheet, Text, View } from 'react-native';
import type { RecoveryNotice } from '../state/reconcile';
import { Icon } from '../ui/Icon';
import { lift, useTheme } from '../ui/theme';
import { Btn } from './Interactions';

const OPEN_LABEL = { conversation: 'Open the conversation', file: 'Open the file', documents: 'Show my documents' } as const;

/** What became of operations left behind by a closed app or screen. Nothing here sends one again. */
export function RecoveryNotices({ notices, onOpen, onDismiss }: {
  notices: RecoveryNotice[]; onOpen(target: NonNullable<RecoveryNotice['open']>, operationId: string): void; onDismiss(operationId: string): void;
}) {
  const theme = useTheme();
  if (!notices.length) return null;
  // One at a time: the rest follow as each is dealt with.
  const notice = notices[0];
  const { open } = notice;
  return (
    <View style={[styles.notice, { backgroundColor: theme.surface }, lift(theme)]}>
      <Icon name={notice.tone === 'done' ? 'check' : 'alert'} color={notice.tone === 'done' ? theme.positive : theme.caution} />
      <Text accessibilityRole="alert" style={[styles.text, { color: theme.text }]}>{notice.message}</Text>
      <View style={styles.row}>
        {open ? <Btn theme={theme} label={OPEN_LABEL[open.kind]} onPress={() => onOpen(open, notice.operationId)} /> : null}
        <Btn theme={theme} kind="quiet" label="Dismiss" onPress={() => onDismiss(notice.operationId)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: 26, padding: 16, margin: 12, gap: 8 },
  text: { fontSize: 15, lineHeight: 21 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
