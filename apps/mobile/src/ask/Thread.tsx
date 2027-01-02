import { askedText } from './plainWords';
import { changesPeriod } from './refine';
import { useUploadHome } from './UploadHome';
import { PhotoPlan } from './PhotoPlan';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ExportDownloads } from '../documents/DocumentViews';
import type { ExecutionAction } from '../api/endpoints';
import { useOnline } from '../state/connection';
import { Reveal } from '../ui/Reveal';
import { TOUCH, useTheme } from '../ui/theme';
import { BlockView, UpdateNotice } from './blocks/Blocks';
import { ChangeSummaryList } from './blocks/Wave2D';
import { groupChanges } from './blocks/wave2dRules';
import { AboutAnswer, AskNext, ShareAnswer, shareAnswer } from './AnswerFooter';
import { arrange, isNews, stoppedLine } from './answerLayout';
import { shareText } from './shareText';
import { JustNowContext } from '../ui/DoneMark';
import { statusFallback, type AskRequest } from './decode';
import { CaptureCard } from './CaptureForms';
import { stepOf } from './capture';
import { Interaction, isBusy, type TurnWork } from './Interactions';
import { Thinking } from './Thinking';
import type { Turn } from './useConversation';
import { askedFrom, ExploreScreen, type ExplorePage } from './Explore';
import { Icon } from '../ui/Icon';

interface Props {
  turns: Turn[];
  /** Space the floating header and message bar cover, so nothing rests under them. */
  insets?: { top: number; bottom: number };
  /** The person's homes, for an answer that asks which home it is about. */
  homes?: Array<{ id: string; label: string }>;
  /** True while the active property is being purchased (pre-closing). */
  buying?: boolean;
  onAsk(request: AskRequest): void;
  /** A filter chosen on one answer's list. Without it, a filter is asked like any other question. */
  onRefine?(turnId: string, request: AskRequest): void;
  onCheckAgain(turn: Extract<Turn, { state: 'pending' }>): void;
  onRetry(question: string): void;
  onAct?(turnId: string, executionId: string, action: ExecutionAction, body: Record<string, unknown>): void;
  onCheckAgainAction?(turnId: string, resend?: boolean): void;
  /** Answers an earlier operation still holds (`scopeOf`): only their own step is disabled, not what else they offer. */
  held?: ReadonlySet<string>;
  /** The answer a link or notification was about: scrolled to once it is here. */
  focusId?: string | null;
}

const SETTLE_MS = 60;
/** With more parts than this, the end of an answer is several screens away. */
const LONG_ANSWER = 4;

const NO_INSETS = { top: 0, bottom: 0 };

