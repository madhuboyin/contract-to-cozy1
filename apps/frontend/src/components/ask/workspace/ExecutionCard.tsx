'use client';

import { Fragment, MutableRefObject, ReactNode, useEffect, useRef, useState } from 'react';
import { Check, Copy, MoreHorizontal, Pin, PinOff, RefreshCw, Send, Sparkles, ThumbsDown, ThumbsUp, ChevronDown, ChevronUp } from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import type { AskAction, AskCapabilityPrompt, AskExecutionResponse, AskItemActionInteractionType } from '@/features/ask/types';
import { resolveItemActionDispatch } from '@/features/ask/interactionDispatch';
import { ResultRevalidationBoundary } from '../ResultRevalidationBoundary';
import { hasResponseContext, ResponseContextSummary } from '../EvidenceContextPanel';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { calmArtifactBlocks, isCalmAdopter, useCalmAnswers } from '@/features/ask/calmAnswers';
import { enforceAnswerAnatomy } from '@/features/ask/answerFamilyAnatomy';
import { AskBlockActionContext } from '../blocks/context';
import { CalmAnswerContext, CalmChromeContext, CalmReceiptContext, CalmSecondaryContext } from '../blocks/calmContext';
import { BlockSequence, BlockView } from '../blocks/registry';
import { ExportDownloadStrip } from '../ExportDownloadStrip';
import { MaterialExportDownloadStrip } from '../MaterialExportDownloadStrip';
import { PermitDisclosureDownloadStrip } from '../PermitDisclosureDownloadStrip';
import { ResultViewContext, useResultView } from '@/features/ask/useResultView';
import { canFoldResult, resultHeadline } from '@/features/ask/conversationView';
import { askAnswerWidth, askAnswerWidthClass } from '@/features/ask/answerLayout';
import { handoffLabel, handoffPrompt } from '@/features/ask/skillHandoff';
import { answerPlainText } from '@/features/ask/answerText';
import { AnswerModeBadge, CompositeFreshnessRange } from './AnswerModeBadge';
import { facetAsOfFor, facetBadgeFor, facetClauseFor } from '@/features/ask/answerModeLabel';
import { AskPromptAttribution, FOCUSABLE_SELECTOR, draftStorageKey } from './support';
import { ClarificationCard, ConfirmationCard, InlineCaptureCard, PendingOutcomeCard, PropertySelectionCard, type AskLabelScanPreset } from './CaptureCards';

// IW-CALM-002 (FRD v1.111): every domain list draws its own bordered frame; inside a calm answer the outer frame goes and the
// list's own section dividers stay, so no answer is a card holding cards.
const FRAMELESS_LISTS = '[&>section.overflow-hidden]:rounded-none [&>section.overflow-hidden]:border-0 [&>section.overflow-hidden]:bg-transparent [&>section.overflow-hidden>div]:px-0 [&>section.overflow-hidden>div:first-child>h3:first-child]:sr-only [&_section.overflow-hidden>div>h4]:text-xs [&_section.overflow-hidden>div>h4]:font-semibold [&_section.overflow-hidden>div>h4]:uppercase [&_section.overflow-hidden>div>h4]:tracking-wide [&_section.overflow-hidden>div>h4]:text-slate-500';
const COLLAPSIBLE_SECONDARY_BLOCK_IDS = new Set([
  'sell-hold-rent-drivers',
  'sell-hold-rent-assumptions',
  'recommendation-disclosure',
  'repair-replace-trace',
  'repair-replace-boundary',
  'ownership-cost-missing',
  'ownership-cost-expenses',
  'ownership-cost-refresh',
  'ownership-cost-views',
  'ownership-cost-lens-boundary',
]);

function collapsibleSecondarySummary(block: AskExecutionResponse['blocks'][number]): string | null {
  if (!COLLAPSIBLE_SECONDARY_BLOCK_IDS.has(block.id)) return null;
  if (block.type === 'GROUPED_LIST') {
    const count = block.sections.reduce((sum, section) => sum + section.items.length, 0);
    return `${block.title} (${count})`;
  }
  if (block.type === 'TABLE') return `${block.title} (${block.rows.length})`;
  if (block.type === 'LIMITATION' || block.type === 'BOUNDARY' || block.type === 'SUMMARY') return block.title;
  return null;
}

