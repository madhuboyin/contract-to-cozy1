import { haptics } from '../ui/haptics';
import { QueryClientContext } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { ApiError } from '../api/errors';
import { nativeMedia } from '../media/nativeMedia';
import { prepareUpload, UploadRejected, type PickedFile } from '../media/prepareUpload';
import { NOT_SAVED, pendingOperations, STILL_OUTSTANDING, type SaveResult } from '../state/pendingOperations';
import { record } from '../observability/telemetry';
import { api } from '../services';
import { registerPurge } from '../state/purge';
import type { ExecutionAction } from '../api/endpoints';
import {
  actOnExecution, bindExecution, bindOutcome, checkAction, needsReview, resendAction, type ActInput, type ActOutcome,
} from './act';
import { checkAttachment, LIVE_ATTACHMENT, uploadAttachment, type AttachedFile, type AttachInput, type AttachOutcome } from './attachments';
import { decodeExecution, type AskRequest, type DecodedAnswer } from './decode';
import { NO_HOME } from './buying';
import { captureBody } from './capture';
import type { TurnWork } from './Interactions';
import { confirmsQuick, PRESET, type QuickKind, type QuickResult } from './quickAction';
import { foldFilters, sameList } from './refine';
import { checkOperation, sendAskMessage, type SendInput } from './send';

// Routes whose body carries an idempotency key; the recovery ledger requires it to equal the operation ID.
const KEYED_ACTIONS = new Set<ExecutionAction>(['confirm', 'clarifications', 'captures']);

export type Turn =
  | { id: string; question: string; state: 'sending' }
  /** `revision` is the one read with `answer`; an action names it, and none is sent while it is missing. */
  | { id: string; question: string; state: 'answer'; answer: DecodedAnswer; revision?: string; work?: TurnWork; retry?: ActInput;
    /** The filter being applied to this answer's list, and whether the last one could not be. */
    refining?: string; refineFailed?: boolean }
  | { id: string; question: string; state: 'pending'; input: SendInput }
  | { id: string; question: string; state: 'rejected'; message: string };

export type { AttachedFile };
export type UploadState = 'pending' | 'unresolved' | null;

const REVIEW_AGAIN = 'Here is the latest version. Review it, then try again.';
const NOT_CHECKED = 'We couldn’t check the latest version. Try again.';

/**
 * One Ask conversation for one home, or (`shopping`) about none, for someone looking to buy. Drafts, turns and attachments are purged on sign-out. `accountId` (the
 * signed-in person) scopes the operations kept on the device until their outcome is known; without it none is sent.
 */
