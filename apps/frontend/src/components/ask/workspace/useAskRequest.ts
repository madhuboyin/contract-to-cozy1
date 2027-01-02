import { useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import { api } from '@/lib/api/client';
import { track } from '@/lib/analytics/events';
import { mergeResultExecutions, readResultView, resultRequestKey, resultViewKey, type createResultRequestTracker } from '@/features/ask/resultViewState';
import type { AskCapabilityPrompt, AskExecutionResponse } from '@/features/ask/types';
import { isBrowserOffline, OFFLINE_NOTICE } from '@/features/ask/offline';
import { askServiceIsPaused, draftStorageKey, newId, updateAskLocation, type AskPromptAttribution } from './support';

// Sending a question: the request, its stale-answer guards, restoring the text on failure, stopping a request and
// bringing an earlier question back to edit. Moved out of AskWorkspace unchanged (P2, FRD v1.107). The refs are shared
// with result refresh, so the workspace owns them and passes them in.
export function useAskRequest({ activePurchaseId, sessionId, loading, executions, selectedPropertyId, lifecycleMode, mode, launchSurface, launchCapabilityId, launchRecord, safeBackTo, requests, inFlight, stoppedRequests, deniedProperties, activeSessionRef, textareaRef, setInput, setError, setNotice, setLoading, setServiceUnavailable, setExecutions, setJustUpdatedExecutionId, setRecentSessionsEpoch }: {
  sessionId: string;
  loading: boolean;
  activePurchaseId?: string | null;
  executions: AskExecutionResponse[];
  selectedPropertyId: string | undefined;
  lifecycleMode?: 'PROSPECTIVE_BUYER' | null;
  mode: 'page' | 'panel';
  launchSurface: string;
  launchCapabilityId: string;
  /** A Record destination launch: used only for the first message, and only while the question is still the one the Record supplied. */
  launchRecord?: { message: string; operationId: string; entityType: string; entityId: string; actionId?: string; decisionThreadId?: string; workItemId?: string; journeyId?: string; contextVersion?: string };
  safeBackTo: string;
  requests: MutableRefObject<ReturnType<typeof createResultRequestTracker>>;
  inFlight: MutableRefObject<{ key: string; token: number; message: string } | null>;
  stoppedRequests: MutableRefObject<Set<number>>;
  deniedProperties: MutableRefObject<Set<string>>;
  activeSessionRef: MutableRefObject<string>;
  textareaRef: RefObject<HTMLTextAreaElement>;
  setInput: (value: string) => void;
  setError: (value: string | null) => void;
  /** A calm, non-error status line (for example after the person stops waiting). */
  setNotice?: (value: string | null) => void;
  setLoading: (value: boolean) => void;
  setServiceUnavailable: (value: boolean) => void;
  setExecutions: Dispatch<SetStateAction<AskExecutionResponse[]>>;
  setJustUpdatedExecutionId: (value: string | null) => void;
  setRecentSessionsEpoch: Dispatch<SetStateAction<number>>;
}) {
  const editResendContextRef = useRef<{ question: string; declaredOperationId: string } | null>(null);
  // BICC-TRN-001: one controller per in-flight request, keyed by its token, so stopping aborts the browser request itself.
  const controllers = useRef<Map<number, AbortController>>(new Map());
  const beginController = (token: number) => { const controller = new AbortController(); controllers.current.set(token, controller); return controller; };
  const ask = async (question: string, attribution?: AskPromptAttribution, promptContext?: AskCapabilityPrompt['context'], options?: { buyerMode?: 'PROSPECTIVE_BUYER'; presentInConversation?: boolean; suggestedAction?: { actionId: string; fromExecutionId: string }; sessionIdOverride?: string; firstMessageOverride?: boolean }) => {
    const message = question.trim();
    const requestMode = options?.buyerMode ?? lifecycleMode;
    const requestedSessionId = options?.sessionIdOverride ?? sessionId;
    // React's loading state is asynchronous. The ref is set synchronously, so
    // a second Enter/paste event in the same render cannot create a duplicate
    // execution before the disabled composer is painted.
    if (!message || !requestedSessionId || loading || inFlight.current) return;
    // BICC-UX-006: offline, nothing is sent and the question stays in the box (this also covers prompt chips and action buttons, so no write can start offline).
    if (isBrowserOffline()) { setNotice?.(OFFLINE_NOTICE); return; }
    const editResendContext = editResendContextRef.current;
    editResendContextRef.current = null;
    if (!promptContext && editResendContext && message === editResendContext.question.trim()) {
      promptContext = { operationId: editResendContext.declaredOperationId };
    }
    // ASK_COZY_INTERACTION_MODEL_UI_FRD FRESH-003/CTX-002: capture which
    // session this request belongs to. Switching property mid-flight resets
    // `executions` and starts a new session (the effect above), but nothing
    // previously stopped this request's response from landing afterward and
    // being appended into that new, unrelated transcript. activeSessionRef
    // already tracks "the current live session" for exactly this kind of
    // check elsewhere in this component.
    if (!promptContext && activePurchaseId && selectedPropertyId === activePurchaseId
        && /^(?:we|i) (?:just )?closed (?:today|yesterday)[.!]?$/i.test(message)) {
      promptContext = { propertyId: activePurchaseId, operationId: 'BUYER_CLOSING_DAY_READINESS' };
    }
    const explicitTask = /\b(?:this|that|selected) task\b/i.test(message);
    const contextualBuyer = /^(?:please )?(?:(?:can|could|would) you )?(?:(?:who|what|why|how|when|is|does)\b.*\b(?:it|this|that)(?: due| important| assigned| matter| mean| involve| cost| take| to| for| now| needed)*[?.! ]*|(?:move|reschedule|assign|reassign|unassign|delay|complete|finish|mark|postpone) (?:it|this|that)(?: (?:to|until|as|done|complete)\b.*)?[?.! ]*)$/i.test(message);
    if (!promptContext && (explicitTask || contextualBuyer)) {
      const selected = executions.filter((item) => item.viewState && !executions.some((other) => other.continuesExecutionId === item.executionId))
        .map((item) => ({ item, view: readResultView(window.sessionStorage, resultViewKey(item.sessionId, item.property?.id ?? 'general', item.viewState!.resultId)) }))
        .filter(({ view }) => view.selectedTaskId);
      if (selected.length === 1) {
        const { item, view } = selected[0];
        const entityId = view.selectedTaskId!;
        const buyer = item.blocks?.some(block => block.type === 'GROUPED_LIST'
          && block.sections.some(section => section.items.some(row => row.entityType === 'BUYER_TASK' && row.id === entityId)));
        if (buyer && item.property?.id === selectedPropertyId && item.sessionId === requestedSessionId
            && (explicitTask || executions.at(-1)?.executionId === item.executionId)) {
          const command = message.replace(/^(?:please )?(?:(?:can|could|would) you (?:please )?)?/i, '');
          let operationId: string | undefined;
          if (/^(?:reschedule|assign|reassign|unassign|move|postpone|delay)\b/i.test(command)) operationId = 'BUYER_TASK_UPDATE';
          else if (/^(?:complete|finish)\b|^mark\b.*\b(?:complete|completed|done)\b/i.test(command)) operationId = 'BUYER_TASK_COMPLETE';
          else if (/^(?:who|what|when|why|how|explain|show|tell|does|is)\b/i.test(command)) operationId = 'BUYER_PLAN_STATUS';
          promptContext = { sourceExecutionId: item.executionId, entityType: 'BUYER_TASK', entityId, operationId };
        } else if (explicitTask && !buyer && item.operation?.id !== 'BUYER_DEADLINES') {
          promptContext = { sourceExecutionId: item.executionId, entityType: 'MAINTENANCE_TASK', entityId };
        }
      }
    }
    const source = executions.find((item) => item.executionId === promptContext?.sourceExecutionId);
    const requestKey = source ? resultRequestKey(source) : `${requestedSessionId}:question`;
    const requestToken = requests.current.begin(requestKey);
    inFlight.current = { key: requestKey, token: requestToken, message };
    const controller = beginController(requestToken);
    setInput('');
    window.localStorage.removeItem(draftStorageKey(selectedPropertyId, requestedSessionId));
    setError(null);
    setNotice?.(null);
    setLoading(true);
    try {
      // Launch surface/capability describe how Ask was *opened* (e.g. from
      // the warranties page), so they only apply to the conversation's
      // first message — a later follow-up isn't an entry-point event.
      const isFirstMessage = options?.firstMessageOverride ?? (requestedSessionId === sessionId && executions.length === 0);
      if (!promptContext && isFirstMessage && launchRecord && message === launchRecord.message.trim()) {
        promptContext = { operationId: launchRecord.operationId, entityType: launchRecord.entityType, entityId: launchRecord.entityId, actionId: launchRecord.actionId, decisionThreadId: launchRecord.decisionThreadId, workItemId: launchRecord.workItemId, journeyId: launchRecord.journeyId, contextVersion: launchRecord.contextVersion };
      }
      // SUGGESTED_NEXT_ACTIONS plan §4.1: a selected app-offered action carries only its id and the execution that offered it. The
      // server resolves operation/entity/message from its stored ledger, so none of that is sent as proof of authorship, and the
      // turn stays in the property the offering execution belongs to.
      const suggestedAction = options?.suggestedAction;
      const suggestedActionSource = suggestedAction ? executions.find((item) => item.executionId === suggestedAction.fromExecutionId) : undefined;
      const response = await api.createAskExecution({
        clientRequestId: newId(), sessionId: requestedSessionId, message, propertyId: suggestedAction ? (suggestedActionSource?.property?.id ?? selectedPropertyId ?? null) : (promptContext?.propertyId ?? selectedPropertyId ?? null),
        ...(requestMode !== undefined ? { lifecycleMode: requestMode } : {}),
        ...(suggestedAction ? { suggestedActionSelection: { suggestedActionId: suggestedAction.actionId, suggestedActionFromExecutionId: suggestedAction.fromExecutionId, message } } : {}),
        launchContext: {
          surface: (isFirstMessage && launchSurface) || (mode === 'page' ? 'ASK_PAGE' : 'GLOBAL_LAUNCHER'),
          capabilityId: promptContext?.capabilityId ?? (isFirstMessage && launchCapabilityId ? launchCapabilityId : undefined),
          entityType: promptContext?.entityType,
          entityId: promptContext?.entityId,
          actionId: promptContext?.actionId,
          decisionThreadId: promptContext?.decisionThreadId,
          workItemId: promptContext?.workItemId,
          journeyId: promptContext?.journeyId,
          guidanceStepId: promptContext?.guidanceStepId,
          contextVersion: promptContext?.contextVersion,
          returnTo: promptContext?.returnTo ?? (safeBackTo || null),
          sourceExecutionId: promptContext?.sourceExecutionId,
          handoffFromExecutionId: promptContext?.handoffFromExecutionId,
          discovery: promptContext?.discovery,
          operationId: promptContext?.operationId,
          documentId: promptContext?.documentId,
          batchDecisions: promptContext?.batchDecisions,
        },
      }, { signal: controller.signal });
      if (!response.success || !response.data) throw new Error(response.message || 'Ask could not complete that request.');
      if (activeSessionRef.current !== requestedSessionId || !requests.current.current(requestKey, requestToken) || deniedProperties.current.has(`${requestedSessionId}:${selectedPropertyId}`)) {
        // The homeowner switched property/session while this was in
        // flight -- that already reset the visible transcript and started
        // a new session. Appending this answer now would leak an old
        // property's result into the new context (FRESH-003/CTX-002).
        // Discard silently: the homeowner has already moved on, so
        // restoring the typed message or showing an error here would be
        // confusing, not helpful.
        return;
      }
      // Ask Cozy Stage 3, Phase 3 (implementation plan §19; FRD §16/§28).
      // A synchronous conversational-capture candidate normally arrives
      // inline as a full child execution and is spread into the transcript.
      // A modal workspace can explicitly defer that presentation: it owns
      // proposal/review locally and publishes the execution only after it
      // becomes a completed receipt.
      if (options?.presentInConversation !== false) {
        setExecutions((current) => mergeResultExecutions(current, [response.data!, ...(response.data!.childExecutions ?? [])]));
        setJustUpdatedExecutionId(response.data.executionId);
        if (mode === 'page') updateAskLocation({ sessionId: requestedSessionId, propertyId: response.data.property?.id ?? selectedPropertyId, executionId: response.data.executionId }, 'replace');
      }
      setRecentSessionsEpoch((current) => current + 1);
      if (attribution) track('ask_prompt_outcome', {
        propertyId: selectedPropertyId ?? null,
        ...attribution,
        executionId: response.data.executionId,
        operationId: response.data.operation?.id,
        status: response.data.status,
        succeeded: !response.data.status.startsWith('FAILED'),
      });
      return response.data;
    } catch (caught) {
      if (activeSessionRef.current !== requestedSessionId || !requests.current.current(requestKey, requestToken)) return;
      setInput(message);
      window.localStorage.setItem(draftStorageKey(selectedPropertyId, requestedSessionId), message);
      if (askServiceIsPaused(caught)) {
        setServiceUnavailable(true);
        setError(null);
      } else {
        setError(caught instanceof Error ? caught.message : 'Ask is temporarily unavailable.');
      }
      if (attribution) track('ask_prompt_outcome', { propertyId: selectedPropertyId ?? null, ...attribution, status: 'REQUEST_FAILED', succeeded: false });
    } finally {
      controllers.current.delete(requestToken);
      // A request the homeowner stopped must not clear the loading state of one started after it.
      if (!stoppedRequests.current.delete(requestToken)) {
        setLoading(false);
        if (inFlight.current?.token === requestToken) inFlight.current = null;
      }
    }
  };

  const retryExecution = async (execution: AskExecutionResponse) => {
    if (!sessionId || loading) return;
    if (isBrowserOffline()) {
      setError('You appear to be offline. Reconnect to try again.');
      return;
    }
    const requestedSessionId = sessionId;
    const requestKey = resultRequestKey(execution);
    const requestToken = requests.current.begin(requestKey);
    inFlight.current = { key: requestKey, token: requestToken, message: execution.question };
    const controller = beginController(requestToken);
    setError(null);
    setNotice?.(null);
    setLoading(true);
    try {
      const response = await api.retryAskExecution(execution.executionId, newId(), { signal: controller.signal });
      if (!response.success || !response.data) throw new Error(response.message || 'Ask could not retry that request.');
      if (activeSessionRef.current !== requestedSessionId || !requests.current.current(requestKey, requestToken)) return;
      setExecutions((current) => mergeResultExecutions(current, [response.data!, ...(response.data!.childExecutions ?? [])]));
      setJustUpdatedExecutionId(response.data.executionId);
      if (mode === 'page') updateAskLocation({ sessionId: requestedSessionId, propertyId: response.data.property?.id ?? selectedPropertyId, executionId: response.data.executionId }, 'replace');
      setRecentSessionsEpoch((current) => current + 1);
    } catch (caught) {
      if (activeSessionRef.current !== requestedSessionId || !requests.current.current(requestKey, requestToken)) return;
      setError(caught instanceof Error ? caught.message : 'Ask is temporarily unavailable.');
    } finally {
      controllers.current.delete(requestToken);
      if (!stoppedRequests.current.delete(requestToken)) {
        setLoading(false);
        if (inFlight.current?.token === requestToken) inFlight.current = null;
      }
    }
  };

  // BICC-CTX-006: ask a settled read answer again as a NEW attempt. The original stays in the conversation (the result is appended, never swapped in),
  // and the new attempt carries its own feedback.
  const regenerateExecution = async (execution: AskExecutionResponse) => {
    if (!sessionId || loading) return;
    if (isBrowserOffline()) {
      setError('You appear to be offline. Reconnect to regenerate this answer.');
      return;
    }
    const requestedSessionId = sessionId;
    const requestKey = `${requestedSessionId}:regenerate:${execution.executionId}`;
    const requestToken = requests.current.begin(requestKey);
    inFlight.current = { key: requestKey, token: requestToken, message: execution.question };
    const controller = beginController(requestToken);
    setError(null);
    setNotice?.(null);
    setLoading(true);
    try {
      const response = await api.regenerateAskExecution(execution.executionId, newId(), { signal: controller.signal });
      if (!response.success || !response.data) throw new Error(response.message || 'Ask could not regenerate that answer.');
      if (activeSessionRef.current !== requestedSessionId || !requests.current.current(requestKey, requestToken)) return;
      setExecutions((current) => mergeResultExecutions(current, [response.data!]));
      setJustUpdatedExecutionId(response.data.executionId);
      if (mode === 'page') updateAskLocation({ sessionId: requestedSessionId, propertyId: response.data.property?.id ?? selectedPropertyId, executionId: response.data.executionId }, 'replace');
      setRecentSessionsEpoch((current) => current + 1);
    } catch (caught) {
      if (activeSessionRef.current !== requestedSessionId || !requests.current.current(requestKey, requestToken)) return;
      setError(caught instanceof Error ? caught.message : 'Ask is temporarily unavailable.');
    } finally {
      controllers.current.delete(requestToken);
      if (!stoppedRequests.current.delete(requestToken)) {
        setLoading(false);
        if (inFlight.current?.token === requestToken) inFlight.current = null;
      }
    }
  };

  // FRD v1.96: stop waiting for the answer. The request cannot be recalled once sent, so it may still complete on the
  // server (and then shows in the history); its answer is discarded here, and the question comes back into the composer.
  const stopAsking = () => {
    const pending = inFlight.current;
    if (!pending) return;
    stoppedRequests.current.add(pending.token);
    // BICC-TRN-001: abort the browser request. Work the server already committed still finishes there and shows in history.
    controllers.current.get(pending.token)?.abort();
    // A newer token for the same key makes this request's late answer stale, without touching other requests.
    requests.current.begin(pending.key);
    inFlight.current = null;
    setLoading(false);
    setInput(pending.message);
    if (sessionId) window.localStorage.setItem(draftStorageKey(selectedPropertyId, sessionId), pending.message);
    // UX-02 / D-01 ("Stop waiting"): say plainly that only the waiting stopped. Nothing is recalled or reversed on the server.
    // BICC-TRN-002: stopping is a normal state, not an error alert.
    setError(null);
    setNotice?.('Stopped. Your question is back in the box. If Cozy had already finished it, the answer will be in your conversation history.');
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };
  // FRD v1.96: bring an earlier question back into the composer to change and send again. The earlier answer stays.
  const editAndResend = (execution: AskExecutionResponse) => {
    const question = execution.question;
    editResendContextRef.current = execution.declaredOperationId
      ? { question, declaredOperationId: execution.declaredOperationId }
      : null;
    setError(null);
    setInput(question);
    if (sessionId) window.localStorage.setItem(draftStorageKey(selectedPropertyId, sessionId), question);
    window.setTimeout(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(question.length, question.length); }, 0);
  };

  return { ask, retryExecution, regenerateExecution, stopAsking, editAndResend };
}
