import { haptics } from '../ui/haptics';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/errors';
import { nativeMedia } from '../media/nativeMedia';
import { prepareUpload, UploadRejected, type PickedFile } from '../media/prepareUpload';
import { record } from '../observability/telemetry';
import { api } from '../services';
import { registerPurge } from '../state/purge';
import type { ExecutionAction } from '../api/endpoints';
import { actOnExecution, checkAction, type ActInput, type ActOutcome } from './act';
import { decodeExecution, type AskRequest, type DecodedAnswer } from './decode';
import type { TurnWork } from './Interactions';
import { checkOperation, sendAskMessage, type SendInput } from './send';

// Routes whose body carries an idempotency key; the recovery ledger requires it to equal the operation ID.
const KEYED_ACTIONS = new Set<ExecutionAction>(['confirm', 'clarifications', 'captures']);

export type Turn =
  | { id: string; question: string; state: 'sending' }
  | { id: string; question: string; state: 'answer'; answer: DecodedAnswer; work?: TurnWork; retry?: ActInput }
  | { id: string; question: string; state: 'pending'; input: SendInput }
  | { id: string; question: string; state: 'rejected'; message: string };

export interface AttachedFile { id: string; name: string }

/** One Ask conversation for one home. Drafts, turns and attachments are purged on sign-out. */
// The states in which the backend still reads a file for this conversation's messages.
const LIVE_ATTACHMENT = new Set(['UPLOADING', 'READY', 'ANALYZING', 'ANALYZED']);

