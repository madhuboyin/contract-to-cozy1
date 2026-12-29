import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { TOUCH, useTheme } from '../ui/theme';
import { BlockView, UpdateNotice } from './blocks/Blocks';
import { statusFallback } from './decode';
import type { Turn } from './useConversation';

interface Props {
  turns: Turn[];
  header: React.ReactElement | null;
  onPrompt(message: string): void;
  onCheckAgain(turn: Extract<Turn, { state: 'pending' }>): void;
  onRetry(question: string): void;
}

export function Thread({ turns, header, onPrompt, onCheckAgain, onRetry }: Props) {
  const theme = useTheme();
  return (
    <FlatList
      data={turns}
      keyExtractor={turn => turn.id}
      ListHeaderComponent={header ?? undefined}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      renderItem={({ item: turn }) => (
        <View style={styles.turn}>
          <View accessible accessibilityLabel={'You asked: ' + turn.question} style={[styles.question, { backgroundColor: theme.brand }]}>
            <Text style={[styles.body, { color: theme.brandText }]}>{turn.question}</Text>
          </View>
          {turn.state === 'sending' ? (
            <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.muted }]}>Cozy is thinking…</Text>
          ) : null}
          {turn.state === 'pending' ? (
            <View style={styles.gap}>
              <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.text }]}>
                We lost the connection before the answer arrived. Your question wasn’t sent twice.
              </Text>
              <Pressable accessibilityRole="button" onPress={() => onCheckAgain(turn)} style={[styles.button, { borderColor: theme.control }]}>
                <Text style={[styles.buttonText, { color: theme.text }]}>Check again</Text>
              </Pressable>
            </View>
          ) : null}
          {turn.state === 'rejected' ? (
            <View style={styles.gap}>
              <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.critical }]}>{turn.message}</Text>
              <Pressable accessibilityRole="button" onPress={() => onRetry(turn.question)} style={[styles.button, { borderColor: theme.control }]}>
                <Text style={[styles.buttonText, { color: theme.text }]}>Ask again</Text>
              </Pressable>
            </View>
          ) : null}
          {turn.state === 'answer' ? (
            <View style={styles.gap} accessibilityLiveRegion="polite">
              {turn.answer.blocks.map(block => (
                <BlockView key={block.id} block={block} onPrompt={onPrompt}
                  pendingUnsupported={turn.answer.unsupported.pendingKinds.length > 0}
                  onRetry={() => onRetry(turn.question)} />
              ))}
              {!turn.answer.blocks.length && statusFallback(turn.answer.status) ? (
                <Text style={[styles.body, { color: theme.text }]}>{statusFallback(turn.answer.status)}</Text>
              ) : null}
              <UpdateNotice {...turn.answer.unsupported} />
              {turn.answer.suggestions.length ? (
                <View style={styles.suggestions}>
                  {turn.answer.suggestions.map(s => (
                    <Pressable key={s} accessibilityRole="button" accessibilityHint="Asks this" onPress={() => onPrompt(s)}
                      style={[styles.suggestion, { borderColor: theme.control, backgroundColor: theme.surface }]}>
                      <Text style={[styles.small, { color: theme.text }]}>{s}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 20 },
  turn: { gap: 10 },
  question: { alignSelf: 'flex-end', maxWidth: '88%', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 15 },
  gap: { gap: 10 },
  button: { minHeight: TOUCH, alignSelf: 'flex-start', borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  suggestion: { minHeight: TOUCH, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, justifyContent: 'center' },
});