export function ExecutionFeedback({ executionId, propertyId, capabilities, calm = false, leading, onCorrectionExecution, copyText, savedFeedback, onRegenerate, regenerating = false }: {
  // BICC-CTX-006: asks the same question again as a new, linked attempt; offered only when the answer can be regenerated.
  onRegenerate?: () => void;
  regenerating?: boolean;
  // BICC-UX-003: the rating already saved for this attempt, hydrated from the execution so a reload shows it. It belongs to this execution id only.
  savedFeedback?: AskExecutionResponse['feedback'];
  // BICC-UX-003: the plain text of the completed answer; the Copy control is offered only when there is some.
  copyText?: string;
  // UX-05: same-session intent/entity corrections arrive as an execution and merge in place; without this (or without an execution in the reply) the fallback `href` navigates as before.
  onCorrectionExecution?: (execution: AskExecutionResponse) => void;
  executionId: string;
  propertyId?: string;
  // IW-CONV-009 (FRD v1.112): the sources chip sits in this row, with the ratings and the corrections menu, as one quiet meta line.
  leading?: ReactNode;
  // IW-CALM-003 (FRD v1.111): a calm answer shows only the two rating buttons until one is used; no divider or label.
  calm?: boolean;
  capabilities: AskExecutionResponse['correctionCapabilities'];
}) {
  const hydrated = savedFeedback && savedFeedback.attemptExecutionId === executionId ? savedFeedback : null;
  const [rating, setRating] = useState<'UP' | 'DOWN' | null>(hydrated?.rating ?? null);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(Boolean(hydrated));
  const [error, setError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');

  const copyAnswer = async () => {
    try {
      await navigator.clipboard.writeText(copyText ?? '');
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
    window.setTimeout(() => setCopied('idle'), 2500);
  };

  const submit = async (nextRating: 'UP' | 'DOWN', nextComment?: string) => {
    setSaving(true); setError(null);
    try {
      const response = await api.submitAskFeedback(executionId, { rating: nextRating, comment: nextComment?.trim() || undefined });
      if (!response.success) throw new Error(response.message || 'Could not save feedback.');
      setRating(nextRating); setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save feedback.');
    } finally { setSaving(false); }
  };
  const requestCorrection = async (kind: 'HOME_RECORD' | 'INTENT' | 'ENTITY') => {
    setCorrecting(true); setError(null);
    try {
      const response = await api.requestAskCorrection(executionId, kind);
      if (!response.success || !response.data) throw new Error(response.message || 'Could not open the correction workflow.');
      if (kind !== 'HOME_RECORD' && response.data.execution && onCorrectionExecution) {
        onCorrectionExecution(response.data.execution);
        setCorrecting(false);
        return;
      }
      window.location.assign(response.data.href);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not open the correction workflow.');
      setCorrecting(false);
    }
  };

  return (
    <div className={cn('text-xs text-slate-500', !calm && 'border-t border-slate-100 pt-3')}>
      <div className="flex flex-wrap items-center gap-2">
        {leading}
        <span className={cn(calm && !saved && 'sr-only')}>{saved ? 'Thanks—your feedback was saved.' : 'Was this helpful?'}</span>
        <button type="button" disabled={saving} aria-label="Helpful response" aria-pressed={rating === 'UP'} onClick={() => void submit('UP')} className={cn('rounded-lg p-2 hover:bg-slate-100', rating === 'UP' && 'bg-teal-50 text-teal-700')}><ThumbsUp className="h-4 w-4" /></button>
        {/* Persists a bare "not helpful" vote immediately, the same as the
            thumbs-up button, instead of only marking the button visually
            pressed and waiting for a separate "Send feedback" click on the
            comment box below -- previously the vote looked saved (aria-
            pressed, highlighted) but was silently lost if the user
            navigated away before sending a comment. */}
        <button type="button" disabled={saving} aria-label="Not helpful response" aria-pressed={rating === 'DOWN'} onClick={() => void submit('DOWN')} className={cn('rounded-lg p-2 hover:bg-slate-100', rating === 'DOWN' && 'bg-amber-50 text-amber-700')}><ThumbsDown className="h-4 w-4" /></button>
        {capabilities.regenerate && onRegenerate && <button type="button" aria-label="Regenerate answer" disabled={regenerating} onClick={onRegenerate} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"><RefreshCw className="h-4 w-4" aria-hidden="true" /></button>}
        {copyText && <button type="button" aria-label="Copy answer" title={copied === 'copied' ? 'Copied' : copied === 'failed' ? 'Could not copy' : 'Copy answer'} onClick={() => void copyAnswer()} className="inline-flex items-center gap-1 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800">{copied === 'copied' ? <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied === 'copied' && <span aria-hidden="true" className="text-[11px] font-medium text-emerald-700">Copied</span>}{copied === 'failed' && <span aria-hidden="true" className="text-[11px] font-medium text-red-700">Copy failed</span>}</button>}
        <span className="sr-only" role="status" aria-live="polite">{copied === 'copied' ? 'Answer copied.' : copied === 'failed' ? 'Could not copy the answer.' : ''}</span>
        {calm && (capabilities.intent || capabilities.entity || (capabilities.homeRecord && propertyId)) ? (
          // IW-CALM-003 (FRD v1.111): the three correction links are one menu next to the ratings, not a row of text links.
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" aria-label="Something wrong with this answer?" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-[13rem]">
              {capabilities.intent && <DropdownMenuItem disabled={correcting} onSelect={() => void requestCorrection('INTENT')}>That’s not what I meant</DropdownMenuItem>}
              {capabilities.entity && <DropdownMenuItem disabled={correcting} onSelect={() => void requestCorrection('ENTITY')}>Wrong item</DropdownMenuItem>}
              {capabilities.homeRecord && propertyId && <DropdownMenuItem disabled={correcting} onSelect={() => void requestCorrection('HOME_RECORD')}>Correct home information</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : <>
        {capabilities.intent && <button type="button" disabled={correcting} onClick={() => void requestCorrection('INTENT')} className="font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-50">{correcting ? 'Opening…' : 'That’s not what I meant'}</button>}
        {capabilities.entity && <button type="button" disabled={correcting} onClick={() => void requestCorrection('ENTITY')} className="font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-50">Wrong item</button>}
        {capabilities.homeRecord && propertyId && <button type="button" disabled={correcting} onClick={() => void requestCorrection('HOME_RECORD')} className="ml-auto font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-50">{correcting ? 'Opening…' : 'Correct home information'}</button>}
        </>}
      </div>
      {rating === 'DOWN' && (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input value={comment} onChange={(event) => setComment(event.target.value)} maxLength={1000} placeholder="What should be improved? (optional)" aria-label="Ask feedback details" className="min-h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800" />
          <button type="button" disabled={saving || !comment.trim()} onClick={() => void submit('DOWN', comment)} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 font-semibold text-slate-700 disabled:opacity-50">Add detail</button>
        </div>
      )}
      {error && <p className="mt-2 text-red-700" role="alert">{error}</p>}
    </div>
  );
}

export function ExecutionCard({
  execution, isSuperseded, justUpdatedExecutionId, updateExecution, loading, ask, retryExecution, regenerateExecution, selectedPropertyId, setInput, visibleSuggestions, activeSessionRef, refreshIssue, refreshResult, refreshPending, onAccessLost, contextOpen, onOpenContext, onOpenFileIntake, folded = false, pinned = false, onToggleFold, onTogglePin, onEditQuestion,
}: {
  execution: AskExecutionResponse;
  isSuperseded: boolean;
  justUpdatedExecutionId: string | null;
  updateExecution: (updated: AskExecutionResponse) => void;
  loading: boolean;
  ask: (question: string, attribution?: AskPromptAttribution, promptContext?: AskCapabilityPrompt['context'], options?: { presentInConversation?: boolean }) => Promise<AskExecutionResponse | void>;
  retryExecution?: (execution: AskExecutionResponse) => Promise<void>;
  regenerateExecution?: (execution: AskExecutionResponse) => Promise<void>;
  selectedPropertyId: string;
  setInput: (value: string) => void;
  visibleSuggestions: string[];
  // ASK_COZY_INTERACTION_MODEL_UI_FRD FRESH-003/CTX-002: the same ref ask()
  // already compares against to discard a response that outlived a
  // property/session switch. The explicit Refresh button needs the
  // identical guard -- it was calling updateExecution unconditionally.
  activeSessionRef: MutableRefObject<string>;
  // ASK_COZY_INTERACTION_MODEL_UI_FRD FRESH-001/HAND-003: seeds this card's
  // refresh-error state when the parent's own return-trip revalidation
  // (on landing back from Maintenance) already failed before this card
  // ever mounted, so that failure isn't silently invisible.
  refreshIssue?: { message: string; accessLost: boolean } | null;
  refreshResult: (execution: AskExecutionResponse) => Promise<void>;
  refreshPending: boolean;
  // External review [P1]: lets a child card (ConfirmationCard) trigger the
  // same access-lost redaction refreshResult's own catch already performs,
  // for its OWN failed request -- not only a refresh round trip.
  onAccessLost: (execution: Pick<AskExecutionResponse, 'sessionId' | 'property' | 'executionId'>) => void;
  contextOpen: boolean;
  onOpenContext: (trigger: HTMLButtonElement) => void;
  onOpenFileIntake?: (execution: AskExecutionResponse, opener: HTMLButtonElement, intakeKind?: AskAction['intakeKind'], labelPreset?: AskLabelScanPreset) => void;
  // IW-PRES-021 (FRD v1.95): folding and pinning only change what is shown; they never re-run the request.
  folded?: boolean;
  pinned?: boolean;
  onToggleFold?: () => void;
  onTogglePin?: () => void;
  // FRD v1.96: puts this result's question back in the composer to change and send again.
  onEditQuestion?: (execution: AskExecutionResponse) => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const isJustUpdated = execution.executionId === justUpdatedExecutionId;
  // ASK_COZY_INTERACTION_MODEL_UI_FRD FRESH-001/RES-004 (ACT-001 REFRESH):
  // an explicit, homeowner-initiated revalidation, distinct from the
  // implicit refresh MAINT-005 triggers automatically after a mutation.
  const [refreshing, setRefreshing] = useState(false);
  // Controlled error state: return revalidation normally finishes AFTER this card mounts.
  const refreshError = refreshIssue?.message ?? null;
  const refreshAccessLost = Boolean(refreshIssue?.accessLost);
  const controls = useResultView(execution, !isSuperseded && !refreshAccessLost);
  // FRD v1.111 §11.11: the calm anatomy applies only to a domain that has adopted it, and only when the setting is on.
  const calmChrome = useCalmAnswers();
  const calm = calmChrome && isCalmAdopter(execution);
  const [showOriginal, setShowOriginal] = useState(false);
  // IW-CALM-006 (FRD v1.111): in the calm shell follow-up chips dock above the composer (FollowUpRow), not under each answer.
  const shownSuggestions = calmChrome ? [] : visibleSuggestions;
  // IW-CONV-001 (FRD v1.112): while Cozy is asking a question or asking for confirmation, that question is the message; a plain lead-in
  // summary (default tone, no chips) that says the same thing in other words is not drawn above it.
  // An answer (ANSWERED / READY_WITH_LIMITATIONS) that also offers an optional capture keeps its summary: that summary is the verdict, not a
  // lead-in (browser run 2026-12-13: the water-heater repair-or-replace answer lost its "Water Heater — Repair" headline).
  const answeredWithOptionalCapture = execution.status === 'ANSWERED' || execution.status === 'READY_WITH_LIMITATIONS';
  const cardIsTheMessage = calmChrome && ((execution.captureRequests.length > 0 && !answeredWithOptionalCapture) || (execution.status === 'NEEDS_CONFIRMATION' && Boolean(execution.confirmation)));
  const messageBlocks = cardIsTheMessage ? execution.blocks.filter((block) => !(block.type === 'SUMMARY' && block.tone === 'DEFAULT' && !block.chips?.length)) : execution.blocks;
  // IW-CONV-047: HOME_ACTIONS previously drew both its ranked PRIORITY_LIST and the same records again as shelves.
  // In the adopted calm anatomy the ranked list is the one primary artifact; the classic view keeps both for compatibility.
  // The declared presentation family decides which blocks may be shown: a producer that declares ANALYSIS cannot put a collection on screen (answerFamilyAnatomy.ts).
  const familyBlocks = enforceAnswerAnatomy(execution.presentationFamily, messageBlocks, (issues) => {
    if (process.env.NODE_ENV !== 'production') console.warn(`Ask answer ${execution.executionId} breaks its ${execution.presentationFamily} anatomy: ${issues.join('; ')}`);
  });
  const shownBlocks = calm ? calmArtifactBlocks(familyBlocks) : familyBlocks;
  const answerWidth = askAnswerWidth(shownBlocks);
  // ACUI-005: the created record's link, for a calm receipt that has no action of its own.
  const receiptContinuation = calmChrome ? execution.blocks.flatMap((block) => block.type === 'OUTPUT_ARTIFACTS' ? block.items : []).find((item) => item.navigation)?.navigation ?? null : null;
  const refresh = async () => {
    if (refreshing || refreshAccessLost) return;
    setRefreshing(true);
    try { await refreshResult(execution); } finally { setRefreshing(false); }
  };
  // ACT-003: "Unsupported actions fail visibly and safely." No item action
  // declares an UNSUPPORTED interactionType today (see
  // interactionDispatch.ts) -- this exists so the day one does (DISMISS/
  // REMIND_LATER once their domain policy lands; NAVIGATE once item
  // actions carry an href), it surfaces here instead of silently no-oping.
  const [itemActionIssue, setItemActionIssue] = useState<string | null>(null);
  const dispatchItemAction = (entityType: string | null | undefined, entityId: string, message: string, operationId: string, interactionType: AskItemActionInteractionType, documentId?: string, actionId?: string, presentation?: 'CONVERSATION' | 'WORKSPACE') => {
    setItemActionIssue(null);
    const dispatch = resolveItemActionDispatch(interactionType);
    if (dispatch.kind === 'ASK_WITH_ENTITY_CONTEXT') {
      return ask(message, undefined, {
        entityType: entityType ?? undefined, entityId, sourceExecutionId: execution.executionId,
        // ACT-001/ACT-003: every declared item action forces its own
        // operationId, regardless of interactionType. The declaring
        // server code already knows exactly which operation applies --
        // forcing it doesn't skip reasoning for a CONVERSATION_CONTINUE
        // explanation (GROUNDED_GUIDANCE still generates a real answer),
        // it only skips the operation-*selection* step, which free-text
        // pattern matching could otherwise get wrong (e.g. a task titled
        // "Annual maintenance inspection" would make "Why is ... this
        // important?" accidentally match the generic maintenance
        // pattern and misroute away from grounded guidance).
        operationId,
        // Evidence upload design (approved 2026-09-22): undefined for every action except HomeEventResultList's
        // "Attach evidence" control, which already uploaded the file and resolved this id before calling here.
        documentId,
        // FRD v1.41: undefined except for RadarEventDetail's "Plan this action" (the recommended action's code).
        actionId,
      }, { presentInConversation: presentation !== 'WORKSPACE' });
    } else if (dispatch.kind === 'ASK_FILTER_ONLY') {
      return ask(message, undefined, { sourceExecutionId: execution.executionId });
    } else if (dispatch.kind === 'REFRESH') {
      void refresh();
    } else {
      setItemActionIssue(dispatch.reason);
    }
  };
  const dispatchBlockAction = (action: AskAction) => {
    setItemActionIssue(null);
    if (action.interactionType === 'OPEN_FILE_INTAKE') {
      const opener = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
      if (opener && onOpenFileIntake) onOpenFileIntake(execution, opener, action.intakeKind);
      else setItemActionIssue('Adding a file is not available here right now.');
      return;
    }
    if (action.interactionType !== 'START_WORKFLOW' || !action.message || !action.operationId) {
      setItemActionIssue('This action is not available inline yet. Use the traditional navigation option instead.');
      return;
    }
    void ask(action.message, undefined, {
      sourceExecutionId: execution.executionId,
      operationId: action.operationId,
      capabilityId: action.capabilityId,
      entityType: action.entityType,
      entityId: action.entityId,
      actionId: action.actionId,
      guidanceStepId: action.guidanceStepId,
    });
  };
  // ASK_COZY_INTERACTION_MODEL_UI_FRD ACCESS-003: once nothing else is
  // claiming focus for this turn (no pending property selection, capture,
  // clarification or confirmation), the result just settled. Without this,
  // a completed ConfirmationCard unmounts (its Confirm button removed from
  // the DOM) and focus silently reverts to <body> -- a keyboard/screen-
  // reader user loses their place entirely after completing a row action.
  const resultSettled = execution.status !== 'NEEDS_PROPERTY'
    && !execution.confirmation && !execution.clarification && execution.captureRequests.length === 0;
  useEffect(() => {
    if (!isJustUpdated || !resultSettled) return;
    // The calm shell moves focus to the answer's own heading, not to its first button, so no control shows a focus ring on arrival.
    // A stepped guide that just refreshed (or opened) puts focus on the guide's own heading, so the new step is read before its buttons; every other answer is unchanged.
    const guideHeading = bodyRef.current?.querySelector<HTMLElement>('[data-task-guide-heading]');
    const target = guideHeading ?? (calmChrome ? headingRef.current : bodyRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? headingRef.current);
    target?.focus({ preventScroll: true });
    // Re-runs only when this execution's own settled content actually
    // changes (a real status/result transition), not on every unrelated
    // re-render -- isJustUpdated/resultSettled are read fresh from the
    // enclosing closure each time this fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [execution.status, execution.updatedAt]);

  // ASK_COZY_INTERACTION_MODEL_UI_FRD RES-001/RES-003/RES-004: a superseded
  // filter-refinement result must not disappear (RES-001: "refresh must not
  // silently overwrite its meaning") but must not duplicate a full list
  // either (MAINT-003). The question stays visible as ordinary conversation
  // history; the response collapses behind a disclosure instead of
  // rendering live, actionable content for data that is no longer current.
  if (refreshAccessLost) return <ResultRevalidationBoundary executionId={execution.executionId} issue={refreshIssue}>{null}</ResultRevalidationBoundary>;

  if (isSuperseded) {
    // UX-12: an older page/filter state of a result is not a conversation turn of its own; only the first answer keeps its earlier-version stub.
    if (execution.viewContinuation) return null;
    // IW-CONV-003/008 (FRD v1.112): in the calm shell an older version is a one-line stub that opens the same calm presentation,
    // in reduced emphasis and without a frame; it is never a second full copy of the previous look.
    return (
      <CalmChromeContext.Provider value={calmChrome}><CalmAnswerContext.Provider value={calm}>
        <article id={`ask-execution-${execution.executionId}`} data-answer-width={answerWidth.toLowerCase()} className="group mx-auto w-full max-w-[1140px] scroll-mt-28 space-y-3 lg:scroll-mt-32">
          {!execution.viewContinuation && <div className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-[#1E3A2F] px-4 py-2.5 text-sm leading-6 text-white shadow-[0_1px_2px_rgba(28,25,23,0.08)]">{execution.question}</div>}
          <details className={calmChrome ? undefined : 'rounded-2xl border border-slate-200 bg-slate-50/70 p-3'}>
            <summary className={calmChrome ? 'w-fit cursor-pointer list-none rounded-md px-1 text-xs text-slate-500 hover:text-slate-800 [&::-webkit-details-marker]:hidden' : 'cursor-pointer text-xs font-semibold text-slate-500'}>{calmChrome ? 'Earlier version of this answer · show' : 'Superseded by a refinement below · view original response'}</summary>
            <div className={cn('mr-auto mt-3 w-full space-y-3 opacity-75', askAnswerWidthClass(answerWidth), calmChrome && FRAMELESS_LISTS)}>
              <BlockSequence blocks={execution.blocks} renderBlock={(block) => <BlockView key={block.id} block={block} executionId={execution.executionId} propertyId={execution.property?.id} itemActionsDisabled onItemAction={() => undefined} onFilterClick={() => undefined} onCollectionPage={() => undefined} onAccessLost={() => undefined} />} />
            </div>
          </details>
        </article>
      </CalmAnswerContext.Provider></CalmChromeContext.Provider>
    );
  }

  return (
    <ResultRevalidationBoundary executionId={execution.executionId} issue={refreshIssue} stale={execution.staleSince ? { since: execution.staleSince } : null} onRefresh={() => void refresh()} refreshing={refreshing || refreshPending}><ResultViewContext.Provider value={controls}><CalmChromeContext.Provider value={calmChrome}><CalmAnswerContext.Provider value={calm}><article id={`ask-execution-${execution.executionId}`} data-answer-width={answerWidth.toLowerCase()} className="group mx-auto w-full max-w-[1140px] scroll-mt-28 space-y-3 lg:scroll-mt-32" onFocusCapture={() => { window.sessionStorage.setItem(`ctc:ask-return-execution:${execution.sessionId}`, execution.executionId); }} onClickCapture={(event) => {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
      if (!link) return;
      const url = new URL(link.href, window.location.origin);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/dashboard/')) return;
      const scrollOffset = event.currentTarget.getBoundingClientRect().top;
      controls.change((view) => ({ ...view, scrollOffset, selectedTaskId: url.searchParams.get('taskId') ?? view.selectedTaskId }));
    }}>
      {!execution.viewContinuation && <div className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-[#1E3A2F] px-4 py-2.5 text-sm leading-6 text-white shadow-[0_1px_2px_rgba(28,25,23,0.08)]">{execution.question}</div>}
      {onEditQuestion && !execution.viewContinuation && <div className="-mt-2 flex justify-end"><button type="button" disabled={loading} onClick={() => onEditQuestion(execution)} aria-label="Change and resend this question" className="rounded-lg px-2 py-0.5 text-[11px] font-medium text-stone-400 opacity-0 transition hover:bg-stone-100 hover:text-stone-700 hover:opacity-100 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100">Edit</button></div>}
      <div className={cn('mr-auto w-full', askAnswerWidthClass(answerWidth), calmChrome ? 'space-y-3' : 'space-y-3 rounded-3xl border border-slate-200 bg-white/60 p-3 shadow-sm sm:p-4')}>
        {calmChrome ? <div className="flex items-center justify-between gap-2">
          <h2 ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-xs font-semibold text-teal-800 focus:outline-none"><span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-full bg-teal-700 text-[11px] font-bold text-white">C</span><span>Cozy<span className="sr-only"> response</span></span></h2>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" aria-label="Response options" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[13rem]">
              <DropdownMenuLabel className="text-xs font-normal text-slate-500">Updated {new Date(execution.updatedAt).toLocaleString()}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={refreshing || refreshPending || loading || refreshAccessLost} onSelect={() => void refresh()}><RefreshCw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />{refreshing || refreshPending ? 'Refreshing…' : 'Refresh'}</DropdownMenuItem>
              {onTogglePin && <DropdownMenuItem onSelect={onTogglePin}>{pinned ? <PinOff className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> : <Pin className="mr-2 h-3.5 w-3.5" aria-hidden="true" />}{pinned ? 'Unpin' : 'Pin'}</DropdownMenuItem>}
              {onToggleFold && canFoldResult(execution) && <DropdownMenuItem onSelect={onToggleFold}>{folded ? <ChevronDown className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> : <ChevronUp className="mr-2 h-3.5 w-3.5" aria-hidden="true" />}{folded ? 'Show' : 'Collapse'}</DropdownMenuItem>}
              {execution.originalResponse && execution.updatedAt !== execution.createdAt && <DropdownMenuItem onSelect={() => setShowOriginal((current) => !current)}>{showOriginal ? 'Hide original response' : 'View original response'}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div> : <div className="flex items-center justify-between gap-2">
          <h2 ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-xs font-semibold text-teal-800 focus:outline-none"><Sparkles className="h-3.5 w-3.5" />{execution.continuesExecutionId ? 'Updated view' : 'Cozy response'}{execution.property ? ` · ${execution.property.label}` : ''}</h2>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" disabled={refreshing || refreshPending || loading || refreshAccessLost} onClick={() => void refresh()} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50" aria-label="Refresh this result">
            <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />{refreshing || refreshPending ? 'Refreshing…' : 'Refresh'}
          </button>
            {onTogglePin && <button type="button" aria-pressed={pinned} onClick={onTogglePin} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100">
              {pinned ? <PinOff className="h-3 w-3" aria-hidden="true" /> : <Pin className="h-3 w-3" aria-hidden="true" />}{pinned ? 'Unpin' : 'Pin'}<span className="sr-only"> this result</span>
            </button>}
            {onToggleFold && canFoldResult(execution) && <button type="button" aria-expanded={!folded} onClick={onToggleFold} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100">
              {folded ? <ChevronDown className="h-3 w-3" aria-hidden="true" /> : <ChevronUp className="h-3 w-3" aria-hidden="true" />}{folded ? 'Show' : 'Fold'}<span className="sr-only"> this result</span>
            </button>}
          </div>
        </div>}

        {folded && canFoldResult(execution) && <p data-ask-folded-headline="" className="text-sm font-semibold text-slate-900">{resultHeadline(execution)}<span className="ml-2 text-xs font-normal text-slate-500">Updated {new Date(execution.updatedAt).toLocaleString()}</span></p>}
        <div hidden={folded && canFoldResult(execution)} className="space-y-3">
        {!calmChrome && <AnswerModeBadge mode={execution.answerMode} asOf={execution.answerAsOf} />}
        {execution.regeneratedFromExecutionId && (
          <p data-ask-regeneration-lineage={execution.regeneratedFromExecutionId} className="text-xs font-medium text-teal-800">
            Regenerated attempt · original answer preserved in this conversation
          </p>
        )}
        <CompositeFreshnessRange freshness={execution.compositeFreshness} />
        {!calmChrome && <p className="text-xs text-slate-500" role="status" aria-live="polite">
          {'Updated'} {new Date(execution.updatedAt).toLocaleString()}
          {!calmChrome && execution.viewState && ` · ${execution.blocks.flatMap((block) => block.type === 'GROUPED_LIST' && block.id === 'maintenance-groups' ? block.sections : []).reduce((count, section) => count + section.count, 0)} matching tasks`}
        </p>}
        {/* ASK_COZY_INTERACTION_MODEL_UI_FRD RES-001: `execution.blocks` is
            always current data; this discloses what Cozy originally
            answered whenever the two have actually diverged (this result
            was refreshed, completed, or edited at least once since it was
            first created), without cluttering the common one-shot case. */}
        {execution.originalResponse && execution.updatedAt !== execution.createdAt && (calmChrome ? showOriginal : true) && (
          <details open={calmChrome || undefined} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <summary className="cursor-pointer text-[11px] font-semibold text-slate-500">Originally answered {new Date(execution.originalResponse.observedAt).toLocaleString()} · view original response</summary>
            <div className="mt-3 space-y-3 opacity-75">
              <ResultViewContext.Provider value={null}><BlockSequence blocks={execution.originalResponse.blocks} renderBlock={(block) => <BlockView key={block.id} block={block} executionId={execution.executionId} propertyId={execution.property?.id} itemActionsDisabled onItemAction={() => undefined} onFilterClick={() => undefined} onCollectionPage={() => undefined} onAccessLost={() => undefined} />} /></ResultViewContext.Provider>
            </div>
          </details>
        )}
        <div ref={bodyRef} className={cn('space-y-3', calmChrome && FRAMELESS_LISTS)}>
          <CalmReceiptContext.Provider value={receiptContinuation}><AskBlockActionContext.Provider value={{ disabled: loading || refreshing || refreshPending || Boolean(refreshError), invoke: dispatchBlockAction }}>
            <BlockSequence blocks={shownBlocks} renderBlock={(block, index) => {
              const rendered = <CalmSecondaryContext.Provider value={calmChrome && block.type === 'CAPABILITY_LIST' && index > 0}><BlockView block={block} executionId={execution.executionId} propertyId={execution.property?.id} itemActionsDisabled={loading || refreshing || refreshPending || Boolean(refreshError)} onItemAction={dispatchItemAction} onWorkspaceExecutionComplete={updateExecution} onBatchItemAction={(batch) => void ask(batch.message, undefined, { sourceExecutionId: execution.executionId, operationId: batch.operationId, entityType: batch.entityType, batchDecisions: batch.decisions })} onFilterClick={(message) => void ask(message, undefined, { sourceExecutionId: execution.executionId, operationId: execution.operation?.id })} onCollectionPage={(sectionId, direction) => void ask(`${direction === 'NEXT' ? 'Show next' : 'Show previous'} results`, undefined, { sourceExecutionId: execution.executionId, operationId: execution.operation?.id, entityType: 'ASK_COLLECTION_SECTION', entityId: sectionId, actionId: `${direction}_PAGE` })} onAccessLost={() => onAccessLost(execution)} onOpenContext={onOpenContext} /></CalmSecondaryContext.Provider>;
              const disclosureLabel = calmChrome ? collapsibleSecondarySummary(block) : null;
              return <Fragment key={block.id}>
                {facetBadgeFor(execution.facetModes, shownBlocks, block) && <AnswerModeBadge mode={facetBadgeFor(execution.facetModes, shownBlocks, block)} facetLabel={facetClauseFor(execution.facetModes, block)} asOf={facetAsOfFor(execution.facetModes, block)} />}
                {disclosureLabel ? (
                  <details className="rounded-2xl border border-slate-200/80 bg-white/80 px-4 py-2.5" data-ask-collapsible-block={block.id}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-slate-700 hover:text-slate-950 [&::-webkit-details-marker]:hidden">
                      <span>{disclosureLabel}</span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    </summary>
                    <div className="mt-3">{rendered}</div>
                  </details>
                ) : rendered}
              </Fragment>;
            }} />
            {hasResponseContext(execution) && !calmChrome && <ResponseContextSummary execution={execution} open={contextOpen} onOpen={onOpenContext} />}
          </AskBlockActionContext.Provider></CalmReceiptContext.Provider>
          {/* ACUI-003: the trust line sits directly under the core answer, before any capture, review or handoff card. */}
          {calmChrome && hasResponseContext(execution) && <div data-calm-trust-line=""><ResponseContextSummary execution={execution} open={contextOpen} onOpen={onOpenContext} /></div>}
          {itemActionIssue && <p role="alert" className="text-xs font-semibold text-red-700">{itemActionIssue}</p>}
          <ExportDownloadStrip execution={execution} />
          <MaterialExportDownloadStrip execution={execution} />
          <PermitDisclosureDownloadStrip execution={execution} />
        </div>
        {execution.status === 'NEEDS_PROPERTY' && <PropertySelectionCard executionId={execution.executionId} onCompleted={updateExecution} autoFocus={isJustUpdated} />}
        {execution.correctionCapabilities.retryResponse && <div><button type="button" disabled={loading} onClick={() => void (retryExecution ? retryExecution(execution) : ask(execution.question))} className="min-h-11 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Try again with current records</button></div>}
        {!(execution.status === 'NEEDS_CONFIRMATION' && execution.confirmation) && execution.captureRequests.map((request, index) => <InlineCaptureCard key={request.requirementId} executionId={execution.executionId} request={request} propertyId={execution.property?.id} onCompleted={updateExecution} onScanLabel={onOpenFileIntake && execution.property?.id ? (opener, preset) => onOpenFileIntake(execution, opener, 'APPLIANCE_LABEL', preset) : undefined} autoFocus={index === 0 && isJustUpdated} />)}
        {execution.clarification && !(execution.status === 'NEEDS_ENTITY' && execution.blocks.some((b) => b.type === 'GROUPED_LIST' && (b.id === 'inventory-entity-selection' || b.id === 'warranty-selection' || b.id === 'room-selection') && b.sections.some((s) => s.items.some((item) => (item.actions?.length ?? 0) > 0)))) && <ClarificationCard executionId={execution.executionId} clarification={execution.clarification} onCompleted={updateExecution} autoFocus={isJustUpdated} />}
        {execution.confirmation && execution.status === 'NEEDS_CONFIRMATION' && <ConfirmationCard executionId={execution.executionId} confirmation={execution.confirmation} onCompleted={updateExecution} autoFocus={isJustUpdated} onAccessLost={() => onAccessLost(execution)} />}
        {/* External review [P2]: status RUNNING with confirmation still
            populated means a claim was made but the domain write's outcome
            isn't known yet -- render the outcome-unknown state instead of
            ConfirmationCard's "Confirmation required," which would invite
            a resubmit of something that may already be running or done. */}
        {execution.confirmation && (execution.status === 'RUNNING' || execution.status === 'OUTCOME_UNKNOWN') && <PendingOutcomeCard executionId={execution.executionId} confirmationVersion={execution.confirmation.version} onCompleted={updateExecution} onAccessLost={() => onAccessLost(execution)} />}
        {execution.skillHandoff && (() => {
          const prompt = handoffPrompt(execution.skillHandoff);
          const label = handoffLabel(execution.skillHandoff);
          const continuity = execution.skillHandoff.continuity;
          return <p className="w-full max-w-[960px] text-sm" data-skill-handoff="" aria-describedby={`handoff-note-${execution.executionId}`}><span className="text-slate-500">Next: </span><button type="button" disabled={loading} onClick={() => void ask(prompt, undefined, { handoffFromExecutionId: execution.executionId, propertyId: continuity.propertyId ?? undefined, entityType: continuity.sourceEntityType ?? undefined, entityId: continuity.sourceEntityId ?? undefined, actionId: continuity.sourceHomeActionId ?? undefined, decisionThreadId: continuity.decisionThreadId ?? undefined, workItemId: continuity.workItemId ?? undefined, journeyId: continuity.journeyId ?? undefined, contextVersion: continuity.contextVersion ?? undefined, returnTo: continuity.returnDestination ?? undefined })} className="min-h-8 rounded-md px-1 text-left font-semibold text-teal-800 underline-offset-2 hover:underline disabled:opacity-50">{label} →</button><span id={`handoff-note-${execution.executionId}`} className="sr-only">Ask will check access, availability, and current home context again before continuing.</span></p>;
        })()}
        {shownSuggestions.length > 0 && <div className="flex flex-wrap gap-2 pt-1">{shownSuggestions.map((suggestion) => <button key={suggestion} onClick={() => { setInput(suggestion); window.localStorage.setItem(draftStorageKey(selectedPropertyId, execution.sessionId), suggestion); }} className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-teal-300 hover:text-teal-800">{suggestion}</button>)}</div>}
        {execution.status !== 'FAILED_RETRYABLE' && execution.status !== 'FAILED_TERMINAL' && <ExecutionFeedback executionId={execution.executionId} propertyId={execution.property?.id} capabilities={execution.correctionCapabilities} calm={calmChrome} onCorrectionExecution={updateExecution} savedFeedback={execution.feedback} onRegenerate={regenerateExecution ? () => void regenerateExecution(execution) : undefined} regenerating={loading} copyText={execution.status === 'ANSWERED' || execution.status === 'READY_WITH_LIMITATIONS' ? answerPlainText(execution.blocks) : undefined} />}
        </div>
      </div>
    </article></CalmAnswerContext.Provider></CalmChromeContext.Provider></ResultViewContext.Provider></ResultRevalidationBoundary>
  );
}
