'use client';
import Link from 'next/link';
import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, ChevronDown, ChevronsLeft, History, Loader2, Maximize2, RefreshCw, Send, SlidersHorizontal, Sparkles, Square, Trash2 } from 'lucide-react';
import { api } from '@/lib/api/client';
import { prefersReducedMotion } from '@/features/ask/adaptivePresentation';
import { usePropertyContext } from '@/lib/property/PropertyContext';
import { cn } from '@/lib/utils';
import { VoiceInputButton } from './VoiceInputButton';
import { ComposerToolsMenu } from './ComposerToolsMenu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AskIntakeDialog } from './intake/AskIntakeDialog';
import { CandidateHomesDialog } from './candidates/CandidateHomesDialog';
import { PreferenceMemoryDialog } from './PreferenceMemoryDialog';
import { BuyerPurchaseBar } from './BuyerPurchaseBar';
import { useBuyerMode } from './workspace/useBuyerMode';
import { ComposerAttachButton } from './attachments/ComposerAttachButton';
import { RouteContextStarter } from './RouteContextStarter';
import type { RouteAskContext } from '@/features/ask/routeContext';
import type { AskAction, AskCapabilityPrompt, AskExecutionResponse, AskPendingWorkItem, AskRecentSessionSummary, AskSessionChange } from '@/features/ask/types';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { track } from '@/lib/analytics/events';
import { buildAskWorkspaceHref, type AskWorkspaceHrefInput } from '@/lib/navigation/askNavigation';
import { AskInlineContext, type AskInlineApi } from './inline/AskInlineContext';
import { useAskPreferencesRequests, useAskQuestionRequests } from './inline/askViewBridge';
import { resolveDashboardBackHref } from '@/lib/navigation/backNavigation';
import { visibleConciergeFeaturedPrompts } from '@/features/ask/conciergeLandingPolicy';
import { hasResponseContext, ResponseContextContent } from './EvidenceContextPanel';
import { AskActionReturnContext, AskContextLink } from './blocks/context';
import { BlockView } from './blocks/registry';
import { useConversationView } from '@/features/ask/useConversationView';
import { useResponseContextPanel } from './workspace/useResponseContextPanel';
import { useComposerKeys } from './workspace/useComposerKeys';
import { OfflineNotice } from './OfflineNotice';
import { useOnline } from '@/hooks/useOnline';
import { useSessionLifecycle } from './workspace/useSessionLifecycle';
import { useResultRefresh } from './workspace/useResultRefresh';
import { useAskRequest } from './workspace/useAskRequest';
import { useSessionHistoryActions } from './workspace/useSessionHistoryActions';
import { restoreResultPosition } from './workspace/support';
import { usePendingWork } from './workspace/usePendingWork';
import { useConversationHistory } from './workspace/useConversationHistory';
import { PinnedResultsStrip } from './PinnedResultsStrip';
import { clearResultViews, createResultRequestTracker, mergeResultExecutions, readResultView, resultRequestKey, resultViewKey } from '@/features/ask/resultViewState';
import { IntelligenceRefreshStatus } from '@/components/intelligence/IntelligenceRefreshStatus';
import { useCalmAnswers } from '@/features/ask/calmAnswers';
import { followUpItems, type FollowUpItem } from '@/features/ask/followUps';
import { CalmLanding } from './calm/CalmLanding';
import { PendingTurn } from './calm/PendingTurn';
import { FollowUpRow } from './calm/FollowUpRow'; import { useStarterDismissal } from './workspace/useStarterDismissal';
import { ACCESS_LOST_CODES, ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED, AskPromptAttribution, AskPromptSource, askFailureCode, askServiceIsPaused, askSuggestionKey, contextPanelStorageKey, draftStorageKey, fallbackPrompts, newId, updateAskLocation, useConciergeHome, useMediaQuery } from './workspace/support';
import { CapabilityCategoryIcon, CapabilityExplorer, ConciergeHome } from './workspace/ConciergeHome';
import { ConfirmationCard, type AskLabelScanPreset } from './workspace/CaptureCards';
import { ExecutionCard } from './workspace/ExecutionCard';
import { ConversationHistoryNav, PendingWorkInbox } from './workspace/ConversationHistoryNav';
import { AttachEvidenceControl } from './AttachEvidenceControl';
import { deriveComposerAffordances } from '@/features/ask/composerAffordances';
import { resolveHistoryRailExpanded, useHistoryRailPreference, useHistoryRailWidth } from '@/features/ask/historyRail';
import { useSelectedPropertyLabel } from './workspace/useSelectedPropertyLabel';
import { buildConciergeStateStrip } from '@/features/ask/conciergeStateStrip';
import { CollapsedConversationRail } from './workspace/CollapsedConversationRail';
import { HistoryRailResizeHandle } from './workspace/HistoryRailResizeHandle';
import { ExploreDisclosure, ExploreFocusedView, ExploreRailGroup } from './workspace/ExploreWithCozy';
import { useExploreWithCozy } from './workspace/useExploreWithCozy';
import { discoveryClaimFor } from '@/features/ask/exploreTelemetry';
import { useMeasuredElementHeight } from './workspace/useMeasuredElementHeight';
import { completeAskOpenMeasurement } from '@/features/ask/interactionPerformance';
// Re-exported for existing test imports; ./blocks/registry.tsx is the implementation.
export { BlockView };
// The history rail and the draft key moved to ./workspace/; re-exported for existing imports.
export { ConversationHistoryNav } from './workspace/ConversationHistoryNav';
export { draftStorageKey } from './workspace/support';
export function AskWorkspace({ mode = 'page', onClose, onPendingStateChange, initialQuestion = '', initialSessionId = '', initialExecutionId = '', initialPropertyId = '', initialBackTo = '', initialBackLabel = 'Back to previous page', initialHistoryOpen = false, launchSurface = '', launchCapabilityId = '', launchRecord, routeContext = null }: { routeContext?: RouteAskContext | null; mode?: 'page' | 'panel'; onClose?: () => void; onPendingStateChange?: (pending: boolean) => void; initialQuestion?: string; initialSessionId?: string; initialExecutionId?: string; initialPropertyId?: string; initialBackTo?: string; initialBackLabel?: string; initialHistoryOpen?: boolean; launchSurface?: string; launchCapabilityId?: string; launchRecord?: { operationId: string; entityType: string; entityId: string; actionId?: string; decisionThreadId?: string; workItemId?: string; journeyId?: string; contextVersion?: string } }) {
  useEffect(() => {
    if (mode !== 'panel') return;
    const frame = window.requestAnimationFrame(() => completeAskOpenMeasurement());
    return () => window.cancelAnimationFrame(frame);
  }, [mode]);
  const { selectedPropertyId, setSelectedPropertyId } = usePropertyContext();
  // A notification deep link carries the answer's property, but the globally-selected property
  // (from a prior page/localStorage) may differ. Sync it in immediately so
  // the effects below never run a pass against the wrong property — that
  // stale pass would otherwise both waste a fetch and, for the session
  // effect below, write this session id into the *previous* property's
  // session-key slot in localStorage, cross-contaminating it.
  const propertyMismatch = Boolean(initialPropertyId) && initialPropertyId !== selectedPropertyId;
  useEffect(() => {
    if (propertyMismatch) setSelectedPropertyId(initialPropertyId);
  }, [propertyMismatch, initialPropertyId, setSelectedPropertyId]);
  const [historyScope, setHistoryScope] = useState<'THIS_HOME' | 'ALL_HOMES'>('THIS_HOME');
  const effectiveHistoryScope = selectedPropertyId ? historyScope : 'ALL_HOMES';
  const [sessionId, setSessionId] = useState('');
  const [executions, setExecutions] = useState<AskExecutionResponse[]>([]);
  // IW-PRES-021 (FRD v1.95): folded and pinned results, kept for this browser session.
  const conversationView = useConversationView(sessionId, executions);
  const [input, setInput] = useState('');
  const [intakeOpen, setIntakeOpen] = useState(false);
  const intakeOpenerRef = useRef<HTMLElement | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachedCount, setAttachedCount] = useState(0);
  const attachOpenerRef = useRef<HTMLElement | null>(null);
  // BICC-4.1: the buyer's own candidate homes (a dialog inside Ask; not a property and not a home record).
  const [candidatesOpen, setCandidatesOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const candidatesOpenerRef = useRef<HTMLElement | null>(null);
  const [lifecycleMode, setLifecycleMode] = useBuyerMode(sessionId);
  const intakeSourceExecutionRef = useRef<AskExecutionResponse | null>(null);
  const inputRef = useRef('');
  inputRef.current = input;
  const [loading, setLoading] = useState(false); const online = useOnline();
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // BICC-TRN-002: a calm status line (for example after the person stops waiting); never an error alert.
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // UX-10: the page's soft context is cleared by dismissing it or by starting another conversation.
  const [routeContextDismissed, setRouteContextDismissed] = useState(false);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const [availabilityEpoch, setAvailabilityEpoch] = useState(0);
  const [recentSessionsEpoch, setRecentSessionsEpoch] = useState(0);
  const { pendingWork, setPendingWork, pendingLoading, continuingId, setContinuingId, dismissingPendingId, dismissPendingWork } = usePendingWork({ selectedPropertyId, propertyMismatch, availabilityEpoch, loading, setError, setServiceUnavailable, onDismissed: () => setRecentSessionsEpoch((current) => current + 1) });
  const accessLostRef = useRef<(propertyId: string) => void>(() => {});
  const { recentSessions, setRecentSessions, recentSessionsLoading, setRecentSessionsLoading, recentSessionsLoadingMore, setRecentSessionsLoadingMore, recentSessionsNextCursor, setRecentSessionsNextCursor, recentSessionsIssue, setRecentSessionsIssue, historySearchInput, setHistorySearchInput, historySearchTerm, setHistorySearchTerm, searchSessions, setSearchSessions, searchNextCursor, setSearchNextCursor, searchLoading, setSearchLoading, searchLoadingMore, setSearchLoadingMore, searchIssue, setSearchIssue, historyView, setHistoryView, pinnedSessions, setPinnedSessions, historyPropertyRef, historyRequestEpochRef, searchRequestEpochRef, searchScopeRef, loadMoreRecentSessions, loadMoreSearchSessions } = useConversationHistory({ selectedPropertyId, effectiveHistoryScope, propertyMismatch, availabilityEpoch, recentSessionsEpoch, setServiceUnavailable, onAccessLostRef: accessLostRef });
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(initialHistoryOpen);
  const { contextExecutionId, contextHeadingRef, contextExecution, contextContentAvailable, wideContextPanel, closeResponseContext, openResponseContext } = useResponseContextPanel({ mode, sessionId, selectedPropertyId, executions });
  // Marks the execution whose pending card should receive focus: set right
  // after a turn this session actually produced (a new question answered,
  // or an existing execution advancing after a capture/clarification/
  // confirmation), never on the initial history load or a resumed session
  // read -- so restoring old conversation state on page load doesn't yank
  // focus away from wherever the user actually is.
  const [justUpdatedExecutionId, setJustUpdatedExecutionId] = useState<string | null>(null);
  // ASK_COZY_INTERACTION_MODEL_UI_FRD FRESH-001/HAND-003: the return-trip
  // revalidation below used to catch failures with `.catch(() => undefined)`,
  // leaving the pre-edit view visible with no indication revalidation ever
  // failed (external review finding). Surfaced instead through the same
  // refreshError/retry affordance ExecutionCard's own Refresh button has.
  const requests = useRef(createResultRequestTracker());
  // FRD v1.96 (composer): tokens of requests the homeowner stopped waiting for; their late answers are discarded and never clear a newer request's loading state.
  const stoppedRequests = useRef(new Set<number>());
  const inFlight = useRef<{ key: string; token: number; message: string } | null>(null);
  const deniedProperties = useRef(new Set<string>());
  const conversationScrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // The footer composer shares a phone-width row with three buttons, so its hint is short there; the hero composer wraps instead.
  const phoneWidth = useMediaQuery('(max-width: 639px)');
  const composerMeasure = useMeasuredElementHeight();
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const activeSessionRef = useRef('');
  const { refreshIssues, setRefreshIssues, refreshRequests, setRefreshRequests, redactAccessLostResult, refreshResult, updateExecution } = useResultRefresh({ executions, activeSessionRef, requests, deniedProperties, setExecutions, setPendingWork, setJustUpdatedExecutionId });
  const [intakePresetKind, setIntakePresetKind] = useState<AskAction['intakeKind']>(undefined);
  // A label scan started from the add-item form carries that form's room and name into the scan's draft.
  const [intakeLabelPreset, setIntakeLabelPreset] = useState<AskLabelScanPreset | null>(null);
  const openFileIntake = useCallback((opener: HTMLElement, sourceExecution: AskExecutionResponse | null = null, presetKind?: AskAction['intakeKind'], labelPreset: AskLabelScanPreset | null = null) => {
    setIntakePresetKind(presetKind);
    setIntakeLabelPreset(labelPreset);
    intakeOpenerRef.current = opener;
    intakeSourceExecutionRef.current = sourceExecution;
    setIntakeOpen(true);
  }, []);
  // UX-07 (consolidated plan 1C): a file dropped on the workspace or pasted into the composer seeds the existing intake dialog.
  const [intakeSeedFiles, setIntakeSeedFiles] = useState<File[] | null>(null);
  // UI review 2026-12-15 item 5: a chat file saved to Home Records continues in the Add a file steps, not a second form.
  const [intakeResumeRecordId, setIntakeResumeRecordId] = useState<string | null>(null);
  const continueChatFileInHomeRecords = (recordId: string) => { setAttachOpen(false); setIntakeResumeRecordId(recordId); openFileIntake(attachOpenerRef.current ?? textareaRef.current ?? document.body); };
  const seedFileIntake = (files: FileList | File[], opener: HTMLElement | null) => {
    setIntakeSeedFiles(Array.from(files));
    openFileIntake(opener ?? textareaRef.current ?? document.body);
  };
  const refreshIntakeSource = useCallback(() => {
    const source = intakeSourceExecutionRef.current;
    if (source) void refreshResult(source);
  }, [refreshResult]);
  const activeSessionPropertyRef = useRef<string | undefined>(undefined);
  const { clearHistory, startNewSession } = useSessionLifecycle({ mode, sessionId, executions, selectedPropertyId, initialQuestion, initialSessionId, initialExecutionId, propertyMismatch, availabilityEpoch, historyLoading, loading, requests, deniedProperties, activeSessionRef, activeSessionPropertyRef, textareaRef, refreshResult, setSessionId, setInput, setExecutions, setRefreshIssues, setRefreshRequests, setHistoryLoading, setError, setLoading, setConfirmClear, setJustUpdatedExecutionId, setServiceUnavailable, setRecentSessionsEpoch, setHistoryDrawerOpen });
  const redactHistoryAccessLoss = useCallback((propertyId: string) => {
    setRecentSessions([]);
    setPinnedSessions([]);
    setRecentSessionsNextCursor(null);
    setRecentSessionsIssue('Access to this home changed. Its conversations are no longer shown.');
    setSearchSessions([]);
    setSearchNextCursor(null);
    setSearchIssue('Access to this home changed. Its conversations are no longer shown.');
    const currentSessionId = activeSessionRef.current;
    deniedProperties.current.add(`${currentSessionId}:${propertyId}`);
    clearResultViews(window.sessionStorage, currentSessionId);
    setExecutions((current) => current.map((item) => item.property?.id === propertyId ? {
      ...item, question: 'Unavailable result', blocks: [], originalResponse: null, confirmation: null,
      clarification: null, captureRequests: [], suggestions: [], skillHandoff: null, viewState: null,
    } : item));
    setPendingWork((current) => current.filter((item) => item.execution.property?.id !== propertyId));
  }, [setRecentSessions, setPinnedSessions, setRecentSessionsNextCursor, setRecentSessionsIssue, setSearchSessions, setSearchNextCursor, setSearchIssue, setPendingWork]);
  accessLostRef.current = redactHistoryAccessLoss;
  const landingVisible = executions.length === 0;
  // Once any conversation exists (a turn was sent, or an earlier one opened) the page's starter has served its purpose; a new conversation does not bring it back.
  useEffect(() => { if (executions.length > 0) setRouteContextDismissed(true); }, [executions.length]);
  // FRD v1.111 §11.11: the calm shell (one slim header, no helper copy, state strip, docked follow-ups). Off unless chosen.
  const calm = useCalmAnswers();
  // IW-CONV-006 (FRD v1.112): from the moment a question is sent, its turn is on screen: the question, then a status line in the answer's place.
  const pendingMessage = calm && loading ? inFlight.current?.message ?? null : null;
  const showLanding = landingVisible && !pendingMessage;
  // Also filter on read so conversations persisted before the backend policy
  // shipped do not keep displaying a prompt the homeowner already asked.
  const askedQuestionKeys = new Set(executions.map((execution) => askSuggestionKey(execution.question)));
  // Concierge composition is only useful on the empty starting surface.
  // It is also loaded when a user explicitly returns home without deleting
  // their conversation, which keeps discovery independent from retention.
  const concierge = useConciergeHome(
    !historyLoading && (landingVisible || mode === 'page') && !propertyMismatch ? selectedPropertyId : undefined,
    availabilityEpoch,
    landingVisible,
  );
  // ACUI-006: on the calm landing the desktop rail starts collapsed; an explicit choice is remembered, and a search keeps it open.
  const [railPreference, chooseRailPreference] = useHistoryRailPreference();
  const [railWidth, chooseRailWidth, resetRailWidth] = useHistoryRailWidth();
  const railToggled = useRef(false);
  const railExpanded = initialHistoryOpen || resolveHistoryRailExpanded({ calm, landingVisible, preference: railPreference, searching: historySearchInput.trim().length > 0 });
  // The toggle unmounts with the state it changes, so hand focus to its counterpart after an explicit choice.
  useEffect(() => { if (railToggled.current) { railToggled.current = false; document.getElementById('ask-history-toggle')?.focus(); } }, [railExpanded]);
  // ACUI-001: the launch says which home it is about and leads with that home's state; unknown state keeps the generic prompt.
  const propertyLabel = useSelectedPropertyLabel(selectedPropertyId, Boolean(selectedPropertyId));
  const latestExecution = executions.at(-1);
  const purchaseProperty = !propertyMismatch && selectedPropertyId
    && concierge.view?.propertyId === selectedPropertyId && concierge.view.journeyContext?.state === 'AVAILABLE'
    && (concierge.view.journeyContext.ownershipState === 'UNDER_CONTRACT'
      || (concierge.view.journeyContext.ownershipState === 'RECENT_OWNER'
        && (lifecycleMode === 'PROSPECTIVE_BUYER'
          || (latestExecution?.property?.id === selectedPropertyId && latestExecution.operation?.id?.startsWith('BUYER_'))))) ? selectedPropertyId : null;
  const recentPurchase = Boolean(purchaseProperty && concierge.view?.journeyContext?.ownershipState === 'RECENT_OWNER');
  const landingOpening = calm && !concierge.loading && !concierge.failed && concierge.view ? buildConciergeStateStrip(concierge.view).opening : null;
  const askUnavailable = serviceUnavailable
    || concierge.failureCode === ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED;
  const hasPendingWork = loading || Boolean(input.trim()) || executions.some((execution) => ['NEEDS_ENTITY', 'NEEDS_CLARIFICATION', 'NEEDS_CONTEXT', 'NEEDS_CONFIRMATION', 'RUNNING', 'OUTCOME_UNKNOWN'].includes(execution.status));
  const safeBackTo = resolveDashboardBackHref(initialBackTo, '');
  useEffect(() => { onPendingStateChange?.(hasPendingWork); }, [hasPendingWork, onPendingStateChange]);
  useEffect(() => {
    if (loading && conversationScrollRef.current) conversationScrollRef.current.scrollTo({ top: conversationScrollRef.current.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [loading]);
  const justUpdatedStatus = executions.find((execution) => execution.executionId === justUpdatedExecutionId)?.status;
  useEffect(() => {
    if (!justUpdatedExecutionId || loading) return;
    const timeout = window.setTimeout(() => {
      const article = document.getElementById(`ask-execution-${justUpdatedExecutionId}`);
      // A fresh review card sits below the form it replaced; bring it into view rather than the article top.
      const target = article?.querySelector<HTMLElement>('[data-ask-review-card]') ?? article;
      const container = conversationScrollRef.current;
      if (target && container) container.scrollTo({ top: container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 16, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 50);
    return () => window.clearTimeout(timeout);
  }, [justUpdatedExecutionId, justUpdatedStatus, loading]); // the status too: a form that becomes a review keeps its id
  useEffect(() => { if (mode === 'panel') window.setTimeout(() => textareaRef.current?.focus(), 80); }, [mode]);
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 192)}px`;
    textarea.style.overflowY = textarea.scrollHeight > 192 ? 'auto' : 'hidden';
  }, [input]);

  const scopeLabel = selectedPropertyId ? 'Answers use your selected home record' : 'General home guidance';

  const { ask, retryExecution, regenerateExecution, stopAsking, editAndResend } = useAskRequest({ activePurchaseId: recentPurchase ? null : purchaseProperty, sessionId, loading, executions, selectedPropertyId, lifecycleMode, mode, launchSurface, launchCapabilityId, launchRecord: launchRecord ? { ...launchRecord, message: initialQuestion } : undefined, safeBackTo, requests, inFlight, stoppedRequests, deniedProperties, activeSessionRef, textareaRef, setInput, setError, setNotice, setLoading, setServiceUnavailable, setExecutions, setJustUpdatedExecutionId, setRecentSessionsEpoch });

  const { submit, keyDown, isComposingRef } = useComposerKeys({ input, ask: async (question) => { await ask(question); } });
  const { openingRecentSessionId, sessionActionId, sessionActionIssue, setSessionActionIssue, changeHistorySession, deleteHistorySession, bulkChangeHistorySessions, openRecentSession } = useSessionHistoryActions({ selectedPropertyId, mode, loading, activeSessionRef, activeSessionPropertyRef, setRecentSessions, setPinnedSessions, setSearchSessions, setRecentSessionsEpoch, setServiceUnavailable, setSessionId, setExecutions, setConfirmClear, setJustUpdatedExecutionId, setError, setHistoryLoading, setInput, setHistoryDrawerOpen });
  const resumePendingWork = async (item: AskPendingWorkItem) => {
    if (continuingId || loading) return;
    setContinuingId(item.execution.executionId); setError(null);
    try {
      const response = await api.continueAskExecution(item.execution.executionId, mode === 'page' ? 'ASK_PAGE' : 'GLOBAL_LAUNCHER');
      if (!response.success || !response.data) throw new Error(response.message || 'Could not resume this request.');
      const resumed = response.data;
      if ((resumed.property?.id ?? undefined) !== selectedPropertyId) throw new Error('Select the matching home before resuming this request.');
      activeSessionRef.current = resumed.sessionId;
      activeSessionPropertyRef.current = resumed.property?.id ?? selectedPropertyId;
      setSessionId(resumed.sessionId); setHistoryLoading(true);
      const history = await api.getAskSession(resumed.sessionId);
      if (!history.success || !history.data) throw new Error(history.message || 'Could not load the pending conversation.');
      setExecutions(history.data.executions);
      setJustUpdatedExecutionId(resumed.executionId);
      setPendingWork((current) => current.filter((pending) => pending.execution.sessionId !== resumed.sessionId));
      if (mode === 'page') updateAskLocation({ sessionId: resumed.sessionId, propertyId: resumed.property?.id ?? selectedPropertyId, executionId: resumed.executionId }, 'push');
    } catch (caught) {
      if (askServiceIsPaused(caught)) {
        setServiceUnavailable(true);
        setError(null);
      } else {
        setError(caught instanceof Error ? caught.message : 'Could not resume this request.');
      }
    } finally { setHistoryLoading(false); setContinuingId(null); }
  };

  // A follow-up from inside a block is the next turn of this same conversation.
  const launchInline = (input: AskWorkspaceHrefInput) => {
    const question = input.question?.trim();
    if (!question) return;
    void ask(question, undefined, input.launchOperationId ? { operationId: input.launchOperationId, entityType: input.launchEntityType ?? undefined, entityId: input.launchEntityId ?? undefined, actionId: input.launchActionId ?? undefined, decisionThreadId: input.launchDecisionThreadId ?? undefined, workItemId: input.launchWorkItemId ?? undefined, journeyId: input.launchJourneyId ?? undefined, contextVersion: input.launchContextVersion ?? undefined, propertyId: input.propertyId ?? undefined } : undefined);
  };
  // Work can hold an execution from another conversation; it replaces this transcript, the way choosing it from history does.
  const openExecution = async (targetSessionId: string, executionId: string): Promise<boolean> => {
    if (loading) return false;
    try {
      const history = await api.getAskSession(targetSessionId);
      if (!history.success || !history.data) throw new Error(history.message || 'Could not load that conversation.');
      const target = history.data.executions.find((item) => item.executionId === executionId);
      if ((target?.property?.id ?? selectedPropertyId) !== selectedPropertyId) throw new Error('Select the matching home to open this.');
      activeSessionRef.current = targetSessionId;
      activeSessionPropertyRef.current = target?.property?.id ?? selectedPropertyId;
      setSessionId(targetSessionId);
      setExecutions(history.data.executions);
      setJustUpdatedExecutionId(executionId);
      if (mode === 'page') updateAskLocation({ sessionId: targetSessionId, propertyId: target?.property?.id ?? selectedPropertyId, executionId }, 'push');
      return true;
    } catch (caught) {
      if (askServiceIsPaused(caught)) setServiceUnavailable(true);
      else setError(caught instanceof Error ? caught.message : 'Could not open that.');
      return false;
    }
  };
  useAskQuestionRequests(launchInline);
  useAskPreferencesRequests(() => { if (!askUnavailable) setPreferencesOpen(true); });
  const inlineApi: AskInlineApi = { launch: launchInline, openExecution };
  const visiblePendingWork = pendingWork.filter((item) => item.execution.sessionId !== sessionId && item.execution.status !== 'NEEDS_CLARIFICATION');
  const visibleRecentSessions = recentSessions.filter((item) => item.sessionId !== sessionId && (effectiveHistoryScope === 'ALL_HOMES' || item.property.id === selectedPropertyId));
  const continuityWorkflowActive = Boolean(latestExecution?.captureRequests.some((request) => request.captureKey === 'HOME_DIGITAL_WILL_EDITOR_INPUTS' || request.captureKey === 'HOME_DIGITAL_WILL_METADATA_INPUTS'));
  // ACUI-004: extra composer inputs, offered only when the conversation has one deterministic evidence target for this home.
  const composerAffordances = latestExecution && latestExecution.property?.id === selectedPropertyId && !deniedProperties.current.has(`${sessionId}:${latestExecution.property?.id}`) ? deriveComposerAffordances(latestExecution) : [];
  const knownActiveSession = [...pinnedSessions, ...recentSessions, ...searchSessions].find((item) => item.sessionId === sessionId);
  const activeConversation = executions.length > 0 && latestExecution && latestExecution.property?.id === selectedPropertyId && !deniedProperties.current.has(`${sessionId}:${latestExecution.property?.id}`) ? {
    sessionId,
    title: executions[0].question,
    property: latestExecution.property ?? { id: selectedPropertyId ?? 'general', label: selectedPropertyId ? 'Selected home' : 'General home guidance' },
    latestStatus: latestExecution.status,
    latestExecutionId: latestExecution.executionId,
    executionCount: executions.length,
    lastActiveAt: latestExecution.updatedAt,
    // The rail's loaded row for this conversation carries its lifecycle state and any homeowner-authored title.
    pinned: knownActiveSession?.pinned ?? false,
    archived: knownActiveSession?.archived ?? false,
    titleSetByUser: knownActiveSession?.titleSetByUser ?? false,
    ...(knownActiveSession?.titleSetByUser ? { title: knownActiveSession.title } : {}),
  } satisfies AskRecentSessionSummary : null;
  const historySearchActive = Boolean(historySearchInput.trim());
  const historySearchPending = historySearchActive && historySearchInput.trim() !== historySearchTerm;
  const inHistoryScope = (item: AskRecentSessionSummary) => effectiveHistoryScope === 'ALL_HOMES' || item.property.id === selectedPropertyId;
  // The open conversation leads the recent list unless it lives in the pinned group or the archive.
  const activeLeadsRecent = activeConversation && !activeConversation.pinned && !activeConversation.archived;
  const historySessions = historySearchActive
    ? historySearchPending ? [] : searchSessions.filter(inHistoryScope)
    : historyView === 'ARCHIVED' ? recentSessions.filter(inHistoryScope)
      : effectiveHistoryScope === 'ALL_HOMES' ? recentSessions : activeLeadsRecent ? [activeConversation, ...visibleRecentSessions] : visibleRecentSessions;
  const historyPinnedSessions = historyView === 'RECENT' ? pinnedSessions.filter(inHistoryScope) : [];
  const historyRailLoading = historySearchActive ? historySearchPending || searchLoading : recentSessionsLoading;
  const historyRailLoadingMore = historySearchActive ? searchLoadingMore : recentSessionsLoadingMore;
  const historyRailHasMore = historySearchActive ? !historySearchPending && Boolean(searchNextCursor) : Boolean(recentSessionsNextCursor);
  const historyRailIssue = sessionActionIssue ?? (historySearchActive ? searchIssue : recentSessionsIssue);
  const loadMoreHistory = historySearchActive ? loadMoreSearchSessions : loadMoreRecentSessions;
  const pageEntity = mode === 'panel' && routeContext && routeContext.propertyId === selectedPropertyId ? { entityType: routeContext.entityType, entityId: routeContext.entityId } : null;
  const personalizedFeaturedPrompts = concierge.view ? visibleConciergeFeaturedPrompts(concierge.view, pageEntity) : [];
  const usingFallbackPrompts = personalizedFeaturedPrompts.length === 0;
  const featuredPrompts = usingFallbackPrompts ? fallbackPrompts : personalizedFeaturedPrompts;
  const latestExecutionId = latestExecution?.executionId ?? '';
  const starterDismissal = useStarterDismissal(latestExecution?.executionId);
  // Governed typed actions are available in both shells. Historical strings stay in the calm compatibility row;
  // the non-calm shell continues to render those old strings on their original execution card.
  const followUps = starterDismissal.visible(
    calm || latestExecution?.suggestedNextActionsGoverned === true
      ? followUpItems(latestExecution, askedQuestionKeys, askSuggestionKey)
      : [],
  );
  // A typed action submits its transcript message with verified-selection proof; a historical string is asked as plain text,
  // exactly as before (SUGGESTED_NEXT_ACTIONS plan §9 Phase 1 compatibility boundary).
  const pickFollowUp = (item: FollowUpItem) => {
    if (!latestExecution) return;
    if (item.kind === 'ACTION') void ask(item.action.message, undefined, { sourceExecutionId: latestExecution.executionId }, { suggestedAction: { actionId: item.action.id, fromExecutionId: latestExecution.executionId } });
    else void ask(item.text, undefined, { sourceExecutionId: latestExecution.executionId });
  };
  const fullWorkspaceHref = buildAskWorkspaceHref({
    propertyId: selectedPropertyId,
    sessionId,
    executionId: latestExecutionId,
    backTo: safeBackTo,
    launchSurface,
    launchCapabilityId,
  });
  const runPrompt = (prompt: AskCapabilityPrompt, source: AskPromptSource) => {
    if (!sessionId || loading) return;
    const attribution = { promptId: prompt.id, categoryId: prompt.categoryId, source } satisfies AskPromptAttribution;
    track('ask_prompt_selected', { propertyId: selectedPropertyId ?? null, ...attribution });
    // A reviewed explorer entry declares its operation; it rides in launchContext like any declared action (createAskExecution validates it).
    // A reviewed explorer entry also names itself, so the server can join its capability lifecycle to this selection.
    const discovery = discoveryClaimFor(prompt, source);
    void ask(prompt.question, attribution, prompt.operationId ? { ...prompt.context, operationId: prompt.operationId, ...(discovery ? { discovery } : {}) } : prompt.context);
  };
  // Explore with Cozy: topic selection is view state only; only a starter sends, once, with its declared operation and this property.
  const explore = useExploreWithCozy({ view: concierge.view, loading: concierge.loading, failed: concierge.failed, propertyId: selectedPropertyId, sessionId, busy: loading || !sessionId, hasConversation: executions.length > 0, startNewConversation: startNewSession, scrollRef: conversationScrollRef, ask });
  const explorerProps = {
    groups: concierge.view?.capabilityGroups ?? [],
    onOpen: () => track('ask_capability_explorer_opened', { propertyId: selectedPropertyId ?? null, groupCount: concierge.view?.capabilityGroups.length ?? 0, capabilityCount: concierge.view?.capabilityGroups.reduce((count, group) => count + group.capabilityIds.length, 0) ?? 0 }),
    onSelect: (prompt: AskCapabilityPrompt) => { if (explore.focus) explore.close(); runPrompt(prompt, 'EXPLORER'); },
    onSearchInteraction: explore.explorerSearch,
  };
  const explorer = <CapabilityExplorer chip={calm} {...explorerProps} />;
  const moreIdeas = <CapabilityExplorer row {...explorerProps} />;
  const renderComposer = (placement: 'hero' | 'footer') => (
    <form onSubmit={submit} className={cn('group mx-auto w-full', placement === 'hero' ? 'max-w-none' : calm ? 'max-w-[1140px]' : 'max-w-3xl')} aria-label="Ask Cozy question">
      {purchaseProperty && <BuyerPurchaseBar key={purchaseProperty} propertyId={purchaseProperty}
        operation={latestExecution?.property?.id === purchaseProperty ? latestExecution.operation?.id : undefined}
        refreshKey={latestExecution?.status === 'COMPLETED' ? latestExecution.updatedAt : ''}
        disabled={!online || loading || !sessionId || !!input.trim()}
        onAsk={(message, operationId) => void ask(message, undefined, { propertyId: purchaseProperty, operationId })} />}
      {!online && <OfflineNotice />}{notice && !error && <p className="mb-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600" role="status" data-ask-notice="">{notice}</p>}
      {error && <div className="mb-2 flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700" role="alert"><AlertTriangle className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">{error}</span>
        {input.trim() && !loading && sessionId && <button type="button" onClick={() => void ask(input)} className="shrink-0 rounded-lg border border-red-200 bg-white px-2 py-1 font-semibold text-red-800 hover:bg-red-100">Try again</button>}</div>}
      <div className={cn('flex gap-2 border border-stone-200/90 bg-white p-2 shadow-[0_4px_20px_rgba(15,36,29,0.06),0_1px_2px_rgba(15,36,29,0.04)] transition-all duration-150 focus-within:border-emerald-700/60 focus-within:ring-4 focus-within:ring-emerald-500/10', placement === 'hero' ? cn('rounded-2xl p-3 shadow-[0_12px_32px_-12px_rgba(15,36,29,0.16)]', calm && (input.includes('\n') ? 'min-h-[68px] items-end rounded-3xl border-emerald-900/15 px-4 py-2.5 shadow-[0_14px_36px_-12px_rgba(15,36,29,0.14),0_2px_6px_rgba(15,36,29,0.05)] focus-within:border-emerald-700 focus-within:ring-emerald-500/15 sm:px-5' : 'min-h-[68px] items-center rounded-full border-emerald-900/15 px-4 py-2.5 shadow-[0_14px_36px_-12px_rgba(15,36,29,0.14),0_2px_6px_rgba(15,36,29,0.05)] focus-within:border-emerald-700 focus-within:ring-emerald-500/15 max-sm:flex-wrap max-sm:justify-end max-sm:rounded-3xl sm:px-5')) : 'items-end rounded-2xl')}>
        <textarea ref={textareaRef} onPaste={(event) => { if (event.clipboardData?.files?.length) { event.preventDefault(); if (!loading) seedFileIntake(event.clipboardData.files, event.currentTarget); } }} value={input} onChange={(event) => { setInput(event.target.value); if (sessionId) window.localStorage.setItem(draftStorageKey(selectedPropertyId, sessionId), event.target.value); }} onKeyDown={keyDown} onCompositionStart={() => { isComposingRef.current = true; }} onCompositionEnd={() => { isComposingRef.current = false; }} rows={1} maxLength={4000} placeholder={calm && placement === 'hero' && propertyLabel ? `Ask anything about ${propertyLabel}…` : placement === 'footer' && phoneWidth ? 'Ask a follow-up…' : 'Ask anything about your home…'} className={cn('max-h-48 flex-1 resize-none bg-transparent px-1 text-slate-900 outline-none placeholder:text-slate-500', placement === 'hero' ? (calm ? 'min-h-10 py-2 text-base leading-6 max-sm:basis-full' : 'min-h-11 py-2.5 text-base leading-6') : 'min-h-10 py-2 text-sm')} />
        {latestExecution && composerAffordances.map((affordance) => <AttachEvidenceControl key={affordance.id} variant="composer" label={affordance.label}
          event={{ entityType: affordance.target.entityType, id: affordance.target.id, title: affordance.target.title }} propertyId={selectedPropertyId} disabled={loading || !sessionId}
          onAttached={(documentId) => void ask(affordance.target.message, undefined, { entityType: affordance.target.entityType, entityId: affordance.target.id, sourceExecutionId: latestExecution.executionId, operationId: 'CAPTURE_EVIDENCE_CONFIRM', documentId })} />)}
        <ComposerToolsMenu disabled={loading} embedded={placement === 'hero' && calm} canAttachChatFile={Boolean(selectedPropertyId || lifecycleMode === 'PROSPECTIVE_BUYER')} attachedCount={attachedCount} onAttachChatFile={(opener) => { attachOpenerRef.current = opener; setAttachOpen(true); }} onAddHomeRecordFile={(opener) => openFileIntake(opener)} onScanLabel={selectedPropertyId ? (opener) => openFileIntake(opener, null, 'APPLIANCE_LABEL') : undefined} onOpenCandidates={(opener) => { candidatesOpenerRef.current = opener; setCandidatesOpen(true); }} />
        {selectedPropertyId && (
          <button
            type="button"
            disabled={loading}
            aria-label="Snap a photo or scan a label"
            title="Snap a photo of an issue, receipt, or appliance label"
            onClick={(event) => openFileIntake(event.currentTarget, null, 'APPLIANCE_LABEL')}
            className={cn('grid h-10 w-10 shrink-0 place-items-center transition disabled:cursor-not-allowed disabled:opacity-40', placement === 'hero' && calm ? 'rounded-full text-stone-600 hover:bg-stone-100' : 'rounded-full border border-stone-200 bg-white text-stone-600 hover:bg-stone-50')}
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {lifecycleMode === 'PROSPECTIVE_BUYER' && <button type="button" onClick={() => setLifecycleMode(null)} data-ask-buyer-mode="" aria-label="Looking to buy. Turn off" title="Looking to buy. Select to turn off." className="shrink-0 self-center rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100">Looking to buy ×</button>}
        <VoiceInputButton large={placement === 'hero' && !calm} embedded={placement === 'hero' && calm} disabled={loading || !sessionId} getValue={() => inputRef.current}
          onChange={(value) => { setInput(value); if (sessionId) window.localStorage.setItem(draftStorageKey(selectedPropertyId, sessionId), value); }} />
        {loading && inFlight.current
          ? <button key="stop" type="button" onClick={stopAsking} aria-label="Stop" title="Stop waiting. Your question returns to the box; Cozy may still finish, and that answer would be in your history." className={cn('grid shrink-0 place-items-center bg-slate-800 text-white transition hover:bg-slate-900', placement === 'hero' ? 'h-10 w-10 rounded-xl' : 'h-10 w-10 rounded-xl')}><Square className="h-4 w-4" /></button>
          : <button key="send" type="submit" disabled={!input.trim() || loading || !sessionId || !online} aria-label="Send question" className={cn('grid h-10 w-10 shrink-0 place-items-center bg-emerald-900 text-white transition hover:bg-emerald-950 disabled:cursor-not-allowed disabled:opacity-40', placement === 'hero' && calm ? 'rounded-full' : 'rounded-xl')}><Send className="h-4 w-4" /></button>}
      </div>
      {calm ? <p className="mb-0 mt-1.5 min-h-[16px] px-1 text-[11px] text-slate-600 opacity-0 transition-opacity group-focus-within:opacity-100">Enter to send · Shift+Enter for a new line</p> : <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-600"><span>Enter to send · Shift+Enter for a new line</span><span className="flex items-center gap-1"><CheckCircle2 className="h-3 w-3" />Record-based when available</span></div>}
    </form>
  );

  return (
    <AskInlineContext.Provider value={inlineApi}>
    <CandidateHomesDialog open={candidatesOpen} onOpenChange={setCandidatesOpen} returnFocusRef={candidatesOpenerRef} onBuyerActivity={() => setLifecycleMode('PROSPECTIVE_BUYER')} onCompare={single => { setLifecycleMode('PROSPECTIVE_BUYER'); void ask(single ? 'Show my candidate home costs' : 'Compare my candidate homes', undefined, single ? { operationId: 'CANDIDATE_HOMES_REVIEW' } : undefined, { buyerMode: 'PROSPECTIVE_BUYER' }); }} />
    <ComposerAttachButton propertyId={selectedPropertyId} buyerMode={lifecycleMode === 'PROSPECTIVE_BUYER'} sessionId={sessionId} disabled={loading} hideTrigger open={attachOpen} onOpenChange={setAttachOpen} returnFocusRef={attachOpenerRef} onCountChange={setAttachedCount} onContinueInHomeRecords={continueChatFileInHomeRecords} />
    <PreferenceMemoryDialog open={preferencesOpen} onOpenChange={setPreferencesOpen} propertyId={selectedPropertyId} />
    <AskIntakeDialog open={intakeOpen} onOpenChange={setIntakeOpen} presetKind={intakePresetKind} labelPreset={intakeLabelPreset} propertyId={selectedPropertyId} returnFocusRef={intakeOpenerRef} onRecordChanged={refreshIntakeSource} seedFiles={intakeSeedFiles} onSeedConsumed={() => setIntakeSeedFiles(null)} resumeRecordId={intakeResumeRecordId} onResumeConsumed={() => setIntakeResumeRecordId(null)} />
    <div data-ask-layout={mode === 'page' ? 'full-window' : 'panel'} onDragOver={(event) => { if (event.dataTransfer?.types?.includes('Files')) event.preventDefault(); }} onDrop={(event) => { if (!event.dataTransfer?.files?.length) return; event.preventDefault(); if (!loading) seedFileIntake(event.dataTransfer.files, null); }} className={cn('flex min-h-0 flex-col', mode === 'page' ? 'h-full bg-white' : 'h-full bg-slate-50', calm && 'ask-calm')}>
      {/* Safe-area padding only changes anything on the mobile full-screen
          sheet (mode="panel" below the lg breakpoint, where this header sits
          flush against the device's actual top edge/notch); env() resolves
          to 0 on the desktop floating panel and the dashboard-embedded page
          view, so it's harmless to apply unconditionally rather than
          threading a separate "is this the mobile sheet" signal through. */}
      <header className={cn('flex items-center justify-between border-b border-slate-200 bg-white', calm && mode === 'page' && 'hidden', mode === 'page' ? (calm ? 'min-h-12 px-4 sm:px-6' : 'min-h-16 px-4 sm:px-6') : 'px-4 py-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] sm:px-5')}>
        <div className="min-w-0"><div className="flex items-center gap-3"><span className={cn('grid place-items-center bg-teal-700 text-white', mode === 'page' ? (calm ? 'h-8 w-8 rounded-xl' : 'h-9 w-9 rounded-xl lg:hidden') : 'h-9 w-9 rounded-xl')}><Sparkles className="h-4 w-4" /></span><div>{mode === 'page' ? <h1 className="text-lg font-semibold tracking-tight text-slate-950">Ask Cozy</h1> : <h2 className="font-semibold text-slate-950">Ask Cozy</h2>}{!calm && <p className="truncate text-xs text-slate-500">{scopeLabel}</p>}</div></div></div>
        <div className="flex items-center gap-1">
          {!askUnavailable && <button type="button" aria-label="Ask Cozy preferences" onClick={() => setPreferencesOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"><SlidersHorizontal className="h-4 w-4" aria-hidden="true" />{!calm && <span className="hidden md:inline">Preferences</span>}</button>}
          {selectedPropertyId && <IntelligenceRefreshStatus propertyId={selectedPropertyId} compact={calm} />}
          {mode === 'page' && !askUnavailable && <button type="button" aria-label="Open conversation history" onClick={() => setHistoryDrawerOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 lg:hidden"><History className="h-4 w-4" /><span className="hidden sm:inline">Conversations</span></button>}
          {mode === 'page' && executions.length > 0 && !askUnavailable && <><button type="button" aria-label="New Ask Cozy session" onClick={startNewSession} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50 lg:hidden"><Sparkles className="h-4 w-4" /><span className="hidden sm:inline">New conversation</span></button><button type="button" aria-label="Delete current conversation" onClick={() => setConfirmClear(true)} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"><Trash2 className="h-4 w-4" />{!calm && <span className="hidden md:inline">Delete</span>}</button></>}
          {/* UX-10 (consolidated plan 1B): the panel reaches the same session lifecycle as the page without leaving the host route. */}
          {mode === 'panel' && !askUnavailable && <>
            {executions.length > 0 && <button type="button" aria-label="New Ask Cozy session" disabled={loading} onClick={startNewSession} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50"><Sparkles className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">New</span></button>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button type="button" aria-label="Recent conversations" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"><History className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Recent</span></button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 w-72 overflow-y-auto">
                <DropdownMenuLabel className="text-xs font-normal text-slate-500">Recent conversations</DropdownMenuLabel>
                {recentSessionsLoading && visibleRecentSessions.length === 0 ? <DropdownMenuItem disabled>Loading…</DropdownMenuItem>
                  : visibleRecentSessions.length === 0 ? <DropdownMenuItem disabled>No other conversations yet</DropdownMenuItem>
                  : visibleRecentSessions.slice(0, 8).map((recent) => <DropdownMenuItem key={recent.sessionId} disabled={loading || Boolean(openingRecentSessionId)} onSelect={() => void openRecentSession(recent)}><span className="truncate">{recent.title}</span></DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
            {executions.length > 0 && <button type="button" aria-label="Delete current conversation" onClick={() => setConfirmClear(true)} className="inline-flex min-h-10 items-center rounded-xl px-3 py-2 text-slate-600 hover:bg-slate-100"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>}
          </>}
          {mode === 'panel' && <Link href={fullWorkspaceHref} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50"><Maximize2 className="h-4 w-4" />Full workspace</Link>}
          {onClose && <button type="button" onClick={onClose} aria-label="Close Ask Cozy" data-ask-panel-close="" className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Close</button>}
        </div>
      </header>

      {mode === 'page' && (
        <Sheet open={historyDrawerOpen} onOpenChange={setHistoryDrawerOpen}>
          <SheetContent side="left" className="flex w-[min(22rem,92vw)] flex-col bg-slate-50 p-4 pt-[calc(env(safe-area-inset-top)+1rem)]">
            <SheetHeader className="pr-12 text-left">
              <SheetTitle>Ask Cozy conversations</SheetTitle>
              <SheetDescription>Start something new or continue a conversation from an accessible home.</SheetDescription>
            </SheetHeader>
            <div className="mt-5 min-h-0 flex-1">
              <ConversationHistoryNav items={historySessions} pinnedItems={historyPinnedSessions} view={historyView} onViewChange={(nextView) => { setSessionActionIssue(null); setHistorySearchInput(''); setHistoryView(nextView); }} onSessionChange={changeHistorySession} onSessionDelete={deleteHistorySession} onBulkAction={bulkChangeHistorySessions} busySessionId={sessionActionId} activeSessionId={executions.length > 0 ? sessionId : ''} loading={historyRailLoading} loadingMore={historyRailLoadingMore} hasMore={historyRailHasMore} issue={historyRailIssue} openingId={openingRecentSessionId} query={historySearchInput} scope={effectiveHistoryScope} selectedHomeAvailable={Boolean(selectedPropertyId)} selectedPropertyId={selectedPropertyId} selectedPropertyLabel={propertyLabel} onQueryChange={setHistorySearchInput} onScopeChange={setHistoryScope} onOpen={(recent) => void openRecentSession(recent)} onNew={startNewSession} onLoadMore={() => void loadMoreHistory()} backHref={safeBackTo} backLabel={initialBackLabel} />
            </div>
          </SheetContent>
        </Sheet>
      )}

      <Sheet open={Boolean(contextExecution && contextContentAvailable && !wideContextPanel)} onOpenChange={(open) => { if (!open) closeResponseContext(); }}>
        <SheetContent side="right" className="flex w-[min(24rem,94vw)] flex-col p-4 pt-[calc(env(safe-area-inset-top)+1rem)] sm:max-w-sm">
          <SheetHeader className="sr-only">
            <SheetTitle>Response context</SheetTitle>
            <SheetDescription>Sources, assumptions, limitations, related records, and output records for the selected Ask Cozy response.</SheetDescription>
          </SheetHeader>
          {contextExecution && contextContentAvailable && <ResponseContextContent execution={contextExecution} headingRef={contextHeadingRef} onClose={closeResponseContext} showCloseButton={false} propertyDisplayLabel={contextExecution.property?.id === selectedPropertyId ? propertyLabel : null} renderNavigation={(navigation) => navigation?.href ? <AskContextLink href={navigation.href} className="inline-flex min-h-10 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-teal-800 hover:border-teal-300 hover:bg-teal-50">{navigation.label}</AskContextLink> : null} />}
        </SheetContent>
      </Sheet>

      {confirmClear && !askUnavailable && <div className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"><span className="flex-1">Delete this Ask conversation and its feedback? Home records and artifacts created through Ask will remain unchanged.</span><button type="button" disabled={loading} onClick={() => void clearHistory()} className="min-h-10 rounded-xl bg-red-700 px-3 font-semibold text-white">Delete conversation</button><button type="button" disabled={loading} onClick={() => setConfirmClear(false)} className="min-h-10 rounded-xl px-3 font-semibold">Keep it</button></div>}

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{askUnavailable ? 'Ask Cozy is temporarily unavailable. Your saved data is unchanged.' : loading ? 'Ask is checking your home record.' : error ? `Ask error: ${error}` : executions.length ? `Ask response updated. Latest status: ${executions[executions.length - 1].status.toLowerCase().replace(/_/g, ' ')}.` : 'Ask is ready.'}</div>
      <div className="flex min-h-0 flex-1">
        {mode === 'page' && !askUnavailable && (
          railExpanded ? (
          <aside id="ask-history-rail" style={{ width: railWidth }} className="relative hidden shrink-0 border-r border-stone-200/80 bg-[#F4F2EC] px-3 py-4 lg:flex lg:flex-col" aria-label="Conversation history">
            {calm && <button type="button" id="ask-history-toggle" onClick={() => { setHistorySearchInput(''); railToggled.current = true; chooseRailPreference('collapsed'); }} aria-expanded="true" aria-controls="ask-history-rail" className="mb-2 inline-flex min-h-8 items-center gap-1.5 self-end rounded-lg px-2 text-xs font-medium text-stone-500 hover:bg-stone-200/60 hover:text-stone-800"><ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />Hide history</button>}
            <ConversationHistoryNav items={historySessions} pinnedItems={historyPinnedSessions} view={historyView} onViewChange={(nextView) => { setSessionActionIssue(null); setHistorySearchInput(''); setHistoryView(nextView); }} onSessionChange={changeHistorySession} onSessionDelete={deleteHistorySession} onBulkAction={bulkChangeHistorySessions} busySessionId={sessionActionId} activeSessionId={executions.length > 0 ? sessionId : ''} loading={historyRailLoading} loadingMore={historyRailLoadingMore} hasMore={historyRailHasMore} issue={historyRailIssue} openingId={openingRecentSessionId} query={historySearchInput} scope={effectiveHistoryScope} selectedHomeAvailable={Boolean(selectedPropertyId)} selectedPropertyId={selectedPropertyId} selectedPropertyLabel={propertyLabel} onQueryChange={setHistorySearchInput} onScopeChange={setHistoryScope} onOpen={(recent) => void openRecentSession(recent)} onNew={startNewSession} onLoadMore={() => void loadMoreHistory()} backHref={safeBackTo} backLabel={initialBackLabel} discoverySlot={<ExploreRailGroup state={explore.state} activeTopicId={explore.focus} onOpen={explore.openFrom('RAIL')} onAskShortcut={(question) => { if (explore.focus) explore.close(); void ask(question); }} moreIdeas={moreIdeas} onVisible={explore.topicsVisible('RAIL')} />} />
            <HistoryRailResizeHandle width={railWidth} onWidthChange={chooseRailWidth} onReset={resetRailWidth} />
          </aside>
          ) : (
          <CollapsedConversationRail onNew={startNewSession} onExpand={() => { railToggled.current = true; chooseRailPreference('expanded'); }} onExplore={() => explore.openFrom('COLLAPSED_RAIL')(explore.state.topics[0]?.id ?? 'HOME_CARE')} statusSlot={calm && selectedPropertyId ? <IntelligenceRefreshStatus propertyId={selectedPropertyId} compact showLabel={false} /> : undefined} />
          )
        )}
        <div className="relative flex min-w-0 flex-1 flex-col">
      {mode === 'page' && !askUnavailable && <ExploreDisclosure state={explore.state} activeTopicId={explore.focus} onOpen={explore.openFrom('DISCLOSURE')} onAskShortcut={(question) => { if (explore.focus) explore.close(); void ask(question); }} moreIdeas={moreIdeas} onPanelVisible={explore.topicsVisible('DISCLOSURE')} onOpenHistory={() => setHistoryDrawerOpen(true)} />}
      {/* A region, not a second <main>: in page mode the dashboard layout already provides the page's one main landmark. */}
      <div role="region" aria-label="Conversation" ref={conversationScrollRef} style={{ scrollPaddingBottom: composerMeasure.height ? composerMeasure.height + 16 : undefined }} onScroll={(event) => { const node = event.currentTarget; setShowJumpToLatest(node.scrollHeight - node.scrollTop - node.clientHeight > node.clientHeight); }} data-ask-scroll-container="" data-composer-measured-height={composerMeasure.height || undefined} className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', calm && mode === 'page' && 'bg-[#FAF8F4]', mode === 'page' ? (calm ? 'px-4 pb-6 pt-5 sm:px-6 lg:px-10 lg:pt-8' : 'px-4 pb-8 pt-8 sm:px-6 lg:px-10 lg:pt-12') : 'px-4 py-5 sm:px-5')}>
        {explore.focus && <ExploreFocusedView topics={explore.state.topics} topicId={explore.focus} busy={loading || !sessionId} onSelectTopic={explore.openFrom('FOCUSED_VIEW')} onStart={explore.start} onClose={explore.close} onStartersVisible={explore.startersVisible} selector={explore.selector} onChooseTarget={explore.chooseTarget} onCancelSelector={explore.cancelSelector} onRetrySelector={explore.retrySelector} />}
        <div className={explore.focus ? 'hidden' : 'contents'}>
        {calm && mode === 'page' && <h1 className="sr-only">Ask Cozy</h1>}
        {historyLoading ? <div className="flex h-32 items-center justify-center text-sm text-slate-500"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading conversation</div> : askUnavailable ? (
          <section className="mx-auto mt-6 max-w-2xl rounded-3xl border border-amber-200 bg-amber-50/80 px-5 py-8 text-center sm:px-8" role="status" aria-labelledby="ask-paused-title">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white text-amber-700 shadow-sm"><AlertTriangle className="h-5 w-5" /></span>
            <h2 id="ask-paused-title" className="mt-4 text-xl font-semibold text-slate-950">Ask Cozy is taking a short pause</h2>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-600">Your home records and saved conversations are unchanged. Please try again shortly.</p>
            <button type="button" onClick={() => { setServiceUnavailable(false); setAvailabilityEpoch((current) => current + 1); }} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800">
              <RefreshCw className="h-4 w-4" />Try again
            </button>
          </section>
        ) : showLanding ? (
          <div className={cn('mx-auto w-full', calm ? 'max-w-[920px] sm:pt-[3vh]' : 'max-w-4xl')}>
            {mode === 'panel' && routeContext && !routeContextDismissed && routeContext.propertyId === selectedPropertyId && <RouteContextStarter context={routeContext} disabled={loading || !online} onDismiss={() => setRouteContextDismissed(true)} onStart={(context) => { setRouteContextDismissed(true); void ask(context.starterQuestion, undefined, { entityType: context.entityType, entityId: context.entityId, operationId: context.operationId }); }} />}
            {/* The date, the address and the subhead are gone: the address is in the property selector and the placeholder, and the one line
                below is the state of the home. The composer is the centre of the page. */}
            {calm ? (
              <div className="relative mb-5 overflow-hidden rounded-3xl border border-emerald-950/10 bg-gradient-to-br from-[#0F2F24] via-[#163D30] to-[#1E4F3D] px-6 py-5 text-white shadow-[0_16px_40px_-14px_rgba(15,47,36,0.35)] sm:mb-6 sm:px-7 sm:py-6">
                <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-emerald-400/20 blur-3xl" />
                <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 left-1/3 h-48 w-48 rounded-full bg-amber-300/15 blur-3xl" />
                <div className="relative flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-emerald-100 backdrop-blur-sm">
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                    {propertyLabel ? propertyLabel : 'Your Home Advisor'}
                  </span>
                </div>
                <h2 className="relative mt-3 text-[22px] font-semibold leading-tight tracking-[-0.025em] text-white sm:text-[28px]" data-calm-headline={landingOpening ? 'state' : 'generic'}>
                  {recentPurchase ? 'Welcome home. What would you like to tackle first?' : purchaseProperty ? 'What would you like to check before closing?' : landingOpening ?? 'How can I help with your home today?'}
                </h2>
                <p className="relative mt-1.5 text-sm text-emerald-100/80">
                  {recentPurchase ? 'Review moving tasks, first-90-day expenses and handoff.' : purchaseProperty ? 'Review your next step, closing dates and outstanding documents.' : 'Ask about maintenance, appliances, warranties, local pros, or snap a photo of anything in your home.'}
                </p>
              </div>
            ) : <p className="mb-4 max-w-2xl text-base leading-7 text-slate-600">Understand your home, compare options, and take the right next step—with answers grounded in your home record.</p>}
            {!calm && renderComposer('hero')}
            {calm ? <CalmLanding composer={renderComposer('hero')} headlineShownAbove={Boolean(landingOpening)} view={concierge.view} loading={concierge.loading} failed={concierge.failed} hasProperty={Boolean(selectedPropertyId)} starters={featuredPrompts} usingFallbackStarters={usingFallbackPrompts} onAsk={(prompt, source) => runPrompt(prompt, source)} /> : <section className="mt-7" aria-labelledby="ask-suggestions-title">
              <h2 id="ask-suggestions-title" className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Popular ways to use Ask Cozy</h2>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">{featuredPrompts.map((prompt) => <button type="button" key={prompt.id} onClick={() => runPrompt(prompt, usingFallbackPrompts ? 'FALLBACK' : prompt.source)} className="group rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-teal-300 hover:shadow-md"><span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-teal-700"><CapabilityCategoryIcon categoryId={prompt.categoryId} className="h-3.5 w-3.5" />{prompt.categoryLabel}</span><span className="mt-1.5 block text-sm font-medium text-slate-700 group-hover:text-teal-900">{prompt.question}</span></button>)}</div>
              {explorer}
            </section>}
            <div className={calm ? 'mt-5' : 'mt-8'}><PendingWorkInbox items={visiblePendingWork} loadingId={continuingId} dismissingId={dismissingPendingId} onResume={(item) => void resumePendingWork(item)} onDismiss={(item) => void dismissPendingWork(item)} calm={calm} onViewWork={() => void ask('What needs me?')} /></div>
            {pendingLoading && <p className="mt-4 text-xs text-slate-600" role="status">Checking for pending Ask requests…</p>}
            {!calm && <ConciergeHome propertyId={selectedPropertyId} view={concierge.view} loading={concierge.loading} failed={concierge.failed} onAsk={(prompt, source) => runPrompt(prompt, source)} />}
          </div>
        ) : (
          <div className={cn('mx-auto', calm ? 'max-w-[1140px] space-y-5' : 'max-w-3xl space-y-7')}>
            <PendingWorkInbox items={visiblePendingWork} loadingId={continuingId} dismissingId={dismissingPendingId} onResume={(item) => void resumePendingWork(item)} onDismiss={(item) => void dismissPendingWork(item)} calm={calm} onViewWork={() => void ask('What needs me?')} />
            {pendingLoading && <p className="text-xs text-slate-600" role="status">Checking for pending Ask requests…</p>}
            {/* ASK_COZY_INTERACTION_MODEL_UI_FRD RES-001/RES-003/MAINT-003: a
                bare filter refinement ("only show urgent") creates its own
                execution row (a fresh authoritative query is unavoidable --
                MAINT-003 requires querying the full matching collection, not
                re-filtering already-truncated client data), and it must
                update the same surface rather than stack a second full list
                under the first. But RES-001 requires the original response
                to remain retained, not silently erased -- external review
                finding: dropping the whole superseded execution used to also
                delete its own question bubble, losing conversation history.
                Its response content is collapsed (no duplicate list); its
                question stays visible. */}
            <PinnedResultsStrip executions={executions.filter((execution) => conversationView.view.pinned.includes(execution.executionId))} onUnpin={conversationView.togglePin} />
            {executions.map((execution) => {
              const askReturnHref = buildAskWorkspaceHref({ propertyId: selectedPropertyId, sessionId: execution.sessionId, executionId: execution.executionId, backTo: safeBackTo });
              // Phase 5: raw strings render only for historical executions that predate the governed marker.
              const visibleSuggestions = execution.suggestedNextActionsGoverned === true
                ? []
                : execution.suggestions.filter((suggestion) => !askedQuestionKeys.has(askSuggestionKey(suggestion)));
              const isSuperseded = executions.some((other) => other.continuesExecutionId === execution.executionId || (other.viewState && execution.viewState && other.viewState.resultId === execution.viewState.resultId && other.viewState.revision > execution.viewState.revision));
              return <AskActionReturnContext.Provider key={execution.executionId} value={askReturnHref}>
                <ExecutionCard
                  execution={execution}
                  isSuperseded={isSuperseded}
                  justUpdatedExecutionId={justUpdatedExecutionId}
                  updateExecution={updateExecution}
                  loading={loading}
                  ask={ask}
                  retryExecution={retryExecution}
                  regenerateExecution={regenerateExecution}
                  selectedPropertyId={selectedPropertyId ?? ''}
                  setInput={setInput}
                  visibleSuggestions={visibleSuggestions}
                  activeSessionRef={activeSessionRef}
                  refreshIssue={deniedProperties.current.has(`${execution.sessionId}:${execution.property?.id}`) ? { accessLost: true, message: 'Access to this result is no longer available.' } : refreshIssues[execution.executionId] ?? null}
                  refreshResult={refreshResult}
                  refreshPending={Boolean(refreshRequests[resultRequestKey(execution)])}
                  onAccessLost={redactAccessLostResult}
                  contextOpen={contextExecutionId === execution.executionId}
                  onOpenContext={(trigger) => openResponseContext(execution, trigger)}
                  onOpenFileIntake={(sourceExecution, opener, intakeKind, labelPreset) => openFileIntake(opener, labelPreset ? null : sourceExecution, intakeKind, labelPreset ?? null)}
                  folded={conversationView.view.folded.includes(execution.executionId)}
                  pinned={conversationView.view.pinned.includes(execution.executionId)}
                  onToggleFold={() => conversationView.toggleFold(execution.executionId)}
                  onTogglePin={() => conversationView.togglePin(execution.executionId)}
                  onEditQuestion={editAndResend}
                />
              </AskActionReturnContext.Provider>;
            })}
            {pendingMessage ? <PendingTurn message={pendingMessage} /> : loading && <div className="flex items-center gap-3 rounded-2xl border border-teal-100 bg-white p-4 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin text-teal-700" />Checking your home record…</div>}
          </div>
        )}
        </div>
      </div>

      {showJumpToLatest && !continuityWorkflowActive && <button type="button" style={{ bottom: composerMeasure.height + 16 }} onClick={() => { const node = conversationScrollRef.current; node?.scrollTo({ top: node.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); setShowJumpToLatest(false); }} className="absolute right-5 z-20 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-lg hover:bg-slate-50"><ChevronDown className="h-4 w-4" aria-hidden="true" />Jump to latest</button>}

      {(executions.length > 0 || pendingMessage) && !askUnavailable && !continuityWorkflowActive && <footer ref={composerMeasure.ref} data-ask-composer-overlay="" className={cn('shrink-0 border-t border-slate-200 bg-white/95 p-3 backdrop-blur sm:p-4', calm && mode === 'page' && 'bg-[#faf9f6]/95', mode === 'panel' && 'pb-[calc(env(safe-area-inset-bottom)+0.75rem)]')}><FollowUpRow items={followUps} busy={loading} onPick={pickFollowUp} onDismiss={starterDismissal.dismiss} status={latestExecution?.suggestedNextActionsStatus} currentQuestion={latestExecution?.question} />{renderComposer('footer')}</footer>}
        </div>
        {wideContextPanel && contextExecution && contextContentAvailable && <aside className="hidden w-80 shrink-0 border-l border-slate-200 bg-slate-50/80 p-4 2xl:block" aria-label="Response context">
          <ResponseContextContent execution={contextExecution} headingRef={contextHeadingRef} onClose={closeResponseContext} propertyDisplayLabel={contextExecution.property?.id === selectedPropertyId ? propertyLabel : null} renderNavigation={(navigation) => navigation?.href ? <AskContextLink href={navigation.href} className="inline-flex min-h-10 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-teal-800 hover:border-teal-300 hover:bg-teal-50">{navigation.label}</AskContextLink> : null} />
        </aside>}
      </div>
    </div>
    </AskInlineContext.Provider>
  );
}