export function useConversation(propertyId: string | null) {
  const [sessionId, setSessionId] = useState(() => randomUUID());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [attached, setAttached] = useState<AttachedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const alive = useRef(true);
  // Bumped on every reset (new conversation, home switch, purge); late results from an older one are dropped.
  const generation = useRef(0);

  const reset = useCallback(() => {
    generation.current += 1;
    setSessionId(randomUUID());
    setTurns([]);
    setDraft('');
    setAttached([]);
    setUploadError(null);
  }, []);

  useEffect(() => {
    alive.current = true;
    const unregister = registerPurge(reset);
    return () => { alive.current = false; unregister(); };
  }, [reset]);

  // Switching homes starts a fresh conversation.
  useEffect(() => { reset(); }, [propertyId, reset]);

  const settle = useCallback((id: string, question: string, outcome: Awaited<ReturnType<typeof sendAskMessage>>, input: SendInput, started: number) => {
    if (!alive.current || started !== generation.current) return;
    setTurns(current => current.map(turn => {
      if (turn.id !== id) return turn;
      if (outcome.kind === 'answer') return { id, question, state: 'answer', answer: outcome.answer };
      if (outcome.kind === 'pending') return { id, question, state: 'pending', input };
      return { id, question, state: 'rejected', message: outcome.error.message };
    }));
    if (outcome.kind === 'rejected') haptics.failed();
    if (outcome.kind === 'answer') {
      const { blockTypes, pendingKinds } = outcome.answer.unsupported;
      if (blockTypes.length || pendingKinds.length) {
        for (const blockType of blockTypes) record('ask_unsupported', { blockType });
        for (const pendingKind of pendingKinds) record('ask_unsupported', { pendingKind });
      }
    }
  }, []);

  const send = useCallback(async (request: string | AskRequest) => {
    const { message: raw, ...context } = typeof request === 'string' ? { message: request } : request;
    const message = raw.trim();
    if (!message || !propertyId) return;
    // One operation ID per intent, reused for every attempt at it.
    const id = randomUUID();
    const started = generation.current;
    const input: SendInput = { ...context, operationId: id, sessionId, message, propertyId };
    haptics.tap();
    setTurns(current => [...current, { id, question: message, state: 'sending' }]);
    setDraft('');
    const startedAt = Date.now();
    const outcome = await sendAskMessage(api.ask, input).catch(error => ({
      kind: 'rejected' as const, error: error instanceof ApiError ? error : new ApiError('Something went wrong.', 500),
    }));
    record('ask_latency', {
      durationMs: Date.now() - startedAt, outcome: outcome.kind,
      ...(outcome.kind === 'rejected' ? { code: outcome.error.code ?? String(outcome.error.status), correlationId: outcome.error.correlationId } : {}),
    });
    settle(id, message, outcome, input, started);
  }, [propertyId, sessionId, settle]);

  /**
   * A read shown in place (web `presentInConversation: false`): sent in this conversation's session, so the server
   * keeps its history and context, but not added as a turn. Null when it did not produce an answer.
   */
  const readInPlace = useCallback(async (request: AskRequest): Promise<DecodedAnswer | null> => {
    if (!propertyId) return null;
    const started = generation.current;
    const input: SendInput = { ...request, operationId: randomUUID(), sessionId, propertyId };
    const outcome = await sendAskMessage(api.ask, input).catch(() => null);
    if (!alive.current || started !== generation.current || outcome?.kind !== 'answer') return null;
    return outcome.answer;
  }, [propertyId, sessionId]);

  const checkAgain = useCallback(async (turn: Extract<Turn, { state: 'pending' }>) => {
    const started = generation.current;
    setTurns(current => current.map(t => (t.id === turn.id ? { id: t.id, question: t.question, state: 'sending' } : t)));
    settle(turn.id, turn.question, await checkOperation(api.ask, turn.input, true), turn.input, started);
  }, [settle]);

  const openSession = useCallback(async (id: string) => {
    const started = ++generation.current;
    setLoadingSession(true);
    try {
      const { executions } = await api.ask.session(id);
      // The person opened another conversation or switched homes while this one loaded.
      if (started !== generation.current) return;
      const restored: Turn[] = [];
      for (const execution of executions) {
        const answer = decodeExecution(execution);
        if (answer) restored.push({ id: answer.executionId, question: answer.question, state: 'answer', answer });
      }
      setSessionId(id);
      setTurns(restored);
      setDraft('');
      setAttached([]);
      // Files attached earlier in this conversation still apply to its next messages.
      const files = await api.ask.attachments(id).catch(() => null);
      if (files && started === generation.current) {
        setAttached(files.attachments.filter(f => LIVE_ATTACHMENT.has(f.state)).map(f => ({ id: f.id, name: f.fileName })));
      }
    } finally {
      if (alive.current) setLoadingSession(false);
    }
  }, []);

  /** Convert (photos always to JPEG) and upload one file to this conversation. */
  const attach = useCallback(async (file: PickedFile) => {
    if (!propertyId) return;
    const started = generation.current;
    const current = () => alive.current && started === generation.current;
    setUploadError(null);
    setUploading(true);
    let prepared: Awaited<ReturnType<typeof prepareUpload>> | null = null;
    try {
      prepared = await prepareUpload(file, nativeMedia);
      const operationId = randomUUID();
      const form = new FormData();
      form.append('scopeKind', 'PROPERTY');
      form.append('scopeId', propertyId);
      form.append('sessionId', sessionId);
      form.append('mobileRecovery', JSON.stringify({ version: 1, operationId }));
      // React Native's FormData accepts a { uri, name, type } file descriptor.
      form.append('file', { uri: prepared.uri, name: prepared.name, type: prepared.mimeType } as unknown as Blob);
      const { data } = await api.ask.uploadAttachment(form);
      if (current() && data && 'id' in data) haptics.tap();
      if (current() && data && 'id' in data) setAttached(current => [...current, { id: data.id, name: prepared!.name }]);
    } catch (error) {
      const message = error instanceof UploadRejected || error instanceof ApiError ? error.message : 'That file could not be shared.';
      record('upload_failure', {
        reason: error instanceof UploadRejected ? error.reason : error instanceof ApiError ? error.code ?? String(error.status) : 'UNKNOWN',
        correlationId: error instanceof ApiError ? error.correlationId : null,
      });
      if (current()) {
        haptics.failed();
        setUploadError(message);
      }
    } finally {
      if (prepared?.temporary) await nativeMedia.remove(prepared.uri);
      if (alive.current) setUploading(false);
    }
  }, [propertyId, sessionId]);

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
      switch (outcome.kind) {
        case 'updated': return [{ ...turn, answer: outcome.answer, work: undefined, retry: undefined }];
        case 'changed': return [{ ...turn, answer: outcome.answer ?? turn.answer, retry: undefined,
          work: { state: 'error', message: 'This changed since it was shown. Review the latest version.' } }];
        case 'pending': return [{ ...turn, work: { state: 'pending' }, retry: outcome.input }];
        case 'rejected': return [{ ...turn, answer: outcome.answer ?? turn.answer, retry: undefined, work: { state: 'error', message: outcome.message } }];
        // Access was lost (home removed, answer deleted): withdraw the content rather than leave stale controls.
        case 'gone': return [{ id: turn.id, question: turn.question, state: 'rejected', message: 'This answer is no longer available.' }];
      }
    }));
    if (outcome.kind === 'updated') haptics.tap();
    else if (outcome.kind !== 'pending') haptics.failed();
  }, []);

  const markWorking = (turnId: string) => setTurns(current => current.map(t => (t.id === turnId && t.state === 'answer' ? { ...t, work: { state: 'working' } } : t)));

  /** Confirm, edit, answer a clarification, pick a home or cancel, on one answer. One operation ID per intent. */
  // Answers with an action in flight. Checked synchronously: a second tap in the same tick, before the disabled
  // state renders, would otherwise send a second intent whose conflict could overwrite the first one's result.
  const busyTurns = useRef(new Set<string>());

  const act = useCallback(async (turnId: string, executionId: string, action: ExecutionAction, body: Record<string, unknown>) => {
    if (busyTurns.current.has(turnId)) return;
    busyTurns.current.add(turnId);
    try {
      const started = generation.current;
      const operationId = randomUUID();
      markWorking(turnId);
      const input: ActInput = { executionId, action, operationId, body: KEYED_ACTIONS.has(action) ? { ...body, idempotencyKey: operationId } : body };
      const outcome = await actOnExecution(api.ask, input).catch((): ActOutcome => ({ kind: 'rejected', message: 'Something went wrong. Nothing was changed.' }));
      applyOutcome(turnId, outcome, started);
    } finally {
      busyTurns.current.delete(turnId);
    }
  }, [applyOutcome]);

  /** Look up an action whose response was lost, under its original operation ID. */
  const checkAgainAction = useCallback(async (turnId: string) => {
    const turn = turns.find(t => t.id === turnId);
    if (!turn || turn.state !== 'answer' || !turn.retry || busyTurns.current.has(turnId)) return;
    busyTurns.current.add(turnId);
    try {
      const started = generation.current;
      markWorking(turnId);
      applyOutcome(turnId, await checkAction(api.ask, turn.retry).catch((): ActOutcome => ({ kind: 'pending', input: turn.retry! })), started);
    } finally {
      busyTurns.current.delete(turnId);
    }
  }, [turns, applyOutcome]);

  return {
    sessionId, turns, draft, setDraft, attached, uploading, uploadError, loadingSession,
    send, readInPlace, checkAgain, openSession, newConversation: reset, attach, detach, act, checkAgainAction,
  };
}