export function Thread({ turns, insets = NO_INSETS, homes = [], buying = false, onAsk, onRefine, onCheckAgain, onRetry, onAct = () => undefined, onCheckAgainAction = () => undefined, held, focusId = null }: Props) {
  const theme = useTheme();
  const activeHome = useUploadHome();
  const online = useOnline();
  const [explore, setExplore] = useState<ExplorePage | null>(null);
  const list = useRef<FlatList<Turn>>(null);
  /** For each review, what opens the form it came from. */
  const openers = useRef(new Map<string, { current: (() => void) | null }>());
  const top = useRef(insets.top);
  top.current = insets.top;
  const goTo = (index: number) => list.current?.scrollToIndex({ index, viewOffset: top.current, animated: false });
  const focusIndex = focusId ? turns.findIndex(t => t.id === focusId || (t.state === 'answer' && t.answer.executionId === focusId)) : -1;
  const follow = useRef(false);
  const scrolledAway = useRef(false);
  const seen = useRef<string | null>(null);
  const opened = useRef(0);
  const settling = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retrying = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopTimers = () => { for (const timer of [settling, retrying]) if (timer.current) clearTimeout(timer.current); };
  useEffect(() => stopTimers, []);
  useEffect(() => {
    if (focusIndex < 0) return;
    follow.current = false;
    scrolledAway.current = false;
    if (focusIndex > 0) goTo(focusIndex);
  }, [focusId, focusIndex]);
  // A new question, its answer, or a conversation just opened: bring the latest question into view once it is laid out.
  // Someone who scrolled away while waiting stays where they are, and a link's own answer comes first.
  const last = turns[turns.length - 1];
  const needsConfirm = Boolean(last?.state === 'answer' && (last.answer.confirmation || last.answer.clarification));
  const step = last ? last.id + (last.state === 'sending' ? ':sending' : needsConfirm ? ':confirm' : '') : null;
  if (seen.current !== step) {
    const answered = step !== null && seen.current === step + ':sending';
    const asked = answered || last?.state === 'sending' || needsConfirm;
    if (!answered) scrolledAway.current = false;
    // Another conversation: a fresh list. The old one's measurements would send this one to the wrong place.
    if (!asked) opened.current += 1;
    follow.current = (turns.length > 1 || needsConfirm) && (asked || focusIndex < 0) && !scrolledAway.current;
    seen.current = step;
  }
  // Answers waited for on this screen settle in; a conversation opened from history is just there.
  const live = useRef(new Set<string>());
  const steps = useRef(new Map<string, number>());
  // So does one the person just acted on.
  for (const turn of turns) if (turn.state === 'sending' || (turn.state === 'answer' && turn.work?.state === 'working')) live.current.add(turn.id);
  const latest = useRef(0);
  latest.current = turns.length - 1;
  // The list reports its new size before its rows' new places (the last answer's follow-ups go when the next arrives),
  // so wait until the size is quiet.
  const showLatest = () => {
    if (!follow.current) return;
    if (latest.current < 1 && !needsConfirm) return;
    if (settling.current) clearTimeout(settling.current);
    settling.current = setTimeout(() => {
      if (!follow.current) return;
      follow.current = false;
      if (needsConfirm) list.current?.scrollToEnd({ animated: true });
      else if (latest.current >= 1) goTo(latest.current);
    }, SETTLE_MS);
  };
  // Follow-ups come only from the latest answer (web: AskWorkspace follow-up row).
  const latestAnswerId = [...turns].reverse().find(t => t.state === 'answer')?.id;
  return (
    <>
    <FlatList
      key={opened.current}
      ref={list}
      testID="conversation"
      onContentSizeChange={showLatest}
      onScrollBeginDrag={() => { scrolledAway.current = true; follow.current = false; stopTimers(); }}
      // Answers above it were not measured yet: go near it, which measures them, then to it.
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
        if (retrying.current) clearTimeout(retrying.current);
        retrying.current = setTimeout(() => { if (index <= latest.current) goTo(index); }, 100);
      }}
      data={turns}
      keyExtractor={turn => turn.id}
      contentContainerStyle={[styles.list, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 104 }]}
      scrollIndicatorInsets={insets}
      keyboardShouldPersistTaps="handled"
      renderItem={({ item: turn }) => (
        <View style={styles.turn}>
          <View accessible accessibilityLabel={'You asked: ' + askedText(turn.question)} style={[styles.question, { backgroundColor: theme.tint }]}>
            <Text style={[styles.body, { color: theme.onTint }]}>{askedText(turn.question)}</Text>
          </View>
          {turn.state === 'sending' ? (
            <Thinking />
          ) : null}
          {turn.state === 'pending' ? (
            <View style={styles.gap}>
              <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.text }]}>
                We lost the connection before the answer arrived. Your question wasn’t sent twice.
              </Text>
              <Pressable accessibilityRole="button" disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onCheckAgain(turn)} style={[styles.button, { backgroundColor: theme.tint, opacity: online ? 1 : 0.5 }]}>
                <Text style={[styles.buttonText, { color: theme.onTint }]}>Check again</Text>
              </Pressable>
            </View>
          ) : null}
          {turn.state === 'rejected' ? (
            <View style={styles.gap}>
              <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.critical }]}>{turn.message}</Text>
              <Pressable accessibilityRole="button" disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onRetry(turn.question)} style={[styles.button, { backgroundColor: theme.tint, opacity: online ? 1 : 0.5 }]}>
                <Text style={[styles.buttonText, { color: theme.onTint }]}>Ask again</Text>
              </Pressable>
            </View>
          ) : null}
          {turn.state === 'answer' ? (() => {
            const { answer } = turn;
            const inFlight = isBusy(turn.work);
            const busy = inFlight || !!turn.refining || !online;
            const work: TurnWork | undefined = inFlight ? turn.work
              : held?.has(`action:${answer.executionId}`) ? { state: 'held' } : online ? turn.work : { state: 'offline' };
            const stopped = stoppedLine(answer);
            // Asked from Explore: the way back to that page, kept through what follows until something else is asked from there.
            const from = turn.id === latestAnswerId ? askedFrom(activeHome, turns.map(t => t.question)) : null;
            const wayBack = from ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${from}`} accessibilityHint="Opens Explore where you left it" onPress={() => setExplore({ at: 'all' })} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]}>
                <Icon name="back" size={18} color={theme.brand} /><Text style={[styles.buttonText, { color: theme.brand }]}>Back to {from}</Text>
              </Pressable>
            ) : null;
            if (stopped) return <><Text accessibilityLiveRegion="polite" style={[styles.stopped, { color: theme.muted }]}>{stopped}</Text>{wayBack}</>;
            const { main, notes, panel, counted } = arrange(answer.blocks, !!answer.confirmation || answer.captures.length > 0);
            const inPlace = (request: AskRequest) => (onRefine && changesPeriod(answer, request.message) ? onRefine(turn.id, request) : onAsk(request));
            const opener = openers.current.get(turn.id) ?? { current: null };
            openers.current.set(turn.id, opener);
            const updating = !!turn.refining && changesPeriod(answer, turn.refining);
            const shared = { onAsk: inPlace, executionId: answer.executionId, busy, buying, propertyId: answer.property?.id, pendingUnsupported: answer.unsupported.pendingKinds.length > 0,
              onRefine: onRefine && ((request: AskRequest) => onRefine(turn.id, request)), refining: turn.refining, refineFailed: turn.refineFailed };
            // The question itself is asked in the card below; a summary that only announces it would ask twice.
            const wanted = [answer.clarification?.question, answer.confirmation?.title, ...answer.captures.flatMap(c => [c.request.title, c.request.question])];
            const announces = (b: (typeof main)[number]) => b.type === 'SUMMARY' && !b.actions?.length && !b.bullets?.length && wanted.some(Boolean)
              && [b.headline?.trim() || b.title, b.supportLine?.trim() || b.body].every(t => !isNews(t, ...wanted) || /^(?:one|a) (?:more )?(?:quick )?(?:detail|question)s?(?: needed)?$/i.test(t.trim()) || /^nothing is saved until you confirm\.?$/i.test(t.trim()));
            const groups = groupChanges(main.filter(b => !announces(b)));
            const summary = main.find(b => b.type === 'SUMMARY');
            const said = summary?.type === 'SUMMARY' ? [summary.title, summary.body] : undefined;
            const summaryActions = summary?.type === 'SUMMARY' ? (summary.actions ?? []).map(a => a.label.trim().toLowerCase()) : undefined;
            const arrived = live.current.has(turn.id);
            const showFallback = !answer.blocks.length && !answer.confirmation && statusFallback(answer.status);
            const isEmptySummary = (b: (typeof main)[number]) => b.type === 'SUMMARY' && /^no [a-z\s]+(?:yet|in progress|for this home|match these filters)\.?$/i.test((b.headline?.trim() || b.title).trim());
            const emptyOnly = groups.length > 0 && groups.every(g => g.kind === 'block' && (
              g.block.type === 'EMPTY_STATE'
              || g.block.type === 'ERROR_STATE'
              || g.block.type === 'OUTCOME_SUMMARY'
              || (g.block.type === 'SUMMARY' && (g.block.id === 'ask-schema-fallback' || g.block.id === 'answer-unverified' || (answer.status === 'NEEDS_CONTEXT' && /^first,\s/i.test(g.block.title))))
              || (g.block.type === 'BOUNDARY' && /911|immediate danger/i.test(`${g.block.title} ${g.block.body}`))
              || isEmptySummary(g.block)
              || (g.block.type === 'GROUPED_LIST' && g.block.sections.every(s => !s.items.length))
            ));
            const text = emptyOnly ? null : shareText(answer);
            // The review that follows a form is its last step.
            const step = answer.captures.map(stepOf).find(Boolean);
            if (step) steps.current.set(turn.id, step.of);
            return (
              <JustNowContext.Provider value={arrived}>
              {/* Holding any part of the answer that is not itself a button shares it. Never `disabled`: that would switch off everything inside. */}
              <Pressable accessible={false} onLongPress={() => { if (text) shareAnswer(text); }} style={styles.gap} accessibilityLiveRegion="polite">
                {/* A long answer keeps its way back within reach. */}
                {groups.length > LONG_ANSWER ? wayBack : null}
                {updating ? <Text accessibilityLiveRegion="polite" style={[styles.stopped, { color: theme.muted }]}>Updating…</Text> : null}
                {groups.map((group, i) => (
                  <Reveal key={group.kind === 'changes' ? group.id : group.block.id} live={arrived} order={i}>
                    {group.kind === 'changes' ? <ChangeSummaryList blocks={group.blocks} introduced={!!said} {...shared} />
                      : <BlockView block={group.block} panel={group.block.id === panel} counted={counted} later={i > 0} said={said} summaryActions={summaryActions} {...shared} retryable={answer.raw.correctionCapabilities?.retryResponse === true} onRetry={() => onRetry(turn.question)} />}
                  </Reveal>
                ))}
                {activeHome && answer.property?.id === activeHome && answer.blocks.some(b => b.id === 'image-observations') ? (
                  <PhotoPlan key={answer.executionId} answer={answer} disabled={busy || work?.state === 'held'} onAsk={onAsk} />
                ) : null}
                <ExportDownloads answer={answer} />
                {showFallback ? <Text style={[styles.body, { color: theme.text }]}>{showFallback}</Text> : null}
                <Interaction answer={answer} work={work} homes={homes} step={steps.current.get(turn.id)} onEdit={answer.confirmation && answer.captures.length === 1 ? () => opener.current?.() : undefined}
                  onAct={(action, body) => onAct(turn.id, answer.executionId, action, body)}
                  onCheckAgain={resend => onCheckAgainAction(turn.id, resend)} />
                {answer.captures.map(form => {
                  const blocked = answer.confirmation ? undefined : main.find(b => b.type === 'SUMMARY' && b.tone === 'CAUTION' && /-blocked$/.test(b.id ?? ''));
                  return (
                  // A refreshed record (new context version, or problems from the last save) or a new review starts the form from the server's values.
                  <CaptureCard key={`${form.request.requirementId}:${form.request.expectedContextVersion}:${form.kind === 'editor' ? JSON.stringify(form.editor.errors ?? {}) : ''}:${answer.confirmation ? answer.confirmation.expiresAt : ''}`}
                    form={form} work={work} opener={answer.confirmation && answer.captures.length === 1 ? opener : undefined} notice={blocked?.type === 'SUMMARY' ? blocked.body : undefined} sheet={answer.confirmation ? 'beside' : arrived && turn.id === latestAnswerId ? 'open' : 'closed'}
                    onAct={(action, body) => onAct(turn.id, answer.executionId, action, body)}
                    onCheckAgain={resend => onCheckAgainAction(turn.id, resend)} />
                  );
                })}
                <UpdateNotice {...answer.unsupported} />
                {notes.length ? <Reveal live={arrived} order={groups.length}><AboutAnswer notes={notes} {...shared} /></Reveal> : null}
                {text ? <ShareAnswer text={text} /> : null}
                {(() => {
                  const followUps = buying ? answer.followUps.filter(f => !/how complete is my home record/i.test(f.label)) : answer.followUps;
                  return turn.id === latestAnswerId && followUps.length ? (
                    <Reveal live={arrived} order={groups.length + 1}><AskNext followUps={followUps} disabled={busy} onAsk={onAsk} /></Reveal>
                  ) : null;
                })()}
                {wayBack}
              </Pressable>
              </JustNowContext.Provider>
            );
          })() : null}
        </View>
      )}
    />
    {activeHome ? <ExploreScreen start={explore} propertyId={activeHome} onAsk={onAsk} onClose={() => setExplore(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 16, gap: 24 },
  turn: { gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' },
  question: { alignSelf: 'flex-end', maxWidth: '86%', borderRadius: 22, borderBottomRightRadius: 7, paddingHorizontal: 16, paddingVertical: 11 },
  body: { fontSize: 16, lineHeight: 22 },
  stopped: { fontSize: 15, lineHeight: 21, paddingHorizontal: 4 },
  gap: { gap: 14 },
  back: { minHeight: TOUCH, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  button: { minHeight: TOUCH, alignSelf: 'flex-start', borderRadius: TOUCH / 2, paddingHorizontal: 18, justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
});