export function useConversation(propertyId: string | null, accountId: string | null, shopping = false) {
  // Nothing is asked until there is a home, or the person said they are looking for one.
  const ready = !!propertyId || shopping;
  const reads = useContext(QueryClientContext);
  /** Something was saved: the purchase as it was read before is out of date, so Home reads it again rather than showing it first. */
  const savedSomething = useCallback(() => reads?.removeQueries({ queryKey: ['purchase'] }), [reads]);
  const [sessionId, setSessionId] = useState(() => randomUUID());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [attached, setAttached] = useState<AttachedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadState>(null);
  // The one upload whose outcome is not known yet. No other file is uploaded until it is settled.
  const pendingUpload = useRef<AttachInput | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const alive = useRef(true);
  // Bumped on every reset (new conversation, home switch, purge); late results from an older one are dropped.
  const generation = useRef(0);
  // Answers with an action (or the read of their revision) in flight. Checked synchronously: a second tap in the
  // same tick, before the disabled state renders, would otherwise send a second intent whose conflict could
  // overwrite the first one's result.
  const busyTurns = useRef(new Set<string>());
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  // Operations this conversation is settling; a reset hands them back to launch reconciliation.
  const tracked = useRef(new Set<string>());
  // Those with a request on the wire. They are handed back only once it returns: until then a lookup could find
  // no record of a request that is about to arrive, and an upload still needs its file.
  const flying = useRef(new Set<string>());

  const dropUpload = useCallback(async (input: AttachInput | null) => {
    if (!input) return;
    if (pendingUpload.current?.operationId === input.operationId) pendingUpload.current = null;
    if (input.file.temporary) await nativeMedia.remove(input.file.uri).catch(() => undefined);
  }, []);

  /** This conversation is leaving the screen: launch reconciliation takes over what it had not settled. */
  const handOff = useCallback(() => {
    for (const id of tracked.current) if (!flying.current.has(id)) pendingOperations.release(id);
    tracked.current.clear();
    const upload = pendingUpload.current;
    pendingUpload.current = null;
    if (upload && !flying.current.has(upload.operationId)) void dropUpload(upload);
    setUploadError(null);
    setUploadState(null);
  }, [dropUpload]);

  const reset = useCallback(() => {
    generation.current += 1;
    handOff();
    setSessionId(randomUUID());
    setTurns([]);
    setDraft('');
    setAttached([]);
  }, [handOff]);

  const track = useCallback((entry: { operationId: string; kind: 'action' | 'attachment'; resourceId: string | null; sessionId: string; operation: string; expectedRevision?: string }) => {
    if (!accountId || !ready) return Promise.resolve<SaveResult>('failed');
    tracked.current.add(entry.operationId);
    return pendingOperations.save({ ...entry, accountId, propertyId: propertyId ?? NO_HOME, createdAt: Date.now() });
  }, [accountId, propertyId, ready]);

  const untrack = useCallback((operationId: string) => {
    tracked.current.delete(operationId);
    return pendingOperations.remove(operationId);
  }, []);

  useEffect(() => {
    alive.current = true;
    const unregister = registerPurge(reset);
    return () => { alive.current = false; generation.current += 1; handOff(); unregister(); };
  }, [reset, handOff]);

  // Switching homes starts a fresh conversation.
  useEffect(() => { reset(); }, [propertyId, shopping, reset]);

  /**
   * Read an answer that waits on the person together with its revision, and show that read. The answer's controls
   * stay busy until it is bound, so nothing is sent against an answer whose revision is unknown.
   */
  const bindTurn = useCallback(async (turnId: string, executionId: string, started: number) => {
    if (busyTurns.current.has(turnId)) return;
    busyTurns.current.add(turnId);
    const current = () => alive.current && started === generation.current;
    setTurns(list => list.map(t => (t.id === turnId && t.state === 'answer' ? { ...t, work: t.work ?? { state: 'working' } } : t)));
    try {
      const bound = await bindExecution(api.ask, executionId).catch(() => null);
      if (!current()) return;
      setTurns(list => list.map(t => {
        if (t.id !== turnId || t.state !== 'answer') return t;
        const work = t.work?.state === 'working' ? undefined : t.work;
        return bound ? { ...t, answer: bound.answer, revision: bound.revision, work } : { ...t, work };
      }));
    } finally {
      busyTurns.current.delete(turnId);
    }
  }, []);

  const settle = useCallback((id: string, question: string, outcome: Awaited<ReturnType<typeof sendAskMessage>>, input: SendInput, started: number) => {
    if (!alive.current || started !== generation.current) return;
    setTurns(current => current.map(turn => {
      if (turn.id !== id) return turn;
      if (outcome.kind === 'answer') return { id, question, state: 'answer', answer: outcome.answer };
      if (outcome.kind === 'pending') return { id, question, state: 'pending', input };
      return { id, question, state: 'rejected', message: outcome.error.message };
    }));
    if (outcome.kind === 'rejected') haptics.failed();
    if (outcome.kind === 'answer' && needsReview(outcome.answer)) void bindTurn(id, outcome.answer.executionId, started);
    if (outcome.kind === 'answer') {
      const { blockTypes, pendingKinds } = outcome.answer.unsupported;
      if (blockTypes.length || pendingKinds.length) {
        for (const blockType of blockTypes) record('ask_unsupported', { blockType });
        for (const pendingKind of pendingKinds) record('ask_unsupported', { pendingKind });
      }
    }
  }, [bindTurn]);

  /** `fresh`: in a new conversation with this ID, leaving what is being typed alone. */
  const send = useCallback(async (request: string | AskRequest, fresh?: string) => {
    const { message: raw, ...context } = typeof request === 'string' ? { message: request } : request;
    const message = raw.trim();
    if (!message || !ready) return false;
    // One operation ID per intent, reused for every attempt at it.
    const id = randomUUID();
    const started = generation.current;
    const input: SendInput = { ...context, operationId: id, sessionId: fresh ?? sessionId, message, propertyId };
    haptics.tap();
    setTurns(current => [...current, { id, question: message, state: 'sending' }]);
    if (!fresh) setDraft('');
    const startedAt = Date.now();
    const outcome = await sendAskMessage(api.ask, input).catch(error => ({
      kind: 'rejected' as const, error: error instanceof ApiError ? error : new ApiError('Something went wrong.', 500),
    }));
    record('ask_latency', {
      durationMs: Date.now() - startedAt, outcome: outcome.kind,
      ...(outcome.kind === 'rejected' ? { code: outcome.error.code ?? String(outcome.error.status), correlationId: outcome.error.correlationId } : {}),
    });
    settle(id, message, outcome, input, started);
    // Whether its answer is on screen.
    return outcome.kind === 'answer' && alive.current && started === generation.current;
  }, [propertyId, ready, sessionId, settle]);

  /** Ask in a new conversation (a tapped notification or link); the current one stays in history. */
  const askFresh = useCallback((request: AskRequest) => {
    const id = randomUUID();
    generation.current += 1;
    handOff();
    setSessionId(id);
    setTurns([]);
    setAttached([]);
    return send(request, id);
  }, [handOff, send]);

  /**
   * A read shown in place (web `presentInConversation: false`): sent in this conversation's session, so the server
   * keeps its history and context, but not added as a turn. Null when it did not produce an answer.
   */
  const readInPlace = useCallback(async (request: AskRequest): Promise<DecodedAnswer | null> => {
    if (!ready) return null;
    const started = generation.current;
    const input: SendInput = { ...request, operationId: randomUUID(), sessionId, propertyId };
    const outcome = await sendAskMessage(api.ask, input).catch(() => null);
    if (!alive.current || started !== generation.current || outcome?.kind !== 'answer') return null;
    return outcome.answer;
  }, [propertyId, ready, sessionId]);

  /**
   * A filter or order chosen on a list: the answer it is on is replaced when the new one arrives, and stays as it was when
   * none does. An answer that is not the same list becomes an ordinary turn.
   */
  const refine = useCallback(async (turnId: string, request: AskRequest) => {
    const turn = turnsRef.current.find(t => t.id === turnId);
    if (!ready || !turn || turn.state !== 'answer' || turn.retry || busyTurns.current.has(turnId)) return;
    busyTurns.current.add(turnId);
    const started = generation.current;
    const update = (change: Partial<Extract<Turn, { state: 'answer' }>>) => setTurns(list => list.map(t => (t.id === turnId && t.state === 'answer' ? { ...t, ...change } : t)));
    const input: SendInput = { ...request, operationId: randomUUID(), sessionId, propertyId };
    haptics.choose();
    update({ refining: request.message, refineFailed: false });
    const outcome = await sendAskMessage(api.ask, input).catch(() => null);
    busyTurns.current.delete(turnId);
    if (!alive.current || started !== generation.current) return;
    if (outcome?.kind !== 'answer') {
      haptics.failed();
      update({ refining: undefined, refineFailed: true });
      return;
    }
    const { answer } = outcome;
    if (!sameList(turn.answer, answer)) {
      update({ refining: undefined });
      setTurns(list => [...list, { id: input.operationId, question: request.message, state: 'sending' }]);
      settle(input.operationId, request.message, outcome, input, started);
      return;
    }
    update({ answer, revision: undefined, work: undefined, refining: undefined });
    const summary = answer.blocks.find(b => b.type === 'SUMMARY');
    if (summary?.type === 'SUMMARY') AccessibilityInfo.announceForAccessibility(summary.headline?.trim() || summary.title);
    if (needsReview(answer)) void bindTurn(turnId, answer.executionId, started);
  }, [propertyId, ready, sessionId, settle, bindTurn]);

  const checkAgain = useCallback(async (turn: Extract<Turn, { state: 'pending' }>) => {
    const started = generation.current;
    setTurns(current => current.map(t => (t.id === turn.id ? { id: t.id, question: t.question, state: 'sending' } : t)));
    settle(turn.id, turn.question, await checkOperation(api.ask, turn.input, true), turn.input, started);
  }, [settle]);

  /** `opened`: it is on screen (not when another one superseded it); `files`: its attached files were read too. */
  const openSession = useCallback(async (id: string): Promise<{ opened: boolean; files: boolean }> => {
    const started = ++generation.current;
    setLoadingSession(true);
    try {
      const { executions } = await api.ask.session(id);
      // The person opened another conversation or switched homes while this one loaded.
      if (started !== generation.current) return { opened: false, files: false };
      const read: Turn[] = [];
      for (const execution of executions) {
        const answer = decodeExecution(execution);
        if (answer) read.push({ id: answer.executionId, question: answer.question, state: 'answer', answer });
      }
      const restored = foldFilters(read);
      handOff();
      setSessionId(id);
      setTurns(restored);
      setDraft('');
      setAttached([]);
      for (const turn of restored) {
        if (turn.state === 'answer' && needsReview(turn.answer)) void bindTurn(turn.id, turn.answer.executionId, started);
      }
      // Files attached earlier in this conversation still apply to its next messages.
      const files = await api.ask.attachments(id).catch(() => null);
      if (files && started === generation.current) {
        setAttached(files.attachments.filter(f => LIVE_ATTACHMENT.has(f.state)).map(f => ({ id: f.id, name: f.fileName })));
      }
      const current = started === generation.current;
      return { opened: current, files: current && !!files };
    } finally {
      if (alive.current) setLoadingSession(false);
    }
  }, [bindTurn, handOff]);

  /** Show an upload's outcome. A settled one is forgotten and its temporary file removed; an open one keeps both. */
  const settleUpload = useCallback(async (input: AttachInput, outcome: AttachOutcome, started: number) => {
    const settled = outcome.kind === 'attached' || outcome.kind === 'failed';
    if (settled) {
      void untrack(input.operationId);
      await dropUpload(input);
    }
    if (outcome.kind === 'failed') record('upload_failure', { reason: outcome.code ?? 'UNKNOWN', correlationId: outcome.correlationId ?? null });
    if (!alive.current || started !== generation.current) {
      if (!settled) { pendingOperations.release(input.operationId); await dropUpload(input); }
      return;
    }
    setUploadState(settled ? null : outcome.kind as 'pending' | 'unresolved');
    if (outcome.kind === 'attached') {
      haptics.tap();
      setAttached(list => (list.some(f => f.id === outcome.file.id) ? list : [...list, outcome.file]));
    } else if (outcome.kind === 'failed') {
      haptics.failed();
      setUploadError(outcome.message);
    }
  }, [untrack, dropUpload]);

  const runUpload = useCallback(async (input: AttachInput, run: typeof uploadAttachment, started: number) => {
    setUploadError(null);
    setUploading(true);
    try {
      flying.current.add(input.operationId);
      const outcome = await run(api.ask, input).catch((): AttachOutcome => ({ kind: 'unresolved' }));
      flying.current.delete(input.operationId);
      await settleUpload(input, outcome, started);
    } finally {
      if (alive.current) setUploading(false);
    }
  }, [settleUpload]);

  /** Convert (photos always to JPEG) and upload one file to this conversation. One upload at a time. */
  const attach = useCallback(async (file: PickedFile) => {
    if (!propertyId || pendingUpload.current) return;
    const started = generation.current;
    setUploadError(null);
    setUploading(true);
    let prepared: Awaited<ReturnType<typeof prepareUpload>>;
    try {
      prepared = await prepareUpload(file, nativeMedia);
    } catch (error) {
      record('upload_failure', { reason: error instanceof UploadRejected ? error.reason : 'UNKNOWN', correlationId: null });
      if (alive.current && started === generation.current) {
        haptics.failed();
        setUploadError(error instanceof UploadRejected ? error.message : 'That file could not be shared.');
      }
      if (alive.current) setUploading(false);
      return;
    }
    if (!alive.current || started !== generation.current || pendingUpload.current) {
      if (prepared.temporary) await nativeMedia.remove(prepared.uri).catch(() => undefined);
      if (alive.current) setUploading(false);
      return;
    }
    const input: AttachInput = { operationId: randomUUID(), sessionId, propertyId, file: prepared };
    pendingUpload.current = input;
    flying.current.add(input.operationId);
    const saved = await track({ operationId: input.operationId, kind: 'attachment', resourceId: null, sessionId, operation: 'upload' });
    if (saved !== 'saved') {
      flying.current.delete(input.operationId);
      tracked.current.delete(input.operationId);
      await dropUpload(input);
      if (alive.current && started === generation.current) {
        haptics.failed();
        setUploadError(saved === 'outstanding' ? STILL_OUTSTANDING : NOT_SAVED);
      }
      if (alive.current) setUploading(false);
      return;
    }
    await runUpload(input, uploadAttachment, started);
  }, [propertyId, sessionId, track, runUpload, dropUpload]);

  /** Look up the upload whose outcome is not known, under its original operation. */
  const checkUpload = useCallback(async () => {
    const input = pendingUpload.current;
    if (input && !uploading) await runUpload(input, checkAttachment, generation.current);
  }, [uploading, runUpload]);

  /** The person chose to send it again after an unresolved outcome: the same operation ID and the same file. */
  const retryUpload = useCallback(async () => {
    const input = pendingUpload.current;
    if (input && !uploading && uploadState === 'unresolved') await runUpload(input, uploadAttachment, generation.current);
  }, [uploading, uploadState, runUpload]);

  /** Stop using a file in this conversation (the backend deletes it). */
  const detach = useCallback(async (id: string) => {
    const started = generation.current;
    setUploadError(null);
    try {
      await api.ask.deleteAttachment(id);
      if (alive.current && started === generation.current) setAttached(current => current.filter(f => f.id !== id));
    } catch (error) {
      if (alive.current && started === generation.current) setUploadError(error instanceof ApiError ? error.message : 'That file could not be removed. Try again.');
    }
  }, []);

  /** Show an action's result on the answer it acted on (the same execution, updated in place). */
  const applyOutcome = useCallback((turnId: string, outcome: ActOutcome, started: number) => {
    if (!alive.current || started !== generation.current) return;
    setTurns(current => current.flatMap((turn): Turn[] => {
      if (turn.id !== turnId || turn.state !== 'answer') return [turn];
      // A replaced answer carries the revision read with it, or none (it is bound before the next action).
      switch (outcome.kind) {
        case 'updated': return [{ ...turn, answer: outcome.answer, revision: outcome.revision, work: undefined, retry: undefined }];
        case 'changed': return [{ ...turn, answer: outcome.answer ?? turn.answer, revision: outcome.answer ? outcome.revision : undefined, retry: undefined,
          work: { state: 'error', message: 'This changed since it was shown. Review the latest version.' } }];
        case 'pending': return [{ ...turn, work: { state: 'pending' }, retry: outcome.input }];
        case 'unresolved': return [{ ...turn, work: { state: 'unresolved' }, retry: outcome.input }];
        case 'rejected': return [{ ...turn, answer: outcome.answer ?? turn.answer, revision: outcome.answer ? outcome.revision : turn.revision,
          retry: undefined, work: { state: 'error', message: outcome.message } }];
        // Access was lost (home removed, answer deleted): withdraw the content rather than leave stale controls.
        case 'gone': return [{ id: turn.id, question: turn.question, state: 'rejected', message: 'This answer is no longer available.' }];
      }
    }));
    if (outcome.kind === 'updated') savedSomething();
    if (outcome.kind === 'updated') haptics[outcome.answer.blocks.some(b => b.type === 'WORKFLOW_PROGRESS' && b.status === 'COMPLETED') ? 'done' : 'tap']();
    else if (outcome.kind !== 'pending') haptics.failed();
  }, [savedSomething]);

  /** Settle an action's outcome: forget a known one, read the next revision, then show it. */
  const finish = useCallback(async (turnId: string, input: ActInput, raw: ActOutcome, started: number) => {
    flying.current.delete(input.operationId);
    if (raw.kind !== 'pending' && raw.kind !== 'unresolved') void untrack(input.operationId);
    else if (!alive.current || started !== generation.current) pendingOperations.release(input.operationId);
    const outcome = await bindOutcome(api.ask, raw);
    applyOutcome(turnId, outcome, started);
  }, [untrack, applyOutcome]);

  const markWorking = (turnId: string) => setTurns(current => current.map(t => (t.id === turnId && t.state === 'answer' ? { ...t, work: { state: 'working' } } : t)));

  /** Confirm, edit, answer a clarification, pick a home or cancel, on one answer. One operation ID per intent. */
  const act = useCallback(async (turnId: string, executionId: string, action: ExecutionAction, body: Record<string, unknown>) => {
    const turn = turnsRef.current.find(t => t.id === turnId);
    // Nothing new on an answer whose last action is still unsettled: that one is checked or retried as it is.
    if (!turn || turn.state !== 'answer' || turn.retry || busyTurns.current.has(turnId)) return;
    busyTurns.current.add(turnId);
    try {
      const started = generation.current;
      markWorking(turnId);
      if (!turn.revision) {
        // This answer was never read with its revision (that read failed). Read both and show them: the person
        // reviews what is current, then acts again. Nothing is sent.
        let bound: Awaited<ReturnType<typeof bindExecution>> | 'gone' | null = null;
        try {
          bound = await bindExecution(api.ask, executionId);
        } catch (error) {
          bound = error instanceof ApiError && (error.status === 404 || error.status === 403) ? 'gone' : null;
        }
        if (bound === 'gone') applyOutcome(turnId, { kind: 'gone' }, started);
        else if (bound) applyOutcome(turnId, { kind: 'rejected', message: REVIEW_AGAIN, answer: bound.answer, revision: bound.revision }, started);
        else applyOutcome(turnId, { kind: 'rejected', message: NOT_CHECKED }, started);
        return;
      }
      const operationId = randomUUID();
      const input: ActInput = {
        executionId, action, operationId, expectedRevision: turn.revision,
        body: KEYED_ACTIONS.has(action) ? { ...body, idempotencyKey: operationId } : body,
      };
      flying.current.add(operationId);
      const saved = await track({ operationId, kind: 'action', resourceId: executionId, sessionId, operation: action, expectedRevision: turn.revision });
      if (saved !== 'saved') {
        flying.current.delete(operationId);
        tracked.current.delete(operationId);
        applyOutcome(turnId, { kind: 'rejected', message: saved === 'outstanding' ? STILL_OUTSTANDING : NOT_SAVED }, started);
        return;
      }
      const outcome = await actOnExecution(api.ask, input).catch((): ActOutcome => ({ kind: 'unresolved', input }));
      await finish(turnId, input, outcome, started);
    } finally {
      busyTurns.current.delete(turnId);
    }
  }, [sessionId, track, finish, applyOutcome]);

  /**
   * An action whose outcome is not known: look it up, or (only when the person asks, after an unresolved lookup)
   * send it again. Both use the original operation ID, body and reviewed revision.
   */
  const checkAgainAction = useCallback(async (turnId: string, resend = false) => {
    const turn = turnsRef.current.find(t => t.id === turnId);
    if (!turn || turn.state !== 'answer' || !turn.retry || busyTurns.current.has(turnId)) return;
    if (resend && turn.work?.state !== 'unresolved') return;
    const input = turn.retry;
    busyTurns.current.add(turnId);
    try {
      const started = generation.current;
      markWorking(turnId);
      const run = resend ? resendAction : checkAction;
      flying.current.add(input.operationId);
      const outcome = await run(api.ask, input).catch((): ActOutcome => ({ kind: resend ? 'unresolved' : 'pending', input }));
      await finish(turnId, input, outcome, started);
    } finally {
      busyTurns.current.delete(turnId);
    }
  }, [finish]);

  /**
   * Done or Snooze from one tap: asks, answers the one form it may bring, and confirms, through the same steps and the same recovery
   * ledger as doing it by hand. As soon as anything is not exactly what the tap meant, or its outcome is not known, it becomes an
   * ordinary turn with the answer as it stands, and the person takes it from there.
   */
  const runQuick = useCallback(async (kind: QuickKind, request: AskRequest): Promise<QuickResult> => {
    if (!ready) return { kind: 'lost' };
    const started = generation.current;
    const here = () => alive.current && started === generation.current;
    const id = randomUUID();
    const input: SendInput = { ...request, operationId: id, sessionId, propertyId };
    const show = (turn: Turn): QuickResult => { if (!here()) return { kind: 'lost' }; setTurns(list => [...list, turn]); return { kind: 'shown' }; };
    const sent = await sendAskMessage(api.ask, input).catch(error => ({ kind: 'rejected' as const, error: error instanceof ApiError ? error : new ApiError('Something went wrong.', 500) }));
    if (sent.kind !== 'answer') {
      const shown = show({ id, question: request.message, state: 'sending' });
      settle(id, request.message, sent, input, started);
      return shown;
    }
    let answer = sent.answer;
    const { executionId } = answer;
    const asTurn = (revision?: string): Turn => ({ id, question: request.message, state: 'answer', answer, revision });
    let bound = await bindExecution(api.ask, executionId).catch(() => null);
    // At most a form and its review.
    for (let step = 0; bound && step < 2; step += 1) {
      answer = bound.answer;
      const form = answer.captures.length === 1 && !answer.confirmation ? answer.captures[0].request : null;
      const preset = form ? PRESET[form.captureKey] : undefined;
      const next = form && preset ? { action: 'captures' as const, body: captureBody(form, preset) }
        : confirmsQuick(kind, request, answer) ? { action: 'confirm' as const, body: { confirmationVersion: answer.confirmation!.version, consentConfirmed: true } } : null;
      if (!next) return show(asTurn(bound.revision));
      const operationId = randomUUID();
      const act: ActInput = { executionId, action: next.action, operationId, expectedRevision: bound.revision, body: { ...next.body, idempotencyKey: operationId } };
      flying.current.add(operationId);
      const saved = await track({ operationId, kind: 'action', resourceId: executionId, sessionId, operation: next.action, expectedRevision: bound.revision });
      if (saved !== 'saved') {
        flying.current.delete(operationId);
        tracked.current.delete(operationId);
        return show(asTurn(bound.revision));
      }
      const outcome = await actOnExecution(api.ask, act).catch((): ActOutcome => ({ kind: 'unresolved', input: act }));
      if (outcome.kind !== 'updated') {
        const shown = show(asTurn(bound.revision));
        await finish(id, act, outcome, started);
        return shown;
      }
      flying.current.delete(operationId);
      void untrack(operationId);
      answer = outcome.answer;
      savedSomething();
      const receipt = answer.blocks.find(b => b.type === 'WORKFLOW_PROGRESS' && b.status === 'COMPLETED');
      if (next.action === 'confirm' && receipt?.type === 'WORKFLOW_PROGRESS') {
        haptics.done();
        const due = receipt.details?.find(d => d.label === 'Next due')?.value;
        return { kind: 'saved', detail: due && /\d/.test(due) ? `Next due ${due}` : undefined };
      }
      bound = outcome.revision ? { answer, revision: outcome.revision } : await bindExecution(api.ask, executionId).catch(() => null);
    }
    const shown = show(asTurn(bound?.revision));
    if (!bound && needsReview(answer)) void bindTurn(id, executionId, started);
    return shown;
  }, [propertyId, ready, sessionId, settle, track, untrack, finish, bindTurn, savedSomething]);

  return {
    runQuick,
    sessionId, turns, draft, setDraft, attached, uploading, uploadError, closeUploadError: () => setUploadError(null), uploadState, loadingSession,
    send, refine, askFresh, readInPlace, checkAgain, openSession, newConversation: reset, attach, checkUpload, retryUpload, detach, act, checkAgainAction,
  };
}
