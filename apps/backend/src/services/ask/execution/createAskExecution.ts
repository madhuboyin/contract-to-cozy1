// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { decideClarificationLoop } from '../support/clarificationLoop';
import { socialTurnResult } from '../support/socialTurn';
import { fairHousingResult } from '../support/fairHousing';
import { loadFairHousingHistory } from '../support/fairHousingHistory';
import { buyerGuidanceResult } from '../support/buyerGuidance';
import { underContractOperation } from '../support/underContractQuestion';
import { attachedDocumentResult } from '../attachments/attachedDocument';
import { MIN_DOCUMENT_PREFILTER, classifyAttachedDocumentRequest } from '../support/attachedDocumentRequest';
import { classifyLatency } from '../support/latencyClass';
import { carriedSlotsFromSummary, loadConversationSummary } from '../conversationSummary';
import type { Slots } from '../composition/slots';
import { isWriteCapableOperation } from '../support/writeCapability';
import { enforceClarificationContract } from '../support/clarificationContract';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { logger } from '../../../lib/logger';
import { recordAskCapabilityLifecycle } from '../askCapabilityLifecycle';
import { ASK_RESPONSE_SCHEMA_VERSION, type AskExecutionResponse, type AskPresentationBlock, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { readAskOperationalControls } from '../../../config/askOperationalControls';
import { askCompositionTotal, askOperationalOutcomesTotal, askRecoveryOutcomeTotal, askTurnLatencyByClassSeconds, askTurnStageDurationSeconds, askTurnFailuresTotal, type AskTurnStage, askExecutionDurationSeconds, askExecutionsTotal, askInlineCapturesTotal, askRoutingDecisionsTotal, askUnansweredRecoveryTotal, askSkillRoutingDecisionsTotal, askSkillRoutingDurationSeconds } from '../../../lib/metrics';
import { type AskAccountRole } from '../askAccountEligibility';
import { ASK_OPERATION_DEFINITIONS, getAskOperationDefinition, hasCoverageComparisonWording, isReadOnlyOperation, type AskOperationId, type AskOperationResult } from '../askOperationRegistry';
import { runConversationalCaptureForTurn } from '../conversationalUnderstanding/conversationalCapture';
import { evaluateAskOperationAvailability } from '../support/answerGuards';
import { asInputJson, askFailureBlocks, askFailureStatus, assertSkillResultBlocksAllowed, audienceTelemetryFor, ensureAskServiceAccountEligibility, ensurePropertyAccess, enterAskPropertyTimezoneContext, mapPersistedExecution, preservedExecutionHistory, propertySummary, recordAskAnswerTrustMetrics, terminalStatus, withAskTimeout } from '../askHandlerSupport';
import { executeOperation } from '../execution/executeOperation';
import { classifyLaunchedOutcome, recordHandoffOutcome, resolveHandoffAttribution, type AskHandoffAttribution } from './askHandoffTelemetry';
import { propertyScopeForAskRouting, resolveAskRoutingCascade, type AskRoutingDecision } from '../askRoutingCascade';
import { offerDidYouMean, isAskUnansweredFallbackResult } from '../support/didYouMean';
import { withGeneralGuidanceCard } from '../support/generalGuidanceCard';
import { findApprovedGeneralGuidanceText } from '../../groundedAsk.service';
import { clarificationLabelFor, UPGRADE_OBJECTIVE_REASON, upgradeObjectiveLabelFor } from '../support/clarificationLabels';
import { resolveAskFollowUpMessage, shouldForceAskOperation, withFollowUpEntity } from '../askFollowUpContext';
import { getSkillDefinition, getSkillForOperation, resolveEffectiveSkillOperationPolicy } from '../../skills/skillRegistry';
import { ASK_CAPABILITY_UNIQUE_OPERATION } from '../../intelligence/capabilitySkillGuidanceBridge.registry';
import { resolveHierarchicalSkillRouting, type SkillRoutingOutcome } from '../../skills/skillRouter';
import { buildSkillExecutionBinding } from '../../skills/skillExecutionBinding';
import { buildSkillExecutionTelemetry, createSkillExecutionTimingTrace } from '../../skills/skillExecutionTelemetry';
import { focusedOperationForLaunchContext } from '../askFocusedGuidance';
import { validateAskAnswerTrustPipeline } from '../askAnswerTrustValidator';
import { resolveAskEntityState } from '../askEntityResolution';
import { askOperationSemanticIndexVersion, normalizeAskMessage } from '../askSemanticRouter';
import { reclaimOrphanedRunningExecution } from '../execution/askSessions';
import { finalizeSuggestedNextActions } from '../suggestedActions/finalizeSuggestedNextActions';
import { isSettledForCompletion } from '../suggestedActions/suggestedActionCompletion';
import { suggestedNextActionSemanticKeyHash } from '../suggestedActions/suggestedNextActionIdentity';
import { recordSuggestedActionCompleted, recordSuggestedActionSelected } from '../suggestedActions/askSuggestedActionLifecycle.service';
import { recordSuggestedActionOutcomeAnalytics, recordSuggestedActionSelectedAnalytics } from '../suggestedActions/suggestedActionAnalytics';
import { decomposeForComposition } from '../composition/decompose';
import { recoverComposedTurn, resumeClarifiedComposedTurn, runComposedTurn } from '../composition/runComposedTurn';
import { findPendingComposedParent } from '../composition/resumeClarification';
import { GeminiUnderstandingProvider } from '../modelRouting/understandingProvider';
import { resolveAskSemanticEntryDecision } from '../semantic/semanticEntryDispatcher';
import { resolveDefaultSemanticProviderPolicy } from '../semantic/evaluation/semanticProviderOrchestrator';
import { planRuntimeUnderstanding } from '../modelRouting/runtimeUnderstanding';
import { plannerMayRun as plannerMayRunFor } from '../modelRouting/plannerEligibility';
import { loadKnownNames } from '../privacy/knownNames';
import { MODEL_PATH_RECOVERIES, RECOVERY_OUTCOMES, recoveryBlock, recoveryCodeForReason } from '../recovery/recoveryOutcomes';
import { DATA_POINT_DEFINITIONS, roleMayRead } from '../dataPoint/dataPointCatalogue';
import { buildAuthorizationView } from '../composition/authorizationView';
import { resolveSlotFollowUp } from '../composition/slotContext';
import { extractSlots, sanitizeSlots } from '../composition/slots';
import { homeHasItem } from '../composition/homeItems';
import { relevantCandidates } from '../support/clarificationRelevance';
import { declinedCompositionNote, slotRevalidationQuestion, typedAnswerCoversWholeMessage } from '../composition/notices';
import { splitQuestionClauses, wholeOperationCoversLaterClauses } from '../support/alsoAnswer';
import { resolvePropertyAccess } from '../../propertyAccess.service';
import { resolveSuggestedActionSelection, type SuggestedActionResolution, type SuggestedActionRejectionReason } from '../suggestedActions/suggestedNextActionSelection';
import { gateUncertifiedCommandPreview } from '../semantic/containment/commandPreviewAdmission';
import { bindActiveAskExecutionId } from '../transport/activeAbortRegistry';
import { getActiveAskPreferences } from '../preferenceMemory.service';
import { applySavedPreferencesToResult } from '../support/applySavedPreferences';
import { withRegenerationLink } from '../support/regeneration';
import { shouldUseSavedPreferences, withSavedPreferenceUsage } from '../preferenceUsageContext';
import { deriveAnswerMode } from '../support/answerModes';
import { classifyAskOperationalOutcome } from '../governance/askOperationalGovernance';

function stableSkillRoutingReasonCode(outcome: SkillRoutingOutcome): string | null {
  if (outcome === 'UNSUPPORTED') return 'ASK_SKILL_UNSUPPORTED';
  if (outcome === 'AMBIGUOUS_SKILL' || outcome === 'AMBIGUOUS_OPERATION') return 'ASK_SKILL_AMBIGUOUS';
  return null;
}

export function routingClarificationResult(
  decision: AskRoutingDecision,
  reasonCode: 'ASK_ROUTING_AMBIGUOUS' | 'ASK_SKILL_AMBIGUOUS' = 'ASK_ROUTING_AMBIGUOUS',
  message?: string | null,
): AskOperationResult {
  // The goal question below is not filtered: its options are goals, not lookups. Otherwise an option the message shares no distinctive word with is not offered (support/clarificationRelevance.ts).
  const upgradeGoalQuestion = decision.candidates.some((candidate) => candidate.reasonCodes?.includes(UPGRADE_OBJECTIVE_REASON));
  const candidates = (upgradeGoalQuestion ? decision.candidates : relevantCandidates(message, decision.candidates)).slice(0, 3);
  // "Which upgrades are worth doing" without a goal: ask what the upgrades are for, with one option per goal.
  if (decision.candidates.some((candidate) => candidate.reasonCodes?.includes(UPGRADE_OBJECTIVE_REASON))) {
    const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const options = candidates.map((candidate) => ({ operationId: candidate.operationId, label: upgradeObjectiveLabelFor(candidate.operationId, decision.language) }));
    return {
      status: 'NEEDS_CLARIFICATION',
      reasonCode,
      blocks: [{
        type: 'SUMMARY', id: 'routing-clarification', title: 'Worth doing for what?',
        body: 'Which upgrades are worth doing depends on the goal: resale value, comfort or energy savings, or maintenance risk. Pick the one you care about and I’ll use your home record for it.',
        tone: 'DEFAULT', actions: [],
      }],
      clarification: { version: 1, question: 'Worth doing for resale value, comfort or energy savings, or maintenance risk?', options, allowFreeText: true, expiresAt: expires },
      parameters: { clarification: { version: 1, candidateOperationIds: candidates.map((candidate) => candidate.operationId), expiresAt: expires } },
      suggestions: [],
    };
  }
  if (candidates.length === 1) {
    // One related option is not a choice, and a card has no options or at least two: name it in the question and let the homeowner answer in words.
    const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    return {
      status: 'NEEDS_CLARIFICATION',
      reasonCode,
      blocks: [{
        type: 'SUMMARY', id: 'routing-clarification', title: 'What would you like to focus on?',
        body: `This sounds like it is about “${clarificationLabelFor(candidates[0].operationId, decision.language)}”. Add one detail about what you want to know so I can use the right home record.`,
        tone: 'DEFAULT', actions: [],
      }],
      clarification: { version: 1, question: 'What would you like to know?', options: [], allowFreeText: true, expiresAt: expires },
      parameters: { clarification: { version: 1, candidateOperationIds: [candidates[0].operationId], expiresAt: expires } },
      suggestions: [],
    };
  }
  const languagePack = (operationId: AskOperationId) => (
    getAskOperationDefinition(operationId).semantic.languagePacks[decision.language]
  );
  const clarificationLabel = (operationId: AskOperationId) => clarificationLabelFor(operationId, decision.language);
  const choices = candidates.map((candidate) => clarificationLabelFor(candidate.operationId, decision.language));
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  return {
    status: 'NEEDS_CLARIFICATION',
    reasonCode,
    blocks: [{
      type: 'SUMMARY',
      id: 'routing-clarification',
      title: 'What would you like to focus on?',
      body: choices.length
        ? `I found more than one possible home-related request: ${choices.join(', ')}. Add one detail so I can use the right home record and calculation.`
        : 'Add one detail about the home record, decision, task, or tool you want to use.',
      tone: 'DEFAULT',
      actions: [],
    }],
    clarification: {
      version: 1,
      question: 'Which home request would you like Ask to handle?',
      options: candidates.map((candidate) => ({
        operationId: candidate.operationId,
        label: clarificationLabel(candidate.operationId),
      })),
      allowFreeText: true,
      expiresAt,
    },
    parameters: {
      clarification: {
        version: 1,
        candidateOperationIds: candidates.map((candidate) => candidate.operationId),
        expiresAt,
      },
    },
    suggestions: [],
  };
}

// Plan §4.1: typed recovery for a selection that could not be verified against the offered-action ledger. Mismatch-class
// rejections are INVALID (client sent something the server never offered); lifetime-class rejections are STALE.
const INVALID_SUGGESTED_ACTION_REASONS: ReadonlySet<SuggestedActionRejectionReason> = new Set(['MESSAGE_MISMATCH', 'PROPERTY_MISMATCH', 'OPERATION_UNREGISTERED']);

function suggestedActionRecoveryResultJson(reason: SuggestedActionRejectionReason) {
  const invalid = INVALID_SUGGESTED_ACTION_REASONS.has(reason);
  return {
    reasonCode: invalid ? 'ASK_SUGGESTED_ACTION_INVALID' : 'ASK_SUGGESTED_ACTION_STALE',
    resultJson: {
      schemaVersion: ASK_RESPONSE_SCHEMA_VERSION,
      blocks: [{
        type: 'SUMMARY', id: 'suggested-action-unavailable',
        title: 'That suggestion is no longer available',
        body: 'It was based on information that has since changed, so nothing was done. Your earlier answer is unchanged — ask again in your own words or pick a current suggestion.',
        tone: 'CAUTION', actions: [],
      }],
      captureRequests: [], confirmation: null, clarification: null, suggestions: [] as string[], suggestedNextActions: [] as unknown[],
    },
  };
}

// `input` is rebound once a selected Suggested Next Action is verified; everything before that point is selection-independent.
/** Set only by the composition runner for a component child; never part of the public request schema. */
export interface CreateAskExecutionInternal {
  composition?: { parentExecutionId: string; expiresAt: Date | null };
  /** Aborted when the person stops the request (the browser closed the connection). Only cancellable work observes it (BICC-TRN-001). */
  signal?: AbortSignal;
  /** BICC-CTX-006: when regenerating a settled read, binds lineage atomically at creation time. */
  regenerationOfExecutionId?: string;
}

export async function createAskExecution(userId: string, requestInput: CreateAskExecutionRequest, accountRole?: AskAccountRole, internal: CreateAskExecutionInternal = {}): Promise<AskExecutionResponse> {
  // Phase 3: the request clock. REQUEST_SETUP and REQUEST_TOTAL are measured from here; every older stage is measured from `startedAt` below.
  const requestStartedAt = Date.now();
  // BICC-TRN-007: what kind of turn this became, for the per-class latency histogram.
  const latencyFlags = { modelPlanned: false, composed: false };
  let input = requestInput;
  await ensureAskServiceAccountEligibility(userId, accountRole);
  const controls = readAskOperationalControls();
  // BICC-BUY-011: the history is always loaded (four small indexed rows); whether it applies is decided by the wording of the message, not by cost.
  const priorTurns = await loadFairHousingHistory(prisma as never, { userId, sessionId: input.sessionId });
  const fairHousingHistory = priorTurns.map(({ message, reasonCode }) => ({ message, reasonCode }));
  const candidateContext = priorTurns[0]?.operationId === 'CANDIDATE_HOMES_REVIEW';
  // BICC-3.2: one cheap count, and only for a message that names a document at all.
  const attachmentContext = MIN_DOCUMENT_PREFILTER.test(input.message)
    && (await prisma.askChatAttachment.count({ where: { userId, sessionId: input.sessionId, state: { in: ['READY', 'ANALYZED'] }, deleteAfter: { gt: new Date() } } })) > 0;
  const safetyFirstDecision = resolveAskRoutingCascade(input.message, {
    localRoutingEnabled: false,
    embeddingRetrievalEnabled: false,
    fairHousingHistory,
  });
  const executionPropertyId = propertyScopeForAskRouting(safetyFirstDecision, input.propertyId);
  const initialPropertyAccess = executionPropertyId
    ? await ensurePropertyAccess(userId, executionPropertyId)
    : null;
  const operationAvailability = await evaluateAskOperationAvailability({
    propertyId: executionPropertyId, propertyAccess: initialPropertyAccess, controls,
  });
  const eligibleOperationIds = [...operationAvailability].filter(([, reason]) => reason === null).map(([operationId]) => operationId);
  // A buyer-only operation on an owned home (and the like) is not offered, but a rule that names it is answered with the stage notice (owner ruling 2026-12-13).
  const stageInapplicableOperationIds = [...operationAvailability].filter(([, reason]) => reason === 'AUDIENCE').map(([operationId]) => operationId);
  // Read only for the few questions that mean something else on a home being bought.
  const underContract = Boolean(executionPropertyId && underContractOperation(input.message)
    && (await prisma.propertyOnboarding.findUnique({ where: { propertyId: executionPropertyId }, select: { ownershipState: true } }))?.ownershipState === 'UNDER_CONTRACT');
  await enterAskPropertyTimezoneContext(executionPropertyId);
  // FR-NRM-1 / FR-PRV-1: the authorised property's own names (insurers, contractors, lenders, household members) are protected from spelling correction and from the model payload. Loaded only AFTER the property is authorised.
  const knownNames = executionPropertyId && initialPropertyAccess ? await loadKnownNames(executionPropertyId) : [];
  const duplicate = await prisma.askExecution.findUnique({ where: { userId_clientRequestId: { userId, clientRequestId: input.clientRequestId } } });
  if (duplicate) {
    // Without this, a retry that reuses the same clientRequestId (the
    // client's own idempotency key for this question) just returns a
    // crash-orphaned RUNNING row verbatim, forever — an infinite spinner
    // with no path forward. Reclaim it first so the retry actually observes
    // a terminal, retryable state instead.
    const current = await reclaimOrphanedRunningExecution(duplicate);
    // Composition FRD FR-PER-4: an interrupted composed parent is recovered on the SAME row (attempt set kept, missing or retryable components created, then
    // reassembled) instead of being returned as a dead end.
    if (current.assemblyVersion != null && !current.parentExecutionId && current.status === 'FAILED_RETRYABLE' && current.reasonCode === 'ASK_EXECUTION_INTERRUPTED'
      && current.propertyId && current.propertyId === executionPropertyId) {
      const recoveredPropertyId = current.propertyId;
      try {
        const recovered = await recoverComposedTurn({
          db: prisma as never, userId, accountRole, parent: current, message: current.message, sessionId: current.sessionId, propertyId: recoveredPropertyId,
          createChild: createAskExecution, executionTimeoutMs: controls.executionTimeoutMs, signal: internal.signal,
          loadAuthorizationView: () => buildAuthorizationView(userId, recoveredPropertyId, controls),
        });
        return mapPersistedExecution(recovered, await propertySummary(recoveredPropertyId));
      } catch (error) {
        logger.warn({ error, executionId: current.id }, '[ask-composition] recovery failed; returning the interrupted parent');
      }
    }
    return mapPersistedExecution(
      current,
      await propertySummary(safetyFirstDecision.stage === 'SAFETY' ? null : current.propertyId),
    );
  }

  // FR-PER-14: a component child expires with its parent, never after it.
  const expiresAt = internal.composition?.expiresAt ?? new Date(Date.now() + controls.rawConversationRetentionDays * 24 * 60 * 60 * 1000);
  const existingSession = await prisma.askSession.findUnique({ where: { id: input.sessionId } });
  if (existingSession && existingSession.userId !== userId) {
    const error = new Error('Ask session not found.');
    (error as Error & { code?: string }).code = 'ASK_SESSION_NOT_FOUND';
    throw error;
  }
  const session = existingSession
    ? await prisma.askSession.update({
      where: { id: existingSession.id },
      data: { propertyId: executionPropertyId ?? undefined, lastActiveAt: new Date(), expiresAt, ...(input.lifecycleMode !== undefined ? { lifecycleMode: input.lifecycleMode } : {}) },
    })
    : await prisma.askSession.create({
      data: { id: input.sessionId, userId, propertyId: executionPropertyId ?? null, title: input.message.slice(0, 120), expiresAt, lifecycleMode: input.lifecycleMode ?? null },
    });
  // Plan §4.1: verify an app-authored selection against the stored offered-action ledger before it can influence routing.
  // Client-supplied operation/entity launch fields are never authoritative on this path; the stored action's are.
  let suggestionResolution: SuggestedActionResolution | null = null;
  if (input.suggestedActionSelection) {
    suggestionResolution = await resolveSuggestedActionSelection({
      userId, sessionId: session.id, propertyId: executionPropertyId ?? null,
      selection: input.suggestedActionSelection,
    });
  }
  if (suggestionResolution?.kind === 'REJECTED') {
    const recovery = suggestedActionRecoveryResultJson(suggestionResolution.reason);
    const rejected = await prisma.askExecution.create({
      data: {
        sessionId: session.id, userId, propertyId: executionPropertyId ?? null, clientRequestId: input.clientRequestId,
        message: input.message, status: 'UNAVAILABLE', reasonCode: recovery.reasonCode, resultJson: asInputJson(recovery.resultJson),
        completedAt: new Date(), expiresAt,
      },
    });
    // Bounded reason code only: no message text, no entity ids.
    await prisma.askExecutionEvent.create({ data: { executionId: rejected.id, eventType: 'SUGGESTED_ACTION_REJECTED', metadataJson: asInputJson({ reason: suggestionResolution.reason }) } });
    return mapPersistedExecution(rejected, await propertySummary(executionPropertyId));
  }
  if (suggestionResolution?.kind === 'VERIFIED') {
    const { action } = suggestionResolution;
    input = {
      ...input,
      message: action.message,
      launchContext: {
        ...(input.launchContext ?? { surface: 'ASK_SUGGESTED_ACTION' }),
        // The stored action owns the operation and entity; null is explicit so a forged client entity cannot survive.
        operationId: action.operationId,
        entityType: action.entityContext.entityType,
        entityId: action.entityContext.entityId,
        contextVersion: action.entityContext.contextVersion,
        outcomeKey: action.outcomeKey,
      },
    };
  }
  const execution = await prisma.askExecution.create({
    data: {
      sessionId: session.id,
      userId,
      propertyId: executionPropertyId ?? null,
      clientRequestId: input.clientRequestId,
      message: input.message,
      launchContextJson: safetyFirstDecision.stage !== 'SAFETY' && input.launchContext
        ? asInputJson(input.launchContext)
        : undefined,
      // The row's true first persisted state: the request has been
      // accepted but routing hasn't run yet. Previously this was created
      // directly as 'ROUTING', so RECEIVED was declared in
      // AskExecutionStatus (and matches the schema column default) but
      // could never actually be observed as execution.status -- only as
      // this same-named AskExecutionEvent.eventType below.
      status: 'RECEIVED',
      expiresAt,
      ...(internal.regenerationOfExecutionId ? { parametersJson: asInputJson(withRegenerationLink(null, internal.regenerationOfExecutionId)) } : {}),
      ...(internal.composition ? { parentExecutionId: internal.composition.parentExecutionId, parentRole: 'COMPONENT' } : {}),
    },
  }).catch((error: unknown) => {
    // Composition FRD D10(b): two concurrent requests with the same clientRequestId race between the duplicate check and this create. The loser reads the
    // winner's row instead of failing with a unique-violation (the same convention askConfirm and askCapture already follow).
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    return null;
  });
  if (!execution) {
    const winner = await prisma.askExecution.findUnique({ where: { userId_clientRequestId: { userId, clientRequestId: input.clientRequestId } } });
    if (!winner) throw new Error('Ask execution could not be created.');
    return mapPersistedExecution(await reclaimOrphanedRunningExecution(winner), await propertySummary(safetyFirstDecision.stage === 'SAFETY' ? null : winner.propertyId));
  }
  bindActiveAskExecutionId(internal.signal, userId, execution.id);
  await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'RECEIVED', metadataJson: asInputJson({ surface: input.launchContext?.surface ?? 'unknown' }) } });
  // Composition FRD Phase 2b: a typed two-part question whose parts are both composable reads is answered as ONE response made of two component turns. Only an
  // ordinary typed question qualifies (no declared operation, no selected suggestion, not itself a component); every other turn is unchanged. A message the
  // decomposer does not compose (one part, a safety phrase, a part that is not a composable read) takes the single-operation path below.
  // FR-FACET-9(d): a click on an option of an inline clarification belongs to the composed turn that asked it. The chosen operation runs for that part as one more component of the SAME parent, the facets waiting on it run
  // now, and the merged composite is what this request returns; the click's own row records that it continued the parent. Anything that does not match a still-pending clarification falls through to the ordinary path.
  if (!internal.composition && executionPropertyId && input.launchContext?.operationId && !input.suggestedActionSelection && input.launchContext.surface !== 'ASK_COMPOSED_COMPONENT') {
    const waiting = await findPendingComposedParent(prisma as never, { userId, sessionId: session.id, propertyId: executionPropertyId, message: input.message, operationId: input.launchContext.operationId });
    if (waiting) {
      let merged: Awaited<ReturnType<typeof resumeClarifiedComposedTurn>> = null;
      try {
        merged = await resumeClarifiedComposedTurn({
          db: prisma as never, userId, accountRole, parent: waiting, message: input.message, sessionId: session.id, propertyId: executionPropertyId,
          clause: input.message, selectedOperationId: input.launchContext.operationId as AskOperationId, createChild: createAskExecution, executionTimeoutMs: controls.executionTimeoutMs, signal: internal.signal,
          loadAuthorizationView: () => buildAuthorizationView(userId, executionPropertyId, controls),
          finalizeResult: (result) => finalizeSuggestedNextActions({ result, executionId: waiting.id, userId, sessionId: session.id, propertyId: executionPropertyId, operationId: null, message: input.message }),
        });
      } catch (error) {
        logger.warn({ error, executionId: waiting.id }, '[ask-composition] clarification merge failed; answering the click as an ordinary turn');
      }
      if (merged) {
        const stored = merged.resultJson && typeof merged.resultJson === 'object' && !Array.isArray(merged.resultJson) ? merged.resultJson as Record<string, unknown> : {};
        const settled = await prisma.askExecution.update({
          where: { id: execution.id },
          data: {
            status: 'ANSWERED', reasonCode: 'COMPOSED_CLARIFICATION_MERGED', completedAt: new Date(),
            resultJson: asInputJson({ schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: Array.isArray(stored.blocks) ? stored.blocks : [], captureRequests: [], confirmation: null, clarification: null, suggestions: [], suggestedNextActionsGoverned: false, suggestedNextActions: [], skillHandoff: null, continuesExecutionId: waiting.id, originalResponse: null }),
          },
        });
        await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'COMPOSED_CLARIFICATION_MERGED', metadataJson: asInputJson({ parentExecutionId: waiting.id }) } }).catch(() => undefined);
        return mapPersistedExecution(settled, await propertySummary(executionPropertyId));
      }
    }
  }
  let declinedComposition: { reason: string; clauseCount: number } | null = null;
  // FR-GATE-3 c1: set only when deterministic decomposition positively certified that every clause of the full message routes to the one operation answering it.
  let segmentationCertified = false;
  // A two-part question about the file attached here is answered from that file, facet by facet, never split into home-record reads (browser re-run 2026-12-15, SU-08).
  const attachedFileQuestion = attachmentContext && Boolean(classifyAttachedDocumentRequest(input.message));
  if (!internal.composition && !attachedFileQuestion && executionPropertyId && !input.launchContext?.operationId && !input.suggestedActionSelection) {
    const decomposition = decomposeForComposition(input.message, { eligibleOperationIds: new Set(eligibleOperationIds), knownNames });
    segmentationCertified = decomposition.kind === 'SINGLE' && decomposition.reason === 'SAME_OPERATION';
    // Same authored-path inputs as the real routing call below, so a buyer-mode or attached-file question that gets an authored answer there is never sent to the planner here (BICC-1B.1).
    const plannerRoutingDecision = resolveAskRoutingCascade(input.message, { knownNames, fairHousingHistory, underContract, buyerMode: session.lifecycleMode === 'PROSPECTIVE_BUYER', candidateContext, attachmentContext });
    const plannerMayRun = plannerMayRunFor(plannerRoutingDecision);
    const modelPlan = !plannerMayRun || decomposition.kind === 'COMPOSE' || decomposition.kind === 'SINGLE' && decomposition.reason === 'FULL_MESSAGE_GATE'
      ? null
      : await planRuntimeUnderstanding({
        message: input.message,
        eligibleOperationIds: new Set(eligibleOperationIds),
        eligibleDataPointIds: new Set(DATA_POINT_DEFINITIONS
          .filter((point) => initialPropertyAccess && roleMayRead(String(initialPropertyAccess.role), point))
          .map((point) => point.id)),
        controls: {
          // The planner has its own controls (planner flag and kill switch, provider terms, homeowner-text approval); it does not depend on the
          // generic remote-generation flag, which now only governs the optional grounded-guidance claim selection.
          enabled: controls.understandingPlannerEnabled,
          providerTermsRecorded: controls.understandingProviderTermsRecorded,
          homeownerTextApproved: controls.understandingHomeownerTextApproved,
        },
        provider: new GeminiUnderstandingProvider(),
        knownNames,
        signal: internal.signal,
      });
    if (modelPlan?.kind === 'PLAN') latencyFlags.modelPlanned = true;
    if (modelPlan?.kind === 'UNAVAILABLE' || modelPlan?.kind === 'DISABLED' && modelPlan.reason !== 'FEATURE_OFF') {
      await prisma.askExecutionEvent.create({ data: {
        executionId: execution.id,
        eventType: 'UNDERSTANDING_PLAN_NOT_USED',
        // Governance reason only: never persist the prompt or provider payload (D3b).
        metadataJson: asInputJson({ reason: modelPlan.reason, ...(modelPlan.kind === 'UNAVAILABLE' && modelPlan.recovery ? { telemetryCode: RECOVERY_OUTCOMES[modelPlan.recovery].telemetryCode } : {}) }),
      } });
    }
    // FR-UND-12 / FR-REC-7: each model outcome is its own code. When the local router found nothing either, the homeowner gets that outcome's own recovery (a safe not-matched reply, one question for the
    // missing detail, or a request to rephrase), never a capability-absence claim and never the generic guidance fallback. An outage or a schema failure shows nothing: the local decision stands (FR-UND-4).
    if (modelPlan?.kind === 'UNAVAILABLE' && modelPlan.recovery) {
      askRecoveryOutcomeTotal.inc({ code: modelPlan.recovery });
      if (MODEL_PATH_RECOVERIES.has(modelPlan.recovery) && plannerRoutingDecision.stage === 'REMOTE_FALLBACK') {
        const settled = await prisma.askExecution.update({
          where: { id: execution.id },
          data: {
            status: 'ANSWERED', reasonCode: RECOVERY_OUTCOMES[modelPlan.recovery].reasonCode, completedAt: new Date(),
            resultJson: asInputJson({ schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: [recoveryBlock(modelPlan.recovery)], captureRequests: [], confirmation: null, clarification: null, suggestions: [], suggestedNextActionsGoverned: false, suggestedNextActions: [], skillHandoff: null, continuesExecutionId: null, originalResponse: null }),
          },
        });
        return mapPersistedExecution(settled, await propertySummary(executionPropertyId));
      }
    }
    const admittedModelPlan = modelPlan?.kind === 'PLAN' ? modelPlan : null;
    // FR-UND-13 step 3: domains beyond S_max were not searched. Recorded as telemetry only; the homeowner is told about omitted parts only when the deterministic segmentation or the validated plan confirms them.
    if (admittedModelPlan?.domainOverflow) await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'UNDERSTANDING_DOMAIN_OVERFLOW', metadataJson: asInputJson({ domainsNotSearched: admittedModelPlan.domainOverflow }) } }).catch(() => undefined);
    if (decomposition.kind === 'NOT_COMPOSED' && !admittedModelPlan) {
      declinedComposition = { reason: decomposition.reason, clauseCount: decomposition.clauseCount };
      askCompositionTotal.inc({ outcome: `declined_${decomposition.reason.toLowerCase()}` });
      await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'COMPOSITION_DECLINED', metadataJson: asInputJson({ reason: decomposition.reason, clauses: decomposition.clauseCount }) } });
    } else if (decomposition.kind === 'COMPOSE' || admittedModelPlan) {
      const composedPropertyId = executionPropertyId;
      const composedClauses = decomposition.kind === 'COMPOSE' ? decomposition.clauses : admittedModelPlan!.clauses;
      const composedDeferred = decomposition.kind === 'COMPOSE' ? decomposition.deferred : admittedModelPlan!.deferred;
      let composed: Awaited<ReturnType<typeof runComposedTurn>> | null = null;
      try {
      composed = await runComposedTurn({
        db: prisma as never, userId, accountRole, parent: execution, message: input.message, sessionId: session.id, propertyId: composedPropertyId,
        clauses: composedClauses, deferred: composedDeferred, createChild: createAskExecution, executionTimeoutMs: controls.executionTimeoutMs, signal: internal.signal,
        loadAuthorizationView: () => buildAuthorizationView(userId, composedPropertyId, controls),
        finalizeResult: (result) => finalizeSuggestedNextActions({
          result, executionId: execution.id, userId, sessionId: session.id, propertyId: composedPropertyId,
          operationId: null, message: input.message,
        }),
      });
      } catch (error) {
        // The composition itself failed (not a component): fall back to the ordinary single-operation path on this same row rather than failing the question.
        logger.warn({ error, executionId: execution.id }, '[ask-composition] composed turn failed; answering as a single operation');
        await prisma.askExecution.update({ where: { id: execution.id }, data: { assemblyVersion: null, parametersJson: Prisma.DbNull } }).catch(() => undefined);
        askCompositionTotal.inc({ outcome: 'failed' });
        await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'COMPOSITION_FAILED', metadataJson: asInputJson({ reason: error instanceof Error ? error.name : 'unknown' }) } }).catch(() => undefined);
      }
      if (composed) {
        latencyFlags.composed = true;
        askOperationalOutcomesTotal.inc({ outcome: classifyAskOperationalOutcome({ composed: true, modelPlanned: latencyFlags.modelPlanned }), status: composed.status });
        askTurnLatencyByClassSeconds.observe({ latency_class: classifyLatency({ composed: true, modelPlanned: latencyFlags.modelPlanned }) }, (Date.now() - requestStartedAt) / 1000);
      }
      if (composed) return mapPersistedExecution(composed, await propertySummary(executionPropertyId));
    }
  }
  // Plan §11.1: the selection correlation record linking the verified offered action to this resulting execution. Restricted
  // operational identifiers only (no label/message text, no entity ids); deliberately not handoffFromExecutionId.
  if (suggestionResolution?.kind === 'VERIFIED') {
    try {
      await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'SUGGESTED_ACTION_SELECTED', metadataJson: asInputJson({
        suggestedActionId: suggestionResolution.action.id,
        sourceExecutionId: suggestionResolution.sourceExecutionId,
        source: suggestionResolution.action.provenance.source,
        sourceOperationId: suggestionResolution.action.provenance.sourceOperationId,
        targetOperationId: suggestionResolution.action.operationId,
        priorityTier: suggestionResolution.action.priority.tier,
        interactionType: suggestionResolution.action.interactionType,
        entityType: suggestionResolution.action.entityContext.entityType,
        outcomeKey: suggestionResolution.action.outcomeKey,
        // Lets later turns suppress an equivalent, already-completed outcome without storing the entity id here.
        semanticKeyHash: suggestedNextActionSemanticKeyHash({
          operationId: suggestionResolution.action.operationId, interactionType: suggestionResolution.action.interactionType,
          propertyId: suggestionResolution.action.entityContext.propertyId, entityType: suggestionResolution.action.entityContext.entityType,
          entityId: suggestionResolution.action.entityContext.entityId, outcomeKey: suggestionResolution.action.outcomeKey,
        }),
      }) } });
      // The durable lifecycle row learns of the selection (fail open; a missing row is counted, never created here).
      const selected = suggestionResolution.action;
      if (selected.entityContext.propertyId) {
        await recordSuggestedActionSelected(userId, selected.entityContext.propertyId, {
          operationId: selected.operationId, outcomeKey: selected.outcomeKey, entityType: selected.entityContext.entityType, entityId: selected.entityContext.entityId,
        }, new Date());
      }
      recordSuggestedActionSelectedAnalytics({
        userId, resultingExecutionId: execution.id, sourceExecutionId: suggestionResolution.sourceExecutionId, action: selected,
      });
    } catch {
      // Telemetry must never fail the answer the user asked for.
    }
  }
  // Handoff acceptance telemetry (FRD v1.168). Reached only for a genuinely new execution -- the duplicate
  // clientRequestId return above never gets here, so a replayed request cannot double-count OPENED.
  let handoffAttribution: AskHandoffAttribution | null = null;
  if (input.launchContext?.handoffFromExecutionId) {
    try {
      handoffAttribution = await resolveHandoffAttribution(userId, input.launchContext.handoffFromExecutionId);
      if (handoffAttribution) {
        recordHandoffOutcome('OPENED', handoffAttribution);
        await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'SKILL_HANDOFF_OPENED', metadataJson: asInputJson({ sourceExecutionId: handoffAttribution.sourceExecutionId, sourceSkill: handoffAttribution.sourceSkill, targetSkill: handoffAttribution.targetSkill }) } });
      }
    } catch {
      // Telemetry must never fail the answer the user asked for.
    }
  }

  // Capability discovery lifecycle (IW-SHELL-021). Like the handoff block above, reached only for a genuinely new execution. Fire-and-forget: it
  // reads the persisted attribution back and ignores anything that does not match a reviewed entry exactly. Held as a promise so the result
  // event is recorded after it.
  const lifecycleStarted = input.launchContext?.discovery ? recordAskCapabilityLifecycle(execution.id, 'LAUNCHED') : null;

  // Bounded, durable follow-up resolution: reads the most recent typed
  // execution in this session (not raw chat history) and, only for a
  // recognized bare-continuation phrasing ("Now complete it.", "Only show
  // the urgent ones."), rewrites the effective message so the existing
  // deterministic routing/entity-matching regexes see enough context to
  // resolve correctly. The homeowner-visible/persisted question stays the
  // original input.message.
  const followUp = await resolveAskFollowUpMessage({ sessionId: session.id, userId, propertyId: executionPropertyId, message: input.message, declaredSourceExecutionId: input.launchContext?.sourceExecutionId ?? null });
  // Composition FRD §8: an elliptical follow-up ("what about the water heater?", "make it 10 years", "what would it cost?") resolves against the session's
  // carried slots, after revalidation. It applies only when the existing follow-up rewriting left the message alone and the turn is an ordinary typed one.
  let slotFollowUp: Awaited<ReturnType<typeof resolveSlotFollowUp>> = null;
  if (followUp.effectiveMessage === input.message && executionPropertyId && !input.launchContext?.operationId && !input.suggestedActionSelection && !internal.composition) {
    const slotPropertyId = executionPropertyId;
    slotFollowUp = await resolveSlotFollowUp({
      db: prisma as never, userId, sessionId: session.id, propertyId: slotPropertyId, message: input.message,
      // BICC-CTX-001: the carried slots come from the bounded conversation summary (this home only), not a separate read of prior turns.
      carriedSlotsSource: async () => carriedSlotsFromSummary(await loadConversationSummary({ userId, sessionId: session.id, propertyId: slotPropertyId, lifecycleMode: session.lifecycleMode === 'PROSPECTIVE_BUYER' ? 'PROSPECTIVE_BUYER' : null, restrictToProperty: true }, prisma as never)) as Slots | null,
      revalidation: { propertyAccessible: async () => Boolean(await resolvePropertyAccess(userId, slotPropertyId)), itemExists: (item) => homeHasItem(slotPropertyId, item) },
    });
    if (slotFollowUp?.kind === 'DECLINED') {
      await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'SLOT_RESOLUTION_DECLINED', metadataJson: asInputJson({ reason: slotFollowUp.reason }) } });
      // FR-SLT-3: a carried item that is gone (or a home that is no longer available) gets one focused question, never a silent default.
      if (slotFollowUp.reason !== 'NEEDS_SLOT') {
        const question = slotRevalidationQuestion(slotFollowUp.reason);
        const asked = await prisma.askExecution.update({
          where: { id: execution.id },
          data: {
            status: 'ANSWERED', reasonCode: question.reasonCode, completedAt: new Date(),
            resultJson: asInputJson({ schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: [question.block], captureRequests: [], confirmation: null, clarification: null, suggestions: [], suggestedNextActionsGoverned: false, suggestedNextActions: [], skillHandoff: null, continuesExecutionId: null, originalResponse: null }),
          },
        });
        return mapPersistedExecution(asked, await propertySummary(executionPropertyId));
      }
    }
  }
  const routingMessage = slotFollowUp?.kind === 'RESOLVED' ? slotFollowUp.message : followUp.effectiveMessage;

  const skillRoutingStartedAt = process.hrtime.bigint();
  let routingDecision = safetyFirstDecision.stage === 'SAFETY'
    ? safetyFirstDecision
    : resolveAskRoutingCascade(routingMessage, {
      localRoutingEnabled: controls.localRoutingEnabled && controls.semanticRetrievalEnabled,
      localMinimumConfidence: controls.localRoutingMinimumConfidence,
      ambiguityMargin: controls.routingAmbiguityMargin,
      classifierEnabled: controls.constrainedClassifierEnabled,
      embeddingRetrievalEnabled: controls.embeddingRetrievalEnabled,
      eligibleOperationIds,
      stageInapplicableOperationIds,
      propertyId: executionPropertyId,
      launchEntityId: input.launchContext?.entityId,
      knownNames,
      fairHousingHistory,
      buyerMode: session.lifecycleMode === 'PROSPECTIVE_BUYER',
      underContract,
      candidateContext,
      attachmentContext,
    });
  const launchCapabilityOperationId = input.launchContext?.capabilityId
    ? ASK_CAPABILITY_UNIQUE_OPERATION[input.launchContext.capabilityId]
    : undefined;
  const contextualOperationId = focusedOperationForLaunchContext(input.launchContext);
  // ASK_COZY_INTERACTION_MODEL_UI_FRD ACT-001/ACT-003: a declared item
  // action (GroupedListItemActionSchema.operationId) names its own
  // registered operation explicitly -- the highest-priority source here,
  // since it is server-declared authoritative identity from a prior
  // response, not an inference from free text or a launch surface.
  // Validated against the operation registry before use; an unrecognized
  // or stale value is silently ignored rather than trusted, falling back
  // to the same NLU/entity-based resolution every other turn uses.
  const declaredItemActionOperationId = input.launchContext?.operationId && input.launchContext.operationId in ASK_OPERATION_DEFINITIONS
    ? input.launchContext.operationId as AskOperationId
    : null;
  const forcedOperationId = declaredItemActionOperationId ?? followUp.forcedOperationId ?? contextualOperationId ?? launchCapabilityOperationId ?? null;
  const skillRoutingDecision = resolveHierarchicalSkillRouting(routingMessage, routingDecision, {
    consumer: 'ASK',
    consumerEnabled: controls.consumerEnabled,
    domainEnabled: controls.domainEnabled,
    skillEnabled: controls.skillEnabled,
    operationEnabled: controls.operationEnabled,
    adapterEnabled: controls.adapterEnabled,
    contextProviderEnabled: controls.contextProviderEnabled,
    minimumConfidence: controls.localRoutingMinimumConfidence,
    ambiguityMargin: controls.routingAmbiguityMargin,
  });
  askSkillRoutingDecisionsTotal.inc({ outcome: skillRoutingDecision.outcome, path: skillRoutingDecision.path });
  const skillRoutingLatencyMs = Number(process.hrtime.bigint() - skillRoutingStartedAt) / 1_000_000;
  askSkillRoutingDurationSeconds.observe(
    { outcome: skillRoutingDecision.outcome, path: skillRoutingDecision.path },
    skillRoutingLatencyMs / 1_000,
  );
  const skillTelemetryTrace = createSkillExecutionTimingTrace(skillRoutingLatencyMs);
  skillTelemetryTrace.audience = audienceTelemetryFor({
    propertyAccess: initialPropertyAccess,
    audiencePolicyEnabled: controls.audiencePolicyEnabled,
  });
  if (!forcedOperationId && !routingDecision.attachedDocument && routingDecision.stage === 'REMOTE_FALLBACK' && skillRoutingDecision.outcome === 'RESOLVED' && skillRoutingDecision.selectedOperationId) {
    const selectedOperation = getAskOperationDefinition(skillRoutingDecision.selectedOperationId);
    const confidence = skillRoutingDecision.skillCandidates[0]?.confidence ?? selectedOperation.confidence;
    routingDecision = {
      language: routingDecision.language,
      operation: { ...selectedOperation, confidence },
      stage: 'LOCAL_CLASSIFIER',
      candidates: [{ operationId: selectedOperation.operationId, confidence }],
      requiresClarification: false,
      entityResolution: resolveAskEntityState({ message: routingMessage, operationId: selectedOperation.operationId, propertyId: executionPropertyId, launchEntityId: input.launchContext?.entityId, requiresProperty: selectedOperation.requiresProperty }),
    };
  } else if (!forcedOperationId && !routingDecision.attachedDocument && routingDecision.stage === 'REMOTE_FALLBACK'
    && (skillRoutingDecision.outcome === 'AMBIGUOUS_OPERATION' || skillRoutingDecision.outcome === 'AMBIGUOUS_SKILL')) {
    const skillAmbiguityOperations = skillRoutingDecision.outcome === 'AMBIGUOUS_SKILL'
      ? skillRoutingDecision.skillCandidates.flatMap((candidate) => {
        const candidateSkill = getSkillDefinition(candidate.skillId);
        return candidateSkill?.operations
          .filter((operationReference) => Boolean(resolveEffectiveSkillOperationPolicy(candidateSkill.id, operationReference.operationId, 'ASK')))
          .map((operationReference) => ({ operationId: operationReference.operationId, confidence: candidate.confidence })) ?? [];
      })
      : skillRoutingDecision.operationCandidates;
    routingDecision = {
      language: routingDecision.language,
      operation: routingDecision.operation,
      stage: 'CLARIFICATION',
      // A comparison is offered only when the message has comparison wording; sharing the word "coverage" with a coverage-gap question is not that.
      candidates: [...new Map(skillAmbiguityOperations.map((candidate) => [candidate.operationId, candidate])).values()]
        .filter((candidate) => candidate.operationId !== 'COVERAGE_COMPARISON_STATUS' || hasCoverageComparisonWording(routingMessage))
        .slice(0, 3),
      requiresClarification: true,
      entityResolution: null,
    };
  }
  // Unified Semantic Stack entry promotion (FR-UND-7 / §18): promote fallbacks, ambiguous legacy
  // clarifications, safety boundaries, and Phase 2A/Wave 1-5 matches into DATA_POINT_READ's
  // unified semantic pipeline so homeowner prompts are handled before legacy REMOTE_FALLBACK.
  if (routingDecision.stage !== 'SAFETY') {
    const defaultProviderPolicy = resolveDefaultSemanticProviderPolicy();
    const semanticEntry = resolveAskSemanticEntryDecision({
      rawMessage: routingMessage,
      routingStage: routingDecision.stage,
      routingOperationId: routingDecision.operation.operationId,
      requiresClarification: routingDecision.requiresClarification,
      forcedOperationId,
      hasSemanticProvider: defaultProviderPolicy.approvalStatus === 'APPROVED_FOR_STRUCTURED_PLANNING',
    });
    if (semanticEntry.shouldDispatchToSemanticEntry) {
      const semanticOp = getAskOperationDefinition('DATA_POINT_READ');
      routingDecision = {
        ...routingDecision,
        operation: { ...semanticOp, confidence: 1 },
        stage: routingDecision.stage === 'CLARIFICATION' ? 'DETERMINISTIC' : routingDecision.stage,
        requiresClarification: false,
      };
    }
  }
  // The local classifier already had the concatenated prior+current message
  // to work with; only step in when it still found nothing confident
  // (REMOTE_FALLBACK) — a DETERMINISTIC/LOCAL_CLASSIFIER/CLARIFICATION
  // outcome, or SAFETY, is always a stronger signal than this nudge.
  // The entry point that opened Ask (e.g. the warranties or insurance page)
  // may carry a capabilityId identifying what the homeowner almost
  // certainly means, even before they type anything operation-specific —
  // this was previously captured in launchContextJson and never read back.
  // Same conservative guard as the follow-up bias: only steps in when the
  // cascade found nothing confident on its own, and only when the
  // capability unambiguously names one operation.
  //
  // External review [P1]: this conservative gate was, until now, applied
  // uniformly to every source of forcedOperationId -- including
  // declaredItemActionOperationId, which the comment above it already
  // documents as "the highest-priority source here, since it is
  // server-declared authoritative identity from a prior response, not an
  // inference from free text or a launch surface." A declared item action
  // (e.g. "Why is this important?" pinned to GROUNDED_GUIDANCE) has no
  // ambiguity left to resolve -- the UI already named the exact operation
  // -- so gating it behind "the classifier found nothing confident" meant
  // a confidently-but-wrongly-routed message (e.g. "Why is 'Annual
  // maintenance inspection' important?" matching MAINTENANCE_STATUS's own
  // keyword pattern) silently overrode the declared control. Only the two
  // genuinely soft/contextual signals (contextualOperationId,
  // launchCapabilityOperationId) keep the narrow "nudge" gate; an explicit
  // declared control always forces, exactly as ACT-001/ACT-003 intend.
  // A declared item action is authoritative even when free-text routing
  // could not choose between operations (e.g. "Why is "X" important?" ->
  // general guidance vs. document-candidate confirmation). Asking the
  // homeowner to disambiguate a control they just clicked is wrong, so the
  // declared operation replaces the clarification outcome. SAFETY still wins.
  if (declaredItemActionOperationId && routingDecision.requiresClarification && routingDecision.stage !== 'SAFETY') {
    const declaredOperation = getAskOperationDefinition(declaredItemActionOperationId);
    routingDecision = {
      language: routingDecision.language,
      operation: { ...declaredOperation, confidence: 1 },
      stage: 'DETERMINISTIC',
      candidates: [{ operationId: declaredOperation.operationId, confidence: 1 }],
      requiresClarification: false,
      entityResolution: resolveAskEntityState({ message: routingMessage, operationId: declaredOperation.operationId, propertyId: executionPropertyId, launchEntityId: input.launchContext?.entityId, requiresProperty: declaredOperation.requiresProperty }),
    };
  }
  // BICC-UND-007/008/009: at most one consecutive clarification for the same unresolved intent. A repeat of the same request gets the best-supported
  // interpretation, labelled, when that is a plain read; anything involving an unresolved entity, a write or a material decision keeps its bounded selection.
  let assumedInterpretation: AskOperationId | null = null;
  if (routingDecision.requiresClarification && routingDecision.stage !== 'SAFETY' && !declaredItemActionOperationId) {
    const previousTurn = await prisma.askExecution.findFirst({
      where: { sessionId: session.id, parentRole: null, id: { not: execution.id } },
      orderBy: { createdAt: 'desc' },
      select: { status: true, reasonCode: true, message: true, createdAt: true },
    });
    const loop = decideClarificationLoop({
      previous: previousTurn, message: routingMessage,
      candidates: routingDecision.candidates.map((candidate) => ({ operationId: candidate.operationId, confidence: candidate.confidence })),
      entityAmbiguous: Boolean(routingDecision.entityResolution && ['AMBIGUOUS', 'MISSING', 'MENTION_ONLY'].includes(routingDecision.entityResolution.outcome)),
    });
    if (loop.kind === 'ASSUME') {
      const assumed = getAskOperationDefinition(loop.operationId);
      assumedInterpretation = loop.operationId;
      routingDecision = {
        language: routingDecision.language,
        operation: { ...assumed, confidence: Math.min(assumed.confidence, 0.6) },
        stage: 'LOCAL_CLASSIFIER',
        candidates: routingDecision.candidates,
        requiresClarification: false,
        entityResolution: resolveAskEntityState({ message: routingMessage, operationId: assumed.operationId, propertyId: executionPropertyId, launchEntityId: input.launchContext?.entityId, requiresProperty: assumed.requiresProperty }),
      };
      logger.info({ executionId: execution.id, operationId: loop.operationId }, '[ask] clarification limit reached; answering the best-supported interpretation');
    }
  }
  const shouldForceOperation = shouldForceAskOperation({
    forcedOperationId, routingStage: routingDecision.stage, routingRequiresClarification: routingDecision.requiresClarification,
    routedOperationId: routingDecision.operation.operationId, isFilterRefinement: followUp.isFilterRefinement && !declaredItemActionOperationId && forcedOperationId === followUp.forcedOperationId,
    declaredItemAction: Boolean(declaredItemActionOperationId), contextual: Boolean(contextualOperationId),
    continuesPriorEntity: Boolean(followUp.continuesPriorEntity) && !declaredItemActionOperationId && forcedOperationId === followUp.forcedOperationId,
  });
  // Browser run 2026-12-13: "And the completed ones?" after a list continued that list, but the relevance check then scored the short follow-up as if
  // routing had guessed the operation and withheld the answer. A follow-up that continues the prior answer had its operation chosen by the conversation.
  // Only a narrowing of a list (a read) qualifies; a command follow-up ("complete it") keeps every check.
  const continuedFromPriorAnswer = shouldForceOperation && !declaredItemActionOperationId && (followUp.isFilterRefinement || Boolean(followUp.continuesPriorEntity))
    && Boolean(followUp.forcedOperationId) && forcedOperationId === followUp.forcedOperationId && Boolean(followUp.sourceExecutionId)
    && isReadOnlyOperation(forcedOperationId as AskOperationId);
  const operation = shouldForceOperation
    ? { ...getAskOperationDefinition(forcedOperationId as AskOperationId), confidence: 1 }
    : routingDecision.operation;
  const operationDefinition = getAskOperationDefinition(operation.operationId);
  // The conversation chose the operation (a list narrowed, or a read about the one item just shown), so routing's own "which did you mean?" no longer applies.
  if (shouldForceOperation && routingDecision.requiresClarification) routingDecision = { ...routingDecision, requiresClarification: false };
  // BICC-D42: in "Looking to buy" with no home selected, an operation that needs a property is declined plainly instead of guessing one.
  // Candidate homes and general buyer guidance need no property and are not affected; an emergency or other boundary is never replaced.
  if (session.lifecycleMode === 'PROSPECTIVE_BUYER' && !executionPropertyId && operationDefinition.requiresProperty
    && routingDecision.stage !== 'SAFETY' && !routingDecision.requiresClarification && !routingDecision.socialTurn && !routingDecision.fairHousing && !routingDecision.buyerGuidance && !routingDecision.attachedDocument) {
    routingDecision = { ...routingDecision, buyerGuidance: 'NEEDS_HOME' };
  }
  const routedEntityResolution = shouldForceOperation
    ? resolveAskEntityState({ message: routingMessage, operationId: operation.operationId, propertyId: executionPropertyId, launchEntityId: input.launchContext?.entityId, requiresProperty: operation.requiresProperty })
    : routingDecision.entityResolution;
  const selectedSkill = getSkillForOperation(operation.operationId);
  const selectedSkillBinding = selectedSkill && !routingDecision.requiresClarification
    ? buildSkillExecutionBinding({
      skill: selectedSkill,
      operationId: operation.operationId,
      consumer: 'ASK',
      routingPath: skillRoutingDecision.path,
      routingReasonCodes: skillRoutingDecision.skillCandidates
        .find((candidate) => candidate.skillId === selectedSkill.id)?.reasonCodes ?? [],
      semanticIndexVersion: skillRoutingDecision.semanticIndexVersion,
    })
    : null;
  const generationMode = routingDecision.requiresClarification
    ? 'deterministic'
    : operationDefinition.executionMode === 'REMOTE_GENERATION' ? 'remote' : 'deterministic';
  askRoutingDecisionsTotal.inc({ stage: routingDecision.stage.toLowerCase(), outcome: routingDecision.requiresClarification ? 'clarification' : operation.operationId.toLowerCase() });
  const normalizedRoutingMessage = normalizeAskMessage(routingMessage, routingDecision.language);
  await prisma.askExecutionEvent.create({
    data: {
      executionId: execution.id,
      eventType: 'CAPABILITY_RESOLVED',
      metadataJson: asInputJson({
        skillId: routingDecision.requiresClarification ? null : selectedSkill?.id ?? null,
        skillVersion: routingDecision.requiresClarification ? null : selectedSkill?.version ?? null,
        operationId: routingDecision.requiresClarification ? null : operation.operationId,
        operationVersion: routingDecision.requiresClarification ? null : operation.version,
        routingStage: routingDecision.stage,
        routingConfidence: operation.confidence,
        routingConfidenceBand: routingDecision.candidates.find((candidate) => candidate.operationId === operation.operationId)?.confidenceBand
          ?? (operation.confidence >= 0.9 ? 'HIGH' : operation.confidence >= 0.45 ? 'MEDIUM' : 'LOW'),
        entityResolutionOutcome: routedEntityResolution?.outcome ?? 'NOT_REQUIRED',
        entityConfidenceBand: routedEntityResolution?.confidenceBand ?? null,
        entityReasonCodes: routedEntityResolution?.reasonCodes ?? [],
        language: routingDecision.language,
        languageContractVersion: normalizedRoutingMessage.contractVersion,
        normalizedMessageHash: createHash('sha256').update(normalizedRoutingMessage.normalized).digest('hex').slice(0, 16),
        retrievalMode: routingDecision.stage === 'LOCAL_CLASSIFIER' || routingDecision.stage === 'MODEL_CLASSIFIER' || routingDecision.stage === 'CLARIFICATION' ? 'HYBRID_LOCAL' : 'DETERMINISTIC',
        retrievalPath: routingDecision.candidates[0]?.retrievalPath ?? 'DETERMINISTIC',
        routingCalibrationVersion: routingDecision.candidates[0]?.calibrationVersion ?? null,
        routingRawScore: routingDecision.candidates[0]?.rawConfidence ?? null,
        classifierMode: controls.constrainedClassifierEnabled ? 'CONSTRAINED_LOCAL' : 'DISABLED',
        operationSemanticVersion: routingDecision.requiresClarification ? null : operationDefinition.semantic.semanticVersion,
        operationSemanticIndexVersion: askOperationSemanticIndexVersion(routingDecision.language),
        candidateOperationIds: routingDecision.candidates.map((candidate) => candidate.operationId),
        candidateReasonCodes: routingDecision.candidates.flatMap((candidate) => candidate.reasonCodes ?? []),
        fastPathRuleId: routingDecision.fastPathLineage?.ruleId ?? null,
        fastPathRuleVersion: routingDecision.fastPathLineage?.version ?? null,
        fastPathRuleStatus: routingDecision.fastPathLineage?.status ?? null,
        skillRoutingOutcome: skillRoutingDecision.outcome,
        skillRoutingReasonCode: stableSkillRoutingReasonCode(skillRoutingDecision.outcome),
        skillRoutingPath: skillRoutingDecision.path,
        semanticIndexVersion: skillRoutingDecision.semanticIndexVersion,
        skillCandidateIds: skillRoutingDecision.skillCandidates.map((candidate) => candidate.skillId),
      }),
    },
  });
  if (followUp.sourceExecutionId) {
    await prisma.askExecutionEvent.create({
      data: { executionId: execution.id, eventType: 'FOLLOW_UP_RESOLVED', metadataJson: asInputJson({ sourceExecutionId: followUp.sourceExecutionId, forcedOperation: shouldForceOperation }) },
    });
  }
  const startedAt = Date.now();
  let stageMark = startedAt;
  let lastStageCompleted: AskTurnStage = 'REQUEST_SETUP';
  askTurnStageDurationSeconds.observe({ stage: 'REQUEST_SETUP', operation: operation.operationId }, (startedAt - requestStartedAt) / 1000);
  // UX-01: records the time since the previous mark under a bounded stage label (no homeowner text is ever a label).
  const markStage = (stage: AskTurnStage, operationId: string) => { const now = Date.now(); askTurnStageDurationSeconds.observe({ stage, operation: operationId }, (now - stageMark) / 1000); stageMark = now; lastStageCompleted = stage; };
  // A clarification-in-progress execution hasn't actually resolved to
  // `operation` yet — that's just the routing cascade's placeholder/best
  // guess among ambiguous candidates. Recording its family here would
  // mislabel a genuinely ambiguous turn as belonging to whatever family
  // the placeholder happens to carry (typically GENERAL_HOME_GUIDANCE),
  // undercounting true CLARIFICATION volume in analytics.
  const storedIntentFamily = routingDecision.requiresClarification ? 'CLARIFICATION' : operation.family;
  await prisma.askExecution.update({
    where: { id: execution.id },
    data: {
      skillId: selectedSkillBinding?.skill.id ?? null,
      skillVersion: selectedSkillBinding?.skill.version ?? null,
      skillDomain: selectedSkillBinding?.skill.domain ?? null,
      skillBindingJson: selectedSkillBinding ? asInputJson(selectedSkillBinding) : undefined,
      operationId: operation.operationId,
      operationVersion: operation.version,
      intentFamily: storedIntentFamily,
      intentConfidence: operation.confidence,
      status: 'RUNNING',
    },
  });
  // External review [P2]: an organically-typed filter refinement (no
  // declared chip -- e.g. typing "only show urgent tasks" after a
  // maintenance list) is resolved server-side via
  // resolveAskFollowUpMessage/followUp.sourceExecutionId, but the call
  // below only ever forwarded input.launchContext -- the CLIENT's own
  // launch context, which carries no sourceExecutionId for a typed
  // message. maintenance.status's handler only loads the stored viewState
  // when launchContext.sourceExecutionId is present, so every organic
  // refinement reset resultId/revision and lost local view state
  // (selection/expansion/pagination) even though the identical refinement
  // via a declared chip already worked (the client sets sourceExecutionId
  // itself for those). Prefer an already-declared sourceExecutionId when
  // present -- for a declared chip, resolveAskFollowUpMessage's pinned
  // lookup found the SAME row by that id, so the two never actually
  // disagree; this only fills the gap for organic follow-ups.
  let effectiveLaunchContext = safetyFirstDecision.stage === 'SAFETY'
    ? undefined
    : (followUp.sourceExecutionId && !input.launchContext?.sourceExecutionId)
      ? { ...(input.launchContext ?? { surface: 'ASK_FOLLOW_UP' }), sourceExecutionId: followUp.sourceExecutionId }
      : input.launchContext;
  // BICC-CTX-002: a follow-up that targets one canonical entity carries it as launch context (only when the client declared none), so the operation resolves it by id.
  effectiveLaunchContext = withFollowUpEntity(effectiveLaunchContext, followUp.launchEntity);
  try {
    const rawExecutedResult = await withAskTimeout(
      routingDecision.requiresClarification
        ? Promise.resolve(routingClarificationResult(
          routingDecision,
          skillRoutingDecision.outcome === 'AMBIGUOUS_SKILL' || skillRoutingDecision.outcome === 'AMBIGUOUS_OPERATION'
            ? 'ASK_SKILL_AMBIGUOUS'
            : 'ASK_ROUTING_AMBIGUOUS',
          routingMessage,
        ))
        : routingDecision.fairHousing ? Promise.resolve(fairHousingResult(routingDecision.fairHousing))
        : routingDecision.buyerGuidance ? Promise.resolve(buyerGuidanceResult(routingDecision.buyerGuidance))
        : routingDecision.attachedDocument ? attachedDocumentResult({ userId, sessionId: session.id, request: routingDecision.attachedDocument, signal: internal.signal })
        : routingDecision.socialTurn ? Promise.resolve(socialTurnResult(routingDecision.socialTurn))
        : withSavedPreferenceUsage(shouldUseSavedPreferences(routingMessage), async () => {
          const opResult = await executeOperation({ userId, sessionId: session.id, executionId: execution.id, message: routingMessage, propertyId: executionPropertyId, operation, launchContext: effectiveLaunchContext, continuationCursor: followUp.continuationCursor, suppliedInput: followUp.suppliedInput, deferSemanticValidation: true }, skillTelemetryTrace);
          const activePrefs = await getActiveAskPreferences(userId, executionPropertyId ?? null).catch(() => []);
          return applySavedPreferencesToResult({
            operationId: operation.operationId,
            routingMessage,
            result: opResult,
            activePreferences: activePrefs,
          }).result;
        }),
      controls.executionTimeoutMs,
      // Only cancellable work observes a stop: a write-capable operation is never raced against it, so committed canonical work finishes and
      // a reload shows its true final state (BICC-TRN-001). A stop before the work starts, or during a read, ends the turn as CANCELLED.
      isWriteCapableOperation(operation.operationId) ? undefined : internal.signal,
    );
    const rawResult = routingDecision.requiresClarification || routingDecision.socialTurn || routingDecision.fairHousing || routingDecision.buyerGuidance || routingDecision.attachedDocument
      ? rawExecutedResult
      : gateUncertifiedCommandPreview({
        operationId: operation.operationId,
        message: routingMessage,
        routedDeterministically: routingDecision.stage === 'DETERMINISTIC' || Boolean(declaredItemActionOperationId),
        operationConfirmedByUser: Boolean(declaredItemActionOperationId)
          || (Boolean(launchCapabilityOperationId) && forcedOperationId === launchCapabilityOperationId && operation.operationId === launchCapabilityOperationId),
        entityResolution: routedEntityResolution,
        result: rawExecutedResult,
      }).result;
    markStage('ROUTE_AND_EXECUTE', operation.operationId);
    // A routing clarification is built here rather than in executeOperation, so it needs the shared finalizer itself (plan §7.4).
    const presentedResult = routingDecision.requiresClarification
      ? await finalizeSuggestedNextActions({
        result: rawResult, executionId: execution.id, userId, sessionId: session.id, propertyId: executionPropertyId ?? null,
        operationId: null, message: routingMessage,
      })
      : rawResult;
    markStage('ACTIONS_FINALIZE', operation.operationId);
    // The semantic layer guards against routing the wrong operation from free
    // text; a declared item action named its operation explicitly, so a
    // competing-operation score must not turn the clicked control into a
    // "which request did you mean?" clarification. Deterministic checks still run.
    const declaredOperationRan = Boolean(declaredItemActionOperationId) && operation.operationId === declaredItemActionOperationId;
    // FR-GATE-3(a): a capability card the homeowner chose names its operation (the card maps to exactly one), so that operation was confirmed by the homeowner, not inferred from text. Without this a card-launched answer
    // would face the relevance check as if routing had guessed it.
    const operationChosenByCard = Boolean(launchCapabilityOperationId) && forcedOperationId === launchCapabilityOperationId && operation.operationId === launchCapabilityOperationId;
    const validation = routingDecision.requiresClarification || routingDecision.socialTurn || routingDecision.fairHousing || routingDecision.buyerGuidance || routingDecision.attachedDocument
      ? null
      : validateAskAnswerTrustPipeline({ question: routingMessage, operationId: operation.operationId, result: presentedResult, propertyId: executionPropertyId, semanticEnabled: controls.semanticResponseValidatorEnabled && !declaredOperationRan, language: routingDecision.language, routedDeterministically: routingDecision.stage === 'DETERMINISTIC' || continuedFromPriorAnswer, operationConfirmedByUser: operationChosenByCard, provisionalRead: routingDecision.stage === 'PROVISIONAL' && operation.operationId === routingDecision.operation.operationId, entityResolution: routingDecision.entityResolution, segmentationCertified, routingAlternatives: routingDecision.stage === 'LOCAL_CLASSIFIER' ? routingDecision.candidates.map((candidate) => ({ operationId: candidate.operationId, confidence: candidate.confidence })) : undefined });
    let result = validation?.result ?? presentedResult;
    // The generic fallback found nothing (or could not match its answer to the question): offer the local router's best candidates instead of a dead end.
    if (isAskUnansweredFallbackResult(operation.operationId, result)) {
      const didYouMean = offerDidYouMean({ operationId: operation.operationId, routingDecision, result, eligibleOperationIds, message: routingMessage });
      askUnansweredRecoveryTotal.inc({ outcome: didYouMean ? 'offered' : 'none' });
      if (didYouMean) {
        result = await finalizeSuggestedNextActions({
          result: didYouMean, executionId: execution.id, userId, sessionId: session.id, propertyId: executionPropertyId ?? null,
          operationId: null, message: routingMessage,
        });
      } else if (executionPropertyId) {
        // Decision 4: no grounded answer and no useful "Did you mean?" - add badged, approved general guidance (not from the home record) when it applies.
        result = withGeneralGuidanceCard(operation.operationId, result, await findApprovedGeneralGuidanceText(routingMessage).catch(() => null));
      }
    }
    markStage('TRUST_VALIDATION', operation.operationId);
    if (validation) recordAskAnswerTrustMetrics(operation.operationId, validation);
    // An attached-file answer is built by the file reader, not by the operation routing fell back to, so that operation's block list does not describe it. Checking it
    // against GROUNDED_GUIDANCE's list turned every file answer (TABLE, EMPTY_STATE, LIMITATION) into FAILED_TERMINAL (browser re-run 2026-12-15).
    if (!routingDecision.attachedDocument) assertSkillResultBlocksAllowed(operation.operationId, result, skillTelemetryTrace);
    // Composition FRD FR-DEC-4: a message the decomposer declined is answered by the single best operation, and the response says which part was not answered.
    // FR-REC-2: a result that already is one of the recovery outcomes (an out-of-domain boundary, a missing record value) is counted under that outcome's own code.
    const recoveredAs = recoveryCodeForReason(result.reasonCode);
    if (recoveredAs) askRecoveryOutcomeTotal.inc({ code: recoveredAs });
    // A typed answer that already applied every part of the message (or a single operation that already covers later clauses, or a confirmation gate before any answer) needs no note.
    const wholeOperationAlreadyCovered = wholeOperationCoversLaterClauses(operation.operationId, splitQuestionClauses(routingMessage));
    if (declinedComposition && !routingDecision.requiresClarification && result.status !== 'NEEDS_CLARIFICATION' && result.status !== 'NEEDS_CONFIRMATION' && !typedAnswerCoversWholeMessage(result) && !wholeOperationAlreadyCovered) {
      result = { ...result, blocks: [...result.blocks, declinedCompositionNote(declinedComposition.reason, declinedComposition.clauseCount)] };
    }
    // Clarification-card contract (support/clarificationContract.ts): a card whose options repeat an action, or that has no stored clarification to be pressed against,
    // is repaired here (free-text question) instead of being shown as buttons that do nothing or fail.
    const clarificationContract = enforceClarificationContract(result);
    if (clarificationContract.violations.length > 0) {
      logger.warn({ executionId: execution.id, operationId: operation.operationId, reasonCode: result.reasonCode, violations: clarificationContract.violations }, '[ASK-CLARIFICATION] card repaired to satisfy the contract');
    }
    result = clarificationContract.result;
    // UND-008: say plainly which interpretation was used so correcting it is easy.
    // BICC-CTX-003: say plainly that earlier context was not carried over, so the person knows to restate what they meant.
    if (followUp.contextReset?.disclosure && (result.status === 'ANSWERED' || result.status === 'READY_WITH_LIMITATIONS' || result.status === 'NEEDS_CLARIFICATION')) {
      result = { ...result, blocks: [...result.blocks, {
        type: 'SUMMARY', id: 'conversation-context-reset-note', title: 'Starting fresh', body: followUp.contextReset.disclosure, tone: 'DEFAULT', actions: [],
      } as AskPresentationBlock] };
    }
    if (assumedInterpretation && (result.status === 'ANSWERED' || result.status === 'READY_WITH_LIMITATIONS')) {
      result = { ...result, blocks: [...result.blocks, {
        type: 'SUMMARY', id: 'assumed-interpretation-note', title: 'How I read your question',
        body: `I wasn't sure what you meant, so I answered this as “${clarificationLabelFor(assumedInterpretation)}”. If you meant something else, tell me in a few different words.`,
        tone: 'DEFAULT', actions: [],
      } as AskPresentationBlock] };
    }
    const completedAt = terminalStatus(result.status) ? new Date() : undefined;
    const saved = await prisma.askExecution.update({
      where: { id: execution.id },
      data: {
        status: result.status,
        reasonCode: result.reasonCode,
        contextVersion: result.contextVersion,
        // Slots (composition FRD §8): typed values only, on the session's own execution, so the next elliptical follow-up can resolve against them.
        parametersJson: (() => {
          const slots = sanitizeSlots({ ...extractSlots(input.message), ...(slotFollowUp?.kind === 'RESOLVED' ? slotFollowUp.slots : {}) });
          const base = result.parameters || Object.keys(slots).length ? { ...(result.parameters ?? {}), ...(Object.keys(slots).length ? { slots } : {}) } : null;
          if (internal.regenerationOfExecutionId) return asInputJson(withRegenerationLink(base, internal.regenerationOfExecutionId));
          return base ? asInputJson(base) : undefined;
        })(),
        // RES-003/MAINT-003: only a bare filter refinement (not entity/
        // pagination/specialist/monitor continuations, which are legitimate
        // separate answers) is marked so the frontend can update the prior
        // card's surface instead of appending a duplicate list.
        // This is a brand-new execution row (execution.resultJson is null
        // at this point), so continuesExecutionId is a fresh assignment
        // from this turn's own follow-up resolution, not a preserved value
        // -- only originalResponse comes from the shared history policy.
        resultJson: asInputJson({ schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: result.blocks, captureRequests: result.captureRequests ?? [], confirmation: result.confirmation ?? null, clarification: result.clarification ?? null, suggestions: result.suggestions, suggestedNextActionsGoverned: result.suggestedNextActionsGoverned === true, suggestedNextActionsStatus: result.suggestedNextActionsStatus, suggestedNextActions: result.suggestedNextActions ?? [], skillHandoff: result.skillHandoff ?? null, ...(result.calculationProvenance ? { calculationProvenance: result.calculationProvenance } : {}), continuesExecutionId: followUp.isFilterRefinement ? followUp.sourceExecutionId : null, originalResponse: preservedExecutionHistory(execution.resultJson, result.blocks).originalResponse }),
        completedAt,
      },
    });
    markStage('PERSIST_BASE', operation.operationId);
    askTurnStageDurationSeconds.observe({ stage: 'DURABLE_BASE_RESULT', operation: operation.operationId }, (Date.now() - startedAt) / 1000);
    // A verified starter or action whose answer completed is a completed outcome (non-repeatable ones then stop being offered; repeatable starters rotate).
    if (suggestionResolution?.kind === 'VERIFIED' && isSettledForCompletion(result) && suggestionResolution.action.entityContext.propertyId) {
      const done = suggestionResolution.action;
      await recordSuggestedActionCompleted(userId, done.entityContext.propertyId!, {
        operationId: done.operationId, outcomeKey: done.outcomeKey, entityType: done.entityContext.entityType, entityId: done.entityContext.entityId,
      }, new Date());
      recordSuggestedActionOutcomeAnalytics({
        userId, resultingExecutionId: execution.id, sourceExecutionId: suggestionResolution.sourceExecutionId, action: done,
        status: result.status, reasonCode: result.reasonCode ?? null,
      });
    }
    if (result.captureRequests?.length) askInlineCapturesTotal.inc({ operation: operation.operationId, outcome: 'PROMPTED' }, result.captureRequests.length);
    await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: result.status, metadataJson: asInputJson({ skillId: selectedSkill?.id ?? null, skillVersion: selectedSkill?.version ?? null, operationId: operation.operationId, operationVersion: operation.version, blockTypes: result.blocks.map((block) => block.type) }) } });
    if (validation) await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: 'ANSWER_TRUST_VALIDATED', metadataJson: asInputJson({ ...validation.trust, semantic: validation.semantic, repaired: validation.repaired, sourceCompletionState: validation.trust.checks.sourceIntegrity }) } });
    await prisma.askExecutionEvent.create({
      data: {
        executionId: execution.id,
        eventType: 'SKILL_EXECUTION_TELEMETRY',
        metadataJson: asInputJson(buildSkillExecutionTelemetry({
          routing: skillRoutingDecision,
          binding: selectedSkillBinding,
          operationId: routingDecision.requiresClarification ? null : operation.operationId,
          operationVersion: routingDecision.requiresClarification ? null : operation.version,
          executionMode: routingDecision.requiresClarification ? 'CLARIFICATION' : operationDefinition.executionMode,
          effectiveRiskPolicy: routingDecision.requiresClarification ? null : selectedSkill?.riskPolicy ?? null,
          resultStatus: result.status,
          errorCode: null,
          totalLatencyMs: Date.now() - startedAt,
          trace: skillTelemetryTrace,
        })),
      },
    });
    askExecutionsTotal.inc({ operation: operation.operationId, status: result.status, generation_mode: generationMode });
    askOperationalOutcomesTotal.inc({
      outcome: classifyAskOperationalOutcome({
        modelPlanned: latencyFlags.modelPlanned,
        attachedDocument: Boolean(routingDecision.attachedDocument),
        routingStage: routingDecision.stage,
        answerMode: deriveAnswerMode({ status: result.status, operationId: operation.operationId, hasProperty: Boolean(executionPropertyId), reasonCode: result.reasonCode, calculationProvenance: result.calculationProvenance ?? null }),
      }),
      status: result.status,
    });
    if (lifecycleStarted) void lifecycleStarted.then(() => recordAskCapabilityLifecycle(execution.id, 'RESULT'));
    if (handoffAttribution) {
      const launchedOutcome = classifyLaunchedOutcome(handoffAttribution, operation.operationId, result.status);
      if (launchedOutcome) recordHandoffOutcome(launchedOutcome, handoffAttribution);
    }
    askExecutionDurationSeconds.observe({ operation: operation.operationId, generation_mode: generationMode }, (Date.now() - startedAt) / 1000);
    markStage('POST_PERSIST_EVENTS', operation.operationId);
    // UX-01 / plan 7A: the property label read only needs the property id (access was already verified at the top of this turn), so it runs
    // alongside inline extraction instead of before it. Nothing durable depends on it; it is awaited before the response is mapped.
    const propertySummaryStartedAt = Date.now();
    const resolvedPropertyPromise = propertySummary(executionPropertyId).then((summary) => {
      // The real cost of the read: the PROPERTY_SUMMARY stage below is only the wait left over after inline extraction finished.
      askTurnStageDurationSeconds.observe({ stage: 'PROPERTY_SUMMARY_READ', operation: operation.operationId }, (Date.now() - propertySummaryStartedAt) / 1000);
      return summary;
    });
    resolvedPropertyPromise.catch(() => undefined);
    // Ask Cozy Stage 3, Phase 3 (implementation plan §9's extraction-trigger
    // call site; FRD §10 Turn Processing Contract steps 7-8). Independent of
    // the routed answer above (FRD §10: "Steps 6 and 8 are independent --
    // routing succeeding or failing does not gate extraction"). Code review
    // finding (2026-09-13): this previously also skipped extraction whenever
    // routing needed clarification or the routed operation itself returned
    // NEEDS_CONFIRMATION -- an invented UX simplification, not something the
    // FRD asked for, and it silently discarded an independent home fact
    // stated in the same message as an ambiguous or confirmation-requiring
    // command (e.g. "Turn on the AC, and I replaced the roof last summer for
    // $14,500" would lose the roof fact entirely). childExecutions already
    // supports multiple simultaneous confirmation cards in one turn by
    // design (bounded to 3) -- there is no real stacking conflict to avoid.
    // The only remaining gate is executionPropertyId, since extraction needs
    // a property to write facts/events to.
    let childExecutionResponses: AskExecutionResponse[] = [];
    // Consolidated plan 3B: set when extraction filled this turn's routed event form instead of proposing the same event a second time.
    let reconciledParent: typeof saved | null = null;
    if (executionPropertyId) {
      try {
        const capturedChildren = await runConversationalCaptureForTurn({
          userId,
          sessionId: session.id,
          propertyId: executionPropertyId,
          parentExecutionId: execution.id,
          message: input.message,
          contextVersion: result.contextVersion ?? saved.contextVersion,
          skipDueToRoutedCapture: operationDefinition.safetyClass === 'MATERIAL_DECISION' && result.status === 'COMPLETED',
          // A stopped request skips the optional extraction model call (BICC-TRN-001); routing never suppresses it (FRD §10).
          stopped: Boolean(internal.signal?.aborted),
          onRoutedCaptureReconciled: (parent) => { reconciledParent = parent; },
        });
        const childProperty = await resolvedPropertyPromise;
        childExecutionResponses = capturedChildren.map((child) => mapPersistedExecution(child, childProperty));
      } catch (error) {
        logger.warn({ error, executionId: execution.id }, "[ask-conversational-capture] failed to attach captured children to this turn's response");
      }
    }
    markStage('INLINE_EXTRACTION', operation.operationId);
    const resolvedProperty = await resolvedPropertyPromise;
    markStage('PROPERTY_SUMMARY', operation.operationId);
    askTurnStageDurationSeconds.observe({ stage: 'TURN_TOTAL', operation: operation.operationId }, (Date.now() - startedAt) / 1000);
    askTurnStageDurationSeconds.observe({ stage: 'REQUEST_TOTAL', operation: operation.operationId }, (Date.now() - requestStartedAt) / 1000);
    askTurnLatencyByClassSeconds.observe({ latency_class: classifyLatency({ confirmation: Boolean(result.confirmation), attachment: Boolean(input.launchContext?.documentId), modelPlanned: latencyFlags.modelPlanned }) }, (Date.now() - requestStartedAt) / 1000);
    return mapPersistedExecution(reconciledParent ?? saved, resolvedProperty, childExecutionResponses);
  } catch (caught) {
    const failureStatus = askFailureStatus(caught);
    const retryable = failureStatus === 'FAILED_RETRYABLE';
    const errorCode = caught instanceof Error ? caught.name : 'ASK_EXECUTION_FAILED';
    logger.warn({
      err: caught,
      executionId: execution.id,
      operationId: operation.operationId,
      propertyId: executionPropertyId,
      elapsedMs: Date.now() - startedAt,
      failureStatus,
    }, '[ask] execution failed');
    const saved = await prisma.askExecution.update({
      where: { id: execution.id },
      data: {
        status: failureStatus,
        errorCode,
        completedAt: failureStatus === 'FAILED_TERMINAL' || failureStatus === 'CANCELLED' ? new Date() : null,
        resultJson: asInputJson({
          schemaVersion: ASK_RESPONSE_SCHEMA_VERSION,
          blocks: askFailureBlocks(caught, retryable),
          captureRequests: [], confirmation: null, clarification: null,
          suggestions: [],
          ...preservedExecutionHistory(execution.resultJson, askFailureBlocks(caught, retryable)),
        }),
      },
    });
    await prisma.askExecutionEvent.create({ data: { executionId: execution.id, eventType: failureStatus, metadataJson: asInputJson({ skillId: selectedSkill?.id ?? null, skillVersion: selectedSkill?.version ?? null, operationId: operation.operationId, operationVersion: operation.version }) } });
    await prisma.askExecutionEvent.create({
      data: {
        executionId: execution.id,
        eventType: 'SKILL_EXECUTION_TELEMETRY',
        metadataJson: asInputJson(buildSkillExecutionTelemetry({
          routing: skillRoutingDecision,
          binding: selectedSkillBinding,
          operationId: routingDecision.requiresClarification ? null : operation.operationId,
          operationVersion: routingDecision.requiresClarification ? null : operation.version,
          executionMode: routingDecision.requiresClarification ? 'CLARIFICATION' : operationDefinition.executionMode,
          effectiveRiskPolicy: routingDecision.requiresClarification ? null : selectedSkill?.riskPolicy ?? null,
          resultStatus: failureStatus,
          errorCode,
          totalLatencyMs: Date.now() - startedAt,
          trace: skillTelemetryTrace,
        })),
      },
    });
    askExecutionsTotal.inc({ operation: operation.operationId, status: failureStatus, generation_mode: generationMode });
    askOperationalOutcomesTotal.inc({ outcome: classifyAskOperationalOutcome({ modelPlanned: latencyFlags.modelPlanned, attachedDocument: Boolean(routingDecision.attachedDocument), routingStage: routingDecision.stage }), status: failureStatus });
    askExecutionDurationSeconds.observe({ operation: operation.operationId, generation_mode: generationMode }, (Date.now() - startedAt) / 1000);
    askTurnStageDurationSeconds.observe({ stage: 'FAILED_REQUEST_TOTAL', operation: operation.operationId }, (Date.now() - requestStartedAt) / 1000);
    askTurnFailuresTotal.inc({ after_stage: lastStageCompleted, timeout: errorCode === 'AskExecutionTimeoutError' ? 'true' : 'false' });
    return mapPersistedExecution(saved, await propertySummary(executionPropertyId));
  }
}
