import { useEffect, useRef } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ExportDownloads } from '../documents/DocumentViews';
import type { ExecutionAction } from '../api/endpoints';
import { useOnline } from '../state/connection';
import { TOUCH, useTheme } from '../ui/theme';
import { BlockView, UpdateNotice } from './blocks/Blocks';
import { ChangeSummaryList } from './blocks/Wave2D';
import { groupChanges } from './blocks/wave2dRules';
import { statusFallback, type AskRequest } from './decode';
import { CaptureCard } from './CaptureForms';
import { Interaction, isBusy, type TurnWork } from './Interactions';
import type { Turn } from './useConversation';

interface Props {
  turns: Turn[];
  header: React.ReactElement | null;
  /** The person's homes, for an answer that asks which home it is about. */
  homes?: Array<{ id: string; label: string }>;
  onAsk(request: AskRequest): void;
  onCheckAgain(turn: Extract<Turn, { state: 'pending' }>): void;
  onRetry(question: string): void;
  onAct?(turnId: string, executionId: string, action: ExecutionAction, body: Record<string, unknown>): void;
  onCheckAgainAction?(turnId: string, resend?: boolean): void;
  /** Answers an earlier operation still holds (`scopeOf`): only their own step is disabled, not what else they offer. */
  held?: ReadonlySet<string>;
  /** The answer a link or notification was about: scrolled to once it is here. */
  focusId?: string | null;
}

export function Thread({ turns, header, homes = [], onAsk, onCheckAgain, onRetry, onAct = () => undefined, onCheckAgainAction = () => undefined, held, focusId = null }: Props) {
  const theme = useTheme();
  const online = useOnline();
  const list = useRef<FlatList<Turn>>(null);
  const focusIndex = focusId ? turns.findIndex(t => t.id === focusId) : -1;
  const follow = useRef(false);
  const scrolledAway = useRef(false);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (focusIndex >= 0) follow.current = false;
    if (focusIndex > 0) list.current?.scrollToIndex({ index: focusIndex, animated: false });
  }, [focusId, focusIndex]);
  // A new question, its answer, or a conversation just opened: bring the latest question into view once it is laid out.
  // Someone who scrolled away while waiting stays where they are, and a link's own answer comes first.
  const last = turns[turns.length - 1];
  const step = last ? last.id + (last.state === 'sending' ? ':sending' : '') : null;
  if (seen.current !== step) {
    const answered = step !== null && seen.current === step + ':sending';
    if (!answered) scrolledAway.current = false;
    const asked = answered || last?.state === 'sending';
    follow.current = turns.length > 1 && (asked || focusIndex < 0) && !scrolledAway.current;
    seen.current = step;
  }
  const showLatest = () => {
    if (!follow.current || turns.length < 2) return;
    follow.current = false;
    list.current?.scrollToIndex({ index: turns.length - 1, animated: false });
  };
  // Follow-ups come only from the latest answer (web: AskWorkspace follow-up row).
  const latestAnswerId = [...turns].reverse().find(t => t.state === 'answer')?.id;
  return (
    <FlatList
      ref={list}
      testID="conversation"
      onContentSizeChange={showLatest}
      onScrollBeginDrag={() => { scrolledAway.current = true; follow.current = false; }}
      // Answers above it were not measured yet: go near it, which measures them, then to it.
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
        setTimeout(() => { if (index < turns.length) list.current?.scrollToIndex({ index, animated: false }); }, 100);
      }}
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
              <Pressable accessibilityRole="button" disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onCheckAgain(turn)} style={[styles.button, { borderColor: theme.control, opacity: online ? 1 : 0.5 }]}>
                <Text style={[styles.buttonText, { color: theme.text }]}>Check again</Text>
              </Pressable>
            </View>
          ) : null}
          {turn.state === 'rejected' ? (
            <View style={styles.gap}>
              <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.critical }]}>{turn.message}</Text>
              <Pressable accessibilityRole="button" disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onRetry(turn.question)} style={[styles.button, { borderColor: theme.control, opacity: online ? 1 : 0.5 }]}>
                <Text style={[styles.buttonText, { color: theme.text }]}>Ask again</Text>
              </Pressable>
            </View>
          ) : null}
          {turn.state === 'answer' ? (() => {
            const { answer } = turn;
            const inFlight = isBusy(turn.work);
            const busy = inFlight || !online;
            const work: TurnWork | undefined = inFlight ? turn.work
              : held?.has(`action:${answer.executionId}`) ? { state: 'held' } : online ? turn.work : { state: 'offline' };
            const showFallback = !answer.blocks.length && !answer.confirmation && statusFallback(answer.status);
            return (
              <View style={styles.gap} accessibilityLiveRegion="polite">
                {groupChanges(answer.blocks).map(group => (group.kind === 'changes' ? (
                  <ChangeSummaryList key={group.id} blocks={group.blocks} onAsk={onAsk} executionId={answer.executionId} busy={busy}
                    propertyId={answer.property?.id} pendingUnsupported={answer.unsupported.pendingKinds.length > 0} />
                ) : (
                  <BlockView key={group.block.id} block={group.block} onAsk={onAsk} executionId={answer.executionId} busy={busy} propertyId={answer.property?.id}
                    pendingUnsupported={answer.unsupported.pendingKinds.length > 0}
                    onRetry={() => onRetry(turn.question)} />
                )))}
                <ExportDownloads answer={answer} />
                {showFallback ? <Text style={[styles.body, { color: theme.text }]}>{showFallback}</Text> : null}
                <Interaction answer={answer} work={work} homes={homes}
                  onAct={(action, body) => onAct(turn.id, answer.executionId, action, body)}
                  onCheckAgain={resend => onCheckAgainAction(turn.id, resend)} />
                {answer.captures.map(form => (
                  // A refreshed record (new context version, or problems from the last save) starts the form from the server's values.
                  <CaptureCard key={`${form.request.requirementId}:${form.request.expectedContextVersion}:${form.kind === 'editor' ? JSON.stringify(form.editor.errors ?? {}) : ''}`}
                    form={form} work={work}
                    onAct={(action, body) => onAct(turn.id, answer.executionId, action, body)}
                    onCheckAgain={resend => onCheckAgainAction(turn.id, resend)} />
                ))}
                <UpdateNotice {...answer.unsupported} />
                {turn.id === latestAnswerId && answer.followUps.length ? (
                  <View style={styles.suggestions}>
                    {answer.followUps.map(followUp => (
                      <Pressable key={followUp.key} accessibilityRole="button" accessibilityHint="Asks this" disabled={busy}
                        onPress={() => onAsk(followUp.request)}
                        style={[styles.suggestion, { borderColor: theme.control, backgroundColor: theme.surface, opacity: busy ? 0.5 : 1 }]}>
                        <Text style={[styles.small, { color: theme.text }]}>{followUp.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })() : null}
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
