import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import type { AskRequest, DecodedAnswer } from './decode';

/** Done and Snooze: one tap, with a moment to take it back before anything is sent. */
export type QuickKind = 'done' | 'snooze';

/** Marking a maintenance task done, in the words the server reads. */
export const COMPLETE_TASK_MESSAGE = 'Complete this maintenance task.';
/** Snoozing a maintenance task's reminders, in the words the server reads (no date in it, so its due date is not touched). */
export const SNOOZE_TASK_MESSAGE = 'Snooze reminders for this maintenance task for one week.';
export const SNOOZE_CAPTURE_KEY = 'WORK_ITEM_SNOOZE';
/** What a form on the way is answered with: a week, as the button says. */
export const PRESET: Record<string, Record<string, unknown>> = { [SNOOZE_CAPTURE_KEY]: { snooze: 'ONE_WEEK' } };

/** The kind a request is, when it is a declared button for one known record. Anything else, or typed words, is asked as usual. */
export function quickKind(request: AskRequest): QuickKind | null {
  const launch = request.launchContext;
  if (!launch?.entityId) return null;
  const is = (operationId: string, entityType: string, message: string) => launch.operationId === operationId && launch.entityType === entityType && request.message.trim() === message;
  if (is('MAINTENANCE_TASK_COMPLETE', 'MAINTENANCE_TASK', COMPLETE_TASK_MESSAGE)) return 'done';
  if (is('MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TASK', SNOOZE_TASK_MESSAGE) || is('HOME_WORK_ITEM_COMMAND', 'OPERATIONAL_WORK_ITEM', 'Snooze this work item.')) return 'snooze';
  return null;
}

const CONFIRMS: Record<QuickKind, readonly string[]> = { done: ['Mark complete'], snooze: ['Snooze it', 'Confirm snooze reminders for'] };

/**
 * Whether a review is only asking for the yes the person gave by tapping. One that is about another record, needs a detail, or has
 * different words than expected is shown to them instead.
 */
export function confirmsQuick(kind: QuickKind, request: AskRequest, answer: DecodedAnswer): boolean {
  const c = answer.confirmation;
  if (answer.status !== 'NEEDS_CONFIRMATION' || !c || Date.parse(c.expiresAt) <= Date.now()) return false;
  if (c.editableFields.length || !CONFIRMS[kind].includes(c.confirmLabel)) return false;
  return request.launchContext?.entityType !== 'MAINTENANCE_TASK' || c.confirmationId.includes(request.launchContext.entityId!);
}

export type QuickResult =
  /** Saved. `detail`: what to know about it ("Next due March 3, 2027"). */
  | { kind: 'saved'; detail?: string }
  /** It needs the person: the answer is in the conversation. */
  | { kind: 'shown' }
  /** Not saved, and there is no conversation on screen to show it in. */
  | { kind: 'lost' };

export interface QuickState { key: string; kind: QuickKind; phase: 'waiting' | 'saving' | 'saved' | 'lost'; detail?: string; request: AskRequest }

export const quickKey = (executionId: string | undefined, entityId: string | undefined) => `${executionId ?? ''}:${entityId ?? ''}`;
/** Rows already dealt with in the answer they are in. */
export const QuickMarks = createContext<Readonly<Record<string, QuickKind>>>({});
export const useQuickMark = (executionId: string, entityId: string) => useContext(QuickMarks)[quickKey(executionId, entityId)] ?? null;

export const HOLD_MS = 5000;
/** Someone listening needs longer to hear it and reach the button. */
export const HOLD_SPOKEN_MS = 12_000;
const SHOWN_MS = 3500;

/**
 * Holds a tapped Done or Snooze for a few seconds, then sends it. Completing a task moves its next due date, which nothing on the server
 * can put back, so Undo works by not having sent it yet. Leaving the app, or tapping another, sends the one that is waiting.
 */
export function useQuickAction(run: (kind: QuickKind, request: AskRequest) => Promise<QuickResult>) {
  const [state, setState] = useState<QuickState | null>(null);
  const [marks, setMarks] = useState<Record<string, QuickKind>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The one waiting, with the way to send it as it was when it was tapped (its home, its conversation). */
  const waiting = useRef<{ state: QuickState; run: typeof run } | null>(null);
  const alive = useRef(true);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  const unmark = (key: string) => setMarks(({ [key]: _, ...rest }) => rest);

  const send = useCallback(async () => {
    const held = waiting.current;
    if (!held) return;
    waiting.current = null;
    stop();
    const mine = (s: QuickState | null) => s?.key === held.state.key && s.phase === 'saving';
    if (alive.current) setState({ ...held.state, phase: 'saving' });
    const result = await held.run(held.state.kind, held.state.request).catch((): QuickResult => ({ kind: 'lost' }));
    if (!alive.current) return;
    if (result.kind !== 'saved') unmark(held.state.key);
    setState(s => (!mine(s) ? s : result.kind === 'shown' ? null : { ...held.state, phase: result.kind, detail: result.kind === 'saved' ? result.detail : undefined }));
  }, []);

  const start = useCallback((request: AskRequest): boolean => {
    const kind = quickKind(request);
    if (!kind) return false;
    void send();
    const next: QuickState = { key: quickKey(request.launchContext?.sourceExecutionId, request.launchContext?.entityId), kind, phase: 'waiting', request };
    waiting.current = { state: next, run };
    setMarks(m => ({ ...m, [next.key]: kind }));
    setState(next);
    const hold = (ms: number) => { stop(); timer.current = setTimeout(() => void send(), ms); };
    hold(HOLD_MS);
    void AccessibilityInfo.isScreenReaderEnabled().then(on => { if (on && waiting.current?.state === next) hold(HOLD_SPOKEN_MS); }).catch(() => undefined);
    return true;
  }, [run, send]);

  /** Take it back: nothing was sent. Returns what it was. */
  const undo = useCallback((): AskRequest | null => {
    const held = waiting.current;
    if (!held) return null;
    waiting.current = null;
    stop();
    unmark(held.state.key);
    setState(null);
    return held.state.request;
  }, []);

  // What it said goes away by itself.
  const over = state?.phase === 'saved' || state?.phase === 'lost' ? state : null;
  useEffect(() => {
    if (!over) return;
    const away = setTimeout(() => setState(s => (s === over ? null : s)), over.phase === 'lost' ? SHOWN_MS * 2 : SHOWN_MS);
    return () => clearTimeout(away);
  }, [over]);
  useEffect(() => {
    alive.current = true;
    const leaving = AppState.addEventListener('change', next => { if (next === 'background') void send(); });
    return () => { alive.current = false; leaving.remove(); void send(); };
  }, [send]);

  return { state, marks, start, undo };
}
