// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { ASK_MUTATION_IMPACT_REGISTRY, impactedReadOperationIds } from '../governance/askMutationImpactRegistry';
import { markExecutionsStale, recordReconciliationOutcome, staleMarkerFor, withoutStaleMarker } from '../support/askReconciliation';
import { AskExecution, AskExecutionStatus, HouseholdRole } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { ASK_RESPONSE_SCHEMA_VERSION, MAX_ASK_CHILD_EXECUTIONS, AskPresentationBlockSchema, type AskExecutionResponse, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { readAskOperationalControls } from '../../../config/askOperationalControls';
import { askInlineCapturesTotal, askSuggestedActionsProducerFailuresTotal, askTurnStageDurationSeconds, askRemoteGenerationTotal, askSkillAdapterExecutionDurationSeconds, askSkillAdapterExecutionsTotal, askSkillAdapterResolutionDurationSeconds, askSkillCanonicalOperationDurationSeconds, askSkillExecutionDurationSeconds, askSkillExecutionsTotal, askSkillHandoffsTotal } from '../../../lib/metrics';
import { type PropertyAccess } from '../../propertyAccess.service';
import { composeSkillContext } from '../../skills/context/skillContextComposer';
import { skillContextProviderKey } from '../../skills/context/skillContextProviderRegistry';
import { PROPERTY_JOURNEY_CONTEXT_PROVIDER } from '../../skills/context/propertyJourneyContext.contract';
import type { ComposedSkillContext } from '../../skills/context/skillContext.contract';
import { evaluateAskAudienceApplicability, getAskAudiencePolicy, type AskAudienceApplicabilityDecision } from '../askAudiencePolicy';
import { ASK_OPERATION_DEFINITIONS, REMOTE_GENERATION_OPTIONAL_OPERATIONS, getAskOperationDefinition, type AskOperationId, type AskOperationResolution, type AskOperationResult } from '../askOperationRegistry';
import { capabilityInvoke, needsPropertyResult, operationalUnavailableResult, permissionRequiredResult, skillRuntimeUnavailableReason, type CapabilityInvocationDependencies } from '../capabilityHandlerRegistry';
import type { CapabilityInvocationEnvelope } from '../capabilityInvocation.contract';
import { buildAskNextActionsBlock } from '../askNextActions';
import { withinBudget } from '../support/withinBudget';
import { withTurnHomeFeed } from '../../turnHomeFeed';
import { asInputJson, audienceApplicabilityResult, audienceTelemetryFor, ensurePropertyAccess, expireIfSkillBindingChanged, journeyContextFrom, mapPersistedExecution, preservedExecutionHistory, propertySummary, recordAskAnswerTrustMetrics, terminalStatus } from '../askHandlerSupport';
import { getAskDomainCommandByOperation } from '../askDomainCommandRegistry';
import { finalizeSuggestedNextActions } from '../suggestedActions/finalizeSuggestedNextActions';
import { loadCompletedSuggestedActionKeyHashes, loadRecentCompletedTurns } from '../suggestedActions/suggestedNextActionHistory';
import { getSkillForOperation, resolveEffectiveSkillOperationPolicy } from '../../skills/skillRegistry';
import { ASK_OPERATION_CAPABILITY } from '../../intelligence/capabilitySkillGuidanceBridge.registry';
import { getSkillAdapter } from '../../skills/adapters/skillAdapterRegistry';
import { type SkillExecutionTimingTrace } from '../../skills/skillExecutionTelemetry';
import { resolveSkillHandoffSuggestion, SKILL_HANDOFF_DEFINITIONS } from '../../skills/skillHandoff';
import { applyAskAudiencePresentation } from '../askAudiencePresentation';
import { withAlsoAnswerAction } from '../support/alsoAnswer';
import { withWayForward } from '../support/wayForward';
import { validateAskAnswerTrustPipeline } from '../askAnswerTrustValidator';
import { attachAskAuthoritativeSourceEvidence, includeAskContextSourceEvidence } from '../askAnswerTrustPolicy';
import type { AskAuthoritativeSourceEvidence } from '../askTrust.contract';

function attachJourneyContext(
  result: AskOperationResult,
  composedContext: ComposedSkillContext | null,
  audienceDecision?: AskAudienceApplicabilityDecision | null,
): AskOperationResult {
  const journeyContext = journeyContextFrom(composedContext);
  if (!journeyContext && !audienceDecision) return result;
  return {
    ...result,
    parameters: {
      ...(result.parameters ?? {}),
      ...(journeyContext ? {
        journeyContext: {
          ownershipState: journeyContext.ownershipState,
          operatingMode: journeyContext.operatingMode,
          entryPath: journeyContext.entryPath,
          propertyOrigin: journeyContext.propertyOrigin,
          contextVersion: journeyContext.contextVersion,
          capturedAt: journeyContext.capturedAt,
        },
      } : {}),
      ...(audienceDecision ? {
        audienceApplicability: {
          outcome: audienceDecision.outcome,
          reasonCode: audienceDecision.reasonCode,
          policyVersion: audienceDecision.policyVersion,
          operatingMode: audienceDecision.operatingMode,
        },
      } : {}),
    },
  };
}

function buildCapabilityInvocationEnvelope(
  input: { userId: string; sessionId: string; executionId: string; message: string; propertyId?: string | null; launchContext?: CreateAskExecutionRequest['launchContext']; continuationCursor?: string | null; suppliedInput?: Record<string, unknown> | null },
): CapabilityInvocationEnvelope {
  return {
    userId: input.userId,
    propertyId: input.propertyId ?? undefined,
    sessionId: input.sessionId,
    executionId: input.executionId,
    message: input.message,
    launchContext: input.launchContext,
    continuationCursor: input.continuationCursor ?? undefined,
    suppliedInput: input.suppliedInput ?? undefined,
  };
}

async function dispatchOperationAdapterResult(
  input: { userId: string; sessionId: string; executionId: string; message: string; propertyId?: string | null; operation: AskOperationResolution; launchContext?: CreateAskExecutionRequest['launchContext']; continuationCursor?: string | null; suppliedInput?: Record<string, unknown> | null },
  composedContext: Awaited<ReturnType<typeof composeSkillContext>> | null,
  trace?: SkillExecutionTimingTrace,
  propertyAccess?: PropertyAccess | null,
  depsOverrides?: Partial<Pick<CapabilityInvocationDependencies, 'semanticProvider' | 'semanticProviderPolicy' | 'semanticEvaluationMode'>>,
): Promise<AskOperationResult> {
  const deps: CapabilityInvocationDependencies = { composedContext, trace, propertyAccess, ...depsOverrides };
  return capabilityInvoke(input.operation.operationId, buildCapabilityInvocationEnvelope(input), deps);
}

function canonicalAdapterSourceEvidence(
  operationId: AskOperationId,
  composedContext: ComposedSkillContext | null,
  observedAt = new Date().toISOString(),
): AskAuthoritativeSourceEvidence[] {
  const adapter: AskAuthoritativeSourceEvidence = {
    sourceId: getAskOperationDefinition(operationId).adapterKey,
    operationId,
    status: 'COMPLETE',
    scope: 'FULL',
    freshness: 'CURRENT',
    observedAt,
  };
  const providers = (composedContext?.entries ?? [])
    .filter(includeAskContextSourceEvidence)
    .map((entry): AskAuthoritativeSourceEvidence => {
      const complete = entry.status === 'AVAILABLE';
      const unavailable = ['UNAVAILABLE', 'UNAUTHORIZED', 'TIMED_OUT', 'BUDGET_EXCEEDED'].includes(entry.status);
      return {
        sourceId: entry.provenance
          ? `${entry.provenance.providerId}@${entry.provenance.providerVersion}`
          : entry.key,
        operationId,
        status: complete ? 'COMPLETE' : unavailable ? 'UNAVAILABLE' : 'PARTIAL',
        scope: complete ? 'FULL' : 'LIMITED',
        freshness: complete
          ? 'CURRENT'
          : entry.status === 'STALE' ? 'STALE' : 'UNKNOWN',
        observedAt: entry.provenance?.observedAt ?? observedAt,
      };
    });
  return [adapter, ...providers];
}

async function dispatchOperationAdapter(
  input: { userId: string; sessionId: string; executionId: string; message: string; propertyId?: string | null; operation: AskOperationResolution; launchContext?: CreateAskExecutionRequest['launchContext']; continuationCursor?: string | null; suppliedInput?: Record<string, unknown> | null },
  composedContext: ComposedSkillContext | null,
  trace?: SkillExecutionTimingTrace,
  propertyAccess?: PropertyAccess | null,
  depsOverrides?: Partial<Pick<CapabilityInvocationDependencies, 'semanticProvider' | 'semanticProviderPolicy' | 'semanticEvaluationMode'>>,
): Promise<AskOperationResult> {
  const result = await dispatchOperationAdapterResult(input, composedContext, trace, propertyAccess, depsOverrides);
  return attachAskAuthoritativeSourceEvidence(
    result,
    canonicalAdapterSourceEvidence(input.operation.operationId, composedContext),
  );
}

/**
 * Single resolution point for the optional cross-Skill follow-up card, shared by the read path
 * (finalize below) and the confirm path (askConfirm.ts) so a COMPLETED write result gets the same
 * governed handoff as an ANSWERED read. Metadata only -- never invokes the target.
 */
export function resolveAskSkillHandoff(input: {
  operationId: AskOperationId;
  result: AskOperationResult;
  propertyId?: string | null;
  launchContext?: CreateAskExecutionRequest['launchContext'];
  parameters?: Readonly<Record<string, unknown>>;
  /** Operations completed earlier in this session; a handoff whose target is one of them is not repeated. */
  recentCompletedOperationIds?: ReadonlySet<string>;
}) {
  const { result, launchContext } = input;
  // Never suggest a target the user just finished, or one the "What comes next" capability list in this
  // same response already recommends -- two cards pointing at the same place is noise (handoff audit).
  const recommendedCapabilityIds = new Set<string>();
  for (const block of result.blocks) {
    if (block.type === 'CAPABILITY_LIST') for (const capability of block.capabilities) recommendedCapabilityIds.add(capability.id);
  }
  const excludeTargetOperationIds = new Set<string>();
  for (const definition of SKILL_HANDOFF_DEFINITIONS) {
    if (definition.sourceOperationId !== input.operationId) continue;
    const capabilityId = ASK_OPERATION_CAPABILITY[definition.targetOperationId];
    if (input.recentCompletedOperationIds?.has(definition.targetOperationId) || (capabilityId && recommendedCapabilityIds.has(capabilityId))) {
      excludeTargetOperationIds.add(definition.targetOperationId);
    }
  }
  const controls = readAskOperationalControls();
  const skillHandoff = resolveSkillHandoffSuggestion({
    sourceOperationId: input.operationId,
    result,
    consumer: 'ASK',
    controls: {
      consumerEnabled: controls.consumerEnabled,
      domainEnabled: controls.domainEnabled,
      skillEnabled: controls.skillEnabled,
      operationEnabled: controls.operationEnabled,
      adapterEnabled: controls.adapterEnabled,
      contextProviderEnabled: controls.contextProviderEnabled,
    },
    parameters: input.parameters,
    excludeTargetOperationIds,
    continuity: {
      propertyId: input.propertyId ?? null,
      sourceEntityType: launchContext?.entityType ?? null,
      sourceEntityId: launchContext?.entityId ?? null,
      sourceHomeActionId: launchContext?.actionId ?? null,
      decisionThreadId: typeof result.parameters?.decisionThreadId === 'string' ? result.parameters.decisionThreadId : launchContext?.decisionThreadId ?? (launchContext?.entityType === 'DECISION_THREAD' ? launchContext.entityId ?? null : null),
      workItemId: typeof result.parameters?.operationalWorkItemId === 'string' ? result.parameters.operationalWorkItemId : launchContext?.workItemId ?? null,
      journeyId: launchContext?.journeyId ?? null,
      contextVersion: result.contextVersion ?? launchContext?.contextVersion ?? null,
      returnDestination: launchContext?.returnTo ?? null,
    },
  });
  const skill = getSkillForOperation(input.operationId);
  if (skill && skillHandoff) {
    askSkillHandoffsTotal.inc({ source_skill: skill.id, target_skill: skillHandoff.suggestedNextSkillId, outcome: 'SUGGESTED' });
  }
  return skillHandoff;
}

export async function executeOperationCore(
  input: { userId: string; sessionId: string; executionId: string; message: string; propertyId?: string | null; operation: AskOperationResolution; launchContext?: CreateAskExecutionRequest['launchContext']; continuationCursor?: string | null; suppliedInput?: Record<string, unknown> | null },
  trace?: SkillExecutionTimingTrace,
  depsOverrides?: Partial<Pick<CapabilityInvocationDependencies, 'semanticProvider' | 'semanticProviderPolicy' | 'semanticEvaluationMode'>>,
): Promise<AskOperationResult> {
  const controls = readAskOperationalControls();
  const definition = getAskOperationDefinition(input.operation.operationId);
  const skill = getSkillForOperation(input.operation.operationId);
  const audiencePolicy = skill
    ? getAskAudiencePolicy(input.operation.operationId, definition.version)
    : undefined;
  if (!controls.askEnabled) return operationalUnavailableResult('ASK_DISABLED');
  if (!controls.operationEnabled(input.operation.operationId)) return operationalUnavailableResult('OPERATION_DISABLED');
  const skillUnavailableReason = skillRuntimeUnavailableReason(input.operation.operationId, controls);
  if (skillUnavailableReason) return operationalUnavailableResult(skillUnavailableReason);
  const effectivePolicy = skill ? resolveEffectiveSkillOperationPolicy(skill.id, input.operation.operationId, 'ASK') : null;
  if (definition.executionMode === 'REMOTE_GENERATION' && !controls.remoteGenerationEnabled && !REMOTE_GENERATION_OPTIONAL_OPERATIONS.has(input.operation.operationId)) {
    askRemoteGenerationTotal.inc({ outcome: 'disabled' });
    return operationalUnavailableResult('REMOTE_GENERATION_DISABLED');
  }
  if (input.operation.requiresProperty && !input.propertyId) return needsPropertyResult(input.userId);
  const authorizationFloor = effectivePolicy?.authorizationFloor ?? definition.propertyRoleFloor;
  let householdRole: HouseholdRole | null = null;
  let propertyAccess: PropertyAccess | null = null;
  if (input.propertyId && authorizationFloor) {
    const access = await ensurePropertyAccess(input.userId, input.propertyId);
    propertyAccess = access;
    householdRole = access.role;
    if (trace) {
      trace.audience = audienceTelemetryFor({
        propertyAccess: access,
        audiencePolicyEnabled: controls.audiencePolicyEnabled,
      });
    }
    const rank = { VIEWER: 1, CONTRIBUTOR: 2, OWNER: 3 } as const;
    if (rank[access.role] < rank[authorizationFloor]) {
      return permissionRequiredResult(authorizationFloor);
    }
  }
  let composedContext: Awaited<ReturnType<typeof composeSkillContext>> | null = null;
  let audienceDecision: AskAudienceApplicabilityDecision | null = null;
  if (skill && input.propertyId) {
    const contextStartedAt = process.hrtime.bigint();
    composedContext = await composeSkillContext({
      skill,
      operationId: input.operation.operationId,
      userId: input.userId,
      propertyId: input.propertyId,
    }, { providerEnabled: controls.contextProviderEnabled });
    if (trace) {
      trace.contextCompositionLatencyMs = Number(process.hrtime.bigint() - contextStartedAt) / 1_000_000;
      trace.context = composedContext;
      const journeyEntry = composedContext.entries.find(
        (entry) => entry.key === skillContextProviderKey(PROPERTY_JOURNEY_CONTEXT_PROVIDER),
      );
      trace.audience = audienceTelemetryFor({
        propertyAccess,
        journeyContext: journeyContextFrom(composedContext),
        audiencePolicyEnabled: controls.audiencePolicyEnabled,
        journeyContextStatus: journeyEntry?.status ?? 'NOT_APPLICABLE',
      });
    }
    if (composedContext.status === 'BLOCKED') {
      const requiredFailure = composedContext.entries.find((entry) => entry.required && entry.status !== 'AVAILABLE');
      const permissionFailure = requiredFailure?.status === 'UNAUTHORIZED';
      const budgetFailure = requiredFailure?.status === 'BUDGET_EXCEEDED';
      return {
        status: permissionFailure ? 'BLOCKED' : 'UNAVAILABLE',
        reasonCode: permissionFailure
          ? 'ASK_PERMISSION_REQUIRED'
          : budgetFailure ? 'ASK_CONTEXT_BUDGET_EXCEEDED' : 'ASK_CONTEXT_PROVIDER_UNAVAILABLE',
        blocks: [{
          type: 'SUMMARY',
          id: 'ask-required-context-unavailable',
          title: permissionFailure ? 'Permission is required' : 'Required home context is temporarily unavailable',
          body: permissionFailure
            ? 'The required property context is unavailable for your current household role. No home record was changed.'
            : 'Ask could not load a required, bounded source of home context. No home record was changed; try again shortly.',
          tone: 'CAUTION',
          actions: [],
        }],
        suggestions: [],
      };
    }
    if (!audiencePolicy || !householdRole) return operationalUnavailableResult('ASK_SKILL_POLICY_MISMATCH');
    audienceDecision = evaluateAskAudienceApplicability({
      policy: audiencePolicy,
      accountRole: 'HOMEOWNER',
      householdRole,
      operatingMode: controls.audiencePolicyEnabled
        ? journeyContextFrom(composedContext)?.operatingMode ?? 'UNKNOWN'
        : 'UNKNOWN',
      ownershipState: journeyContextFrom(composedContext)?.ownershipState,
      purpose: 'EXECUTION',
    });
    if (trace?.audience) {
      trace.audience.audienceApplicabilityOutcome = audienceDecision.outcome;
      trace.audience.audiencePolicyVersion = audienceDecision.policyVersion;
    }
    if (!audienceDecision.allowed) {
      return audienceApplicabilityResult(
        audienceDecision,
        controls.audiencePolicyEnabled ? input.propertyId : null,
        householdRole,
        audiencePolicy.eligibleOperatingModes,
      );
    }
  }
  if (!skill) return dispatchOperationAdapter(input, composedContext, trace, propertyAccess, depsOverrides);
  const adapterResolutionStartedAt = process.hrtime.bigint();
  const adapterReference = skill.allowedAdapters.find((candidate) => candidate.id === definition.adapterKey)!;
  const adapter = getSkillAdapter(adapterReference.id, adapterReference.version)!;
  if (trace) trace.adapterResolutionLatencyMs = Number(process.hrtime.bigint() - adapterResolutionStartedAt) / 1_000_000;
  askSkillAdapterResolutionDurationSeconds.observe(
    { skill: skill.id, operation: input.operation.operationId, status: adapter ? 'resolved' : 'unavailable' },
    Number(process.hrtime.bigint() - adapterResolutionStartedAt) / 1_000_000_000,
  );
  const adapterStartedAt = process.hrtime.bigint();
  const canonicalStartedAt = process.hrtime.bigint();
  let canonicalStatus = 'threw';
  try {
    const canonicalResult = await dispatchOperationAdapter(input, composedContext, trace, propertyAccess, depsOverrides);
    const presentedResult = householdRole
      ? applyAskAudiencePresentation({
        result: canonicalResult,
        operationId: input.operation.operationId,
        householdRole,
        journeyContext: journeyContextFrom(composedContext),
        propertyId: input.propertyId,
        lifecycleFramingEnabled: controls.audiencePresentationEnabled
          && audiencePolicy?.journeyPresentation !== 'NEUTRAL',
      })
      : canonicalResult;
    const result = attachJourneyContext(
      presentedResult,
      composedContext,
      audienceDecision,
    );
    canonicalStatus = result.status;
    askSkillAdapterExecutionsTotal.inc({ adapter: adapter.id, adapter_version: adapter.version, operation: input.operation.operationId, status: result.status });
    return result;
  } catch (error) {
    askSkillAdapterExecutionsTotal.inc({ adapter: adapter.id, adapter_version: adapter.version, operation: input.operation.operationId, status: 'THREW' });
    throw error;
  } finally {
    if (trace) trace.canonicalOperationLatencyMs = Number(process.hrtime.bigint() - canonicalStartedAt) / 1_000_000;
    askSkillCanonicalOperationDurationSeconds.observe(
      { skill: skill.id, operation: input.operation.operationId, status: canonicalStatus },
      Number(process.hrtime.bigint() - canonicalStartedAt) / 1_000_000_000,
    );
    askSkillAdapterExecutionDurationSeconds.observe(
      { adapter: adapter.id, adapter_version: adapter.version, operation: input.operation.operationId },
      Number(process.hrtime.bigint() - adapterStartedAt) / 1_000_000_000,
    );
  }
}

// ASK_OPERATION_CAPABILITY / ASK_CAPABILITY_UNIQUE_OPERATION now come from
// ./intelligence/capabilitySkillGuidanceBridge.registry.ts (Home Intelligence
// Functional Completeness FRD Phase 0) — same computed values, single-sourced
// and validated at startup instead of an untyped inline map.

/** How long a finished answer waits for its optional "what comes next" cards. */
const ASK_NEXT_ACTIONS_BUDGET_MS = 1_500;

export async function executeOperation(input: { userId: string; sessionId: string; executionId: string; message: string; propertyId?: string | null; operation: AskOperationResolution; launchContext?: CreateAskExecutionRequest['launchContext']; continuationCursor?: string | null; suppliedInput?: Record<string, unknown> | null; deferSemanticValidation?: boolean }, trace?: SkillExecutionTimingTrace): Promise<AskOperationResult> {
  // The answer, its next-step cards and its urgent-work chip read one Home feed between them.
  return withTurnHomeFeed(() => executeOperationInTurn(input, trace));
}

async function executeOperationInTurn(input: Parameters<typeof executeOperation>[0], trace?: SkillExecutionTimingTrace): Promise<AskOperationResult> {
  const skill = getSkillForOperation(input.operation.operationId);
  const skillStartedAt = skill ? Date.now() : null;
  let coreResult: AskOperationResult;
  try {
    coreResult = await executeOperationCore(input, trace);
  } catch (error) {
    if (skill && skillStartedAt != null) {
      askSkillExecutionsTotal.inc({ skill: skill.id, skill_version: skill.version, operation: input.operation.operationId, status: 'THREW' });
      askSkillExecutionDurationSeconds.observe(
        { skill: skill.id, skill_version: skill.version, operation: input.operation.operationId },
        (Date.now() - skillStartedAt) / 1000,
      );
    }
    throw error;
  }
  if (skill && skillStartedAt != null) {
    askSkillExecutionsTotal.inc({ skill: skill.id, skill_version: skill.version, operation: input.operation.operationId, status: coreResult.status });
    askSkillExecutionDurationSeconds.observe(
      { skill: skill.id, skill_version: skill.version, operation: input.operation.operationId },
      (Date.now() - skillStartedAt) / 1000,
    );
  }
  const result: AskOperationResult = coreResult.status === 'NEEDS_ENTITY'
    ? {
      ...coreResult,
      reasonCode: 'ASK_ENTITY_REQUIRED',
      parameters: { ...(coreResult.parameters ?? {}), requirementReasonCode: coreResult.reasonCode ?? null },
    }
    : coreResult.status === 'OUT_OF_SCOPE'
      ? {
        ...coreResult,
        reasonCode: 'ASK_OPERATION_UNSUPPORTED',
        parameters: { ...(coreResult.parameters ?? {}), requirementReasonCode: coreResult.reasonCode ?? null },
      }
      : coreResult;
  // Ask Cozy Stage 3, Phase 4 (implementation plan §10; FRD §27:
  // "Suppression: existing capabilitySuppressionPolicy.ts... plus existing
  // askSuggestionPolicy.ts repeat-filter -- both apply, they suppress
  // different things"). Hoisted above `finalize` (previously computed only
  // inside it, for the string-suggestion repeat-filter alone) so the same
  // one query also feeds the next-actions block below: a capability whose
  // owning operation was one of this session's own last 5 completed turns
  // is excluded from next-action suggestions, the session-recency
  // counterpart to `capabilitySuppressionPolicy.ts`'s own property-wide,
  // 30-day dismissal-cooldown suppression (already applied automatically
  // inside `getCapabilitySuggestions`, `askNextActions.ts`'s one call).
  // Structured capability and typed-action history suppression both use these
  // recent completed turns. Phase 5 removed the former raw-string branch.
  let recentCompletedMessages: string[] = [];
  let recentCompletedCapabilityIds: ReadonlySet<string> = new Set();
  let recentCompletedOperationIds: ReadonlySet<string> = new Set();
  try {
    const recent = await loadRecentCompletedTurns({ sessionId: input.sessionId, userId: input.userId, excludeExecutionId: input.executionId });
    recentCompletedMessages = recent.map((execution) => execution.message);
    recentCompletedOperationIds = new Set(recent.map((execution) => execution.operationId).filter((operationId): operationId is string => Boolean(operationId)));
    recentCompletedCapabilityIds = new Set(
      recent
        .map((execution) => (execution.operationId ? ASK_OPERATION_CAPABILITY[execution.operationId as AskOperationId] : undefined))
        .filter((capabilityId): capabilityId is string => Boolean(capabilityId)),
    );
  } catch {
    // Suggestion continuity is optional and must not block the answer.
  }
  const finalize = async (): Promise<AskOperationResult> => {
    const controls = readAskOperationalControls();
    const skillHandoff = resolveAskSkillHandoff({ operationId: input.operation.operationId, result, propertyId: input.propertyId, launchContext: input.launchContext, recentCompletedOperationIds });
    // Phase 0 measurement: the real suggested-next-action finalization for ordinary answers runs here, inside ROUTE_AND_EXECUTE, so it is timed on its own.
    const finalizeStartedAt = Date.now();
    const suggestionAwareResult = await finalizeSuggestedNextActions({
      // The semantic slice evaluates the whole predicate tree, including
      // compound room/warranty/age questions. Offering one parsed clause again
      // makes the UI imply that part of the question was dropped.
      result: result.parameters?.semanticExecutionReceipt
        ? { ...result, skillHandoff }
        : withAlsoAnswerAction({ ...result, skillHandoff }, input.message, input.operation.operationId), executionId: input.executionId, userId: input.userId, sessionId: input.sessionId,
      propertyId: input.propertyId ?? null, operationId: input.operation.operationId, message: input.message,
      completedSemanticKeyHashes: () => loadCompletedSuggestedActionKeyHashes({ executionId: input.executionId, sessionId: input.sessionId, userId: input.userId }),
      recentCompletedMessages,
    });
    askTurnStageDurationSeconds.observe({ stage: 'SUGGESTION_FINALIZE', operation: input.operation.operationId }, (Date.now() - finalizeStartedAt) / 1000);
    const validation = validateAskAnswerTrustPipeline({
      question: input.message,
      operationId: input.operation.operationId,
      propertyId: input.propertyId,
      result: withWayForward(suggestionAwareResult, input.operation.operationId, input.message),
      semanticEnabled: controls.semanticResponseValidatorEnabled && !input.deferSemanticValidation,
    });
    if (!input.deferSemanticValidation) recordAskAnswerTrustMetrics(input.operation.operationId, validation);
    return validation.result;
  };
  // Ask Cozy Stage 3, Phase 4 (implementation plan §10; FRD §27). Widened
  // from the pre-Phase-4 gate, which additionally required an
  // `ASK_OPERATION_CAPABILITY` entry (excluding GROUNDED_GUIDANCE, which
  // has none) and exactly `ANSWERED`/`COMPLETED` status (excluding
  // sell/hold/rent's own `READY_WITH_LIMITATIONS` common case whenever
  // confidence is not `HIGH`) -- both were Stage 1's two named next-action
  // gaps this phase's acceptance criterion exists to close. The remaining
  // conditions (no outstanding captures, no pending confirmation, no
  // CAPABILITY_LIST block already present) are unchanged.
  if (
    !input.propertyId
    || !['ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS'].includes(result.status)
    || (result.captureRequests?.length ?? 0) > 0
    || result.confirmation
    || result.blocks.some((block) => block.type === 'CAPABILITY_LIST')
  ) return finalize();

  try {
    // The answer is ready by now; optional cards may add to it but must not hold it back. A late build is dropped, never awaited.
    const nextActions = await withinBudget(ASK_NEXT_ACTIONS_BUDGET_MS, buildAskNextActionsBlock({
      propertyId: input.propertyId,
      userId: input.userId,
      operationId: input.operation.operationId,
      message: input.message,
      recentCompletedCapabilityIds,
      launchContext: input.launchContext,
      contextVersion: result.contextVersion ?? null,
    }));
    if (!nextActions) {
      askSuggestedActionsProducerFailuresTotal.inc({ producer: 'ask-next-actions', reason: 'BUDGET' });
      return finalize();
    }
    if (nextActions.block) result.blocks.push(nextActions.block);
    if (nextActions.captureRequests.length) result.captureRequests = nextActions.captureRequests;
  } catch {
    // Optional continuity must never turn a successful primary answer into a failure.
  }
  return finalize();
}

// A refresh re-runs the execution's own question, so it must re-run it in the same FOCUS. This previously
// passed only { surface, sourceExecutionId }, dropping the entity the execution was launched against: a focused
// Home Action answer came back as the unfocused "N Home Actions are ready to review" feed, and every one of the
// ~15 handlers that read launchContext.entityId (replacement guidance, maintenance task, ...) lost its target.
// Only focus is restored. One-shot mutation hints (operationId, documentId, batchDecisions), the stale
// contextVersion, and returnTo are deliberately NOT carried: handlers gate declared add/attach actions on
// surface !== 'ASK_REFRESH' plus operationId, and a refresh must never re-issue those.
const REFRESH_PRESERVED_FOCUS_FIELDS = ['entityType', 'entityId', 'actionId', 'decisionThreadId', 'workItemId', 'journeyId'] as const;

export function refreshLaunchContext(execution: { id: string; launchContextJson?: unknown }): NonNullable<CreateAskExecutionRequest['launchContext']> {
  const stored = execution.launchContextJson && typeof execution.launchContextJson === 'object' && !Array.isArray(execution.launchContextJson)
    ? execution.launchContextJson as Record<string, unknown>
    : {};
  const focus: Record<string, string> = {};
  for (const field of REFRESH_PRESERVED_FOCUS_FIELDS) {
    const value = stored[field];
    if (typeof value === 'string' && value.trim()) focus[field] = value;
  }
  return { ...focus, surface: 'ASK_REFRESH', sourceExecutionId: execution.id };
}

// Creation skips the semantic relevance check when the clicked control declared this execution's operation (a declared item
// action named it explicitly, and its terse prompt, e.g. "Continue this guided journey.", cannot be judged as free text).
// refreshLaunchContext drops operationId on purpose, so a refresh applies the same rule from the stored context.
export function launchDeclaredOperation(execution: { operationId: string | null; launchContextJson?: unknown }): boolean {
  const stored = execution.launchContextJson && typeof execution.launchContextJson === 'object' && !Array.isArray(execution.launchContextJson)
    ? execution.launchContextJson as Record<string, unknown> : {};
  return Boolean(execution.operationId) && stored.operationId === execution.operationId;
}

// A refresh is not a new question: it must never replace an answer the homeowner already has with "which request did you
// mean?", which they did not ask and cannot meaningfully answer on a card they only watched change.
export function refreshWouldDowngradeAnswer(priorStatus: string, refreshed: { status: string; reasonCode?: string | null }, priorReasonCode?: string | null): boolean {
  if (!['ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS'].includes(priorStatus)) return false;
  if (refreshed.status === 'NEEDS_CLARIFICATION' && Boolean(refreshed.reasonCode?.startsWith('ASK_ANSWER_RELEVANCE_'))) return true;
  // Browser run 2026-12-28 (SL-03): "What home actions need attention before listing?" showed 42 Home Actions live; after re-login the refreshed turn read
  // "I'm not sure that answers your question". A refresh that only fails to re-confirm relevance keeps the answer already shown, unless that answer was
  // itself the unverified one.
  return refreshed.reasonCode === 'ASK_ANSWER_UNVERIFIED_NO_ALTERNATIVE' && priorReasonCode !== 'ASK_ANSWER_UNVERIFIED_NO_ALTERNATIVE';
}

export function refreshPresentationIsCompatible(
  result: Pick<AskOperationResult, 'blocks'>,
  history: ReturnType<typeof preservedExecutionHistory>,
): boolean {
  return result.blocks.every((block) => AskPresentationBlockSchema.safeParse(block).success)
    && history.originalResponse.blocks.every((block) => AskPresentationBlockSchema.safeParse(block).success);
}

// Phase 8: callers that must tell a refresh that happened from one that returned the old answer unchanged (an expired binding, a downgrade, a rejected
// presentation, a lost write race) use this; `refreshed` is true only when the new answer was written.
export interface AskDetailedRefresh { response: AskExecutionResponse; refreshed: boolean }

export async function refreshAskExecutionAfterConflict(userId: string, executionId: string): Promise<AskExecutionResponse> {
  return (await refreshAskExecutionDetailed(userId, executionId)).response;
}

export async function refreshAskExecutionDetailed(userId: string, executionId: string): Promise<AskDetailedRefresh> {
  const execution = await prisma.askExecution.findFirst({ where: { id: executionId, userId } });
  if (!execution || !execution.propertyId) {
    const error = new Error('Ask execution not found.');
    (error as Error & { code?: string }).code = 'ASK_EXECUTION_NOT_FOUND';
    throw error;
  }
  await ensurePropertyAccess(userId, execution.propertyId);
  const bindingExpiry = await expireIfSkillBindingChanged(execution);
  if (bindingExpiry) return { response: bindingExpiry, refreshed: false };
  // Composition FRD FR-REF: a composed parent has no operation of its own; refresh reruns every selected component as a REFRESH attempt and reassembles.
  // Imported lazily because createAskExecution (which imports this module) is what a refresh runs the components through.
  const composite = await import('./refreshComposite');
  if (composite.isStoredComposite(execution)) return { response: await composite.refreshStoredComposite(userId, execution), refreshed: true };
  if (!execution.operationId || !(execution.operationId in ASK_OPERATION_DEFINITIONS)) {
    const error = new Error('The bound operation version is no longer available.');
    (error as Error & { code?: string }).code = 'ASK_SKILL_VERSION_UNAVAILABLE';
    throw error;
  }
  const operation = { ...getAskOperationDefinition(execution.operationId as AskOperationId), confidence: execution.intentConfidence ?? 1 };
  // External review finding: this call omitted launchContext entirely, so
  // maintenance.status's capability handler (which only loads the stored
  // viewState when envelope.launchContext?.sourceExecutionId is present)
  // never saw it here -- every refresh re-derived a fresh viewState from
  // scratch, discarding domain/date scope and minting a new resultId and
  // revision. Self-referencing this row (it is its own view-state source)
  // fixes this for all three callers of this function: the explicit
  // Refresh button, the automatic post-mutation refresh (MAINT-005), and
  // the Ask-workspace return-trip revalidation after a Maintenance edit.
  const result = await executeOperation({ userId, sessionId: execution.sessionId, executionId: execution.id, message: execution.message, propertyId: execution.propertyId, operation, launchContext: refreshLaunchContext(execution), deferSemanticValidation: launchDeclaredOperation(execution) });
  if (refreshWouldDowngradeAnswer(execution.status, result, execution.reasonCode)) return { response: mapPersistedExecution(execution, await propertySummary(execution.propertyId)), refreshed: false };
  // RES-001/RES-003/MAINT-003: refreshing a result does not change which
  // result it continues, nor what it originally answered -- both are
  // preserved from whatever this row already had via the one shared
  // history policy.
  const history = preservedExecutionHistory(execution.resultJson, result.blocks);
  // Validate before persistence. Previously an invalid recomputed block was
  // written first and only discovered by mapPersistedExecution afterward,
  // replacing a valid answered card with "unsupported presentation version".
  if (!refreshPresentationIsCompatible(result, history)) {
    await prisma.askExecutionEvent.create({ data: { executionId, eventType: 'REFRESH_PRESENTATION_REJECTED', metadataJson: asInputJson({ operationId: execution.operationId }) } });
    return { response: mapPersistedExecution(execution, await propertySummary(execution.propertyId)), refreshed: false };
  }
  const priorParameters = execution.parametersJson as { viewState?: { revision?: number } } | null;
  const priorRevision = priorParameters?.viewState?.revision;
  const write = await prisma.askExecution.updateMany({
    // The revision guard also covers two reads that share a millisecond timestamp.
    where: { id: execution.id, updatedAt: execution.updatedAt, status: execution.status,
      ...(typeof priorRevision === 'number' ? { parametersJson: { path: ['viewState', 'revision'], equals: priorRevision } } : {}),
    },
    data: {
      status: result.status,
      reasonCode: result.reasonCode,
      contextVersion: result.contextVersion,
      // A fresh answer is current: the stale marker (Phase 8) goes with the answer it described.
      parametersJson: withoutStaleMarker(result.parameters ? asInputJson(result.parameters) : execution.parametersJson ?? undefined),
      resultJson: asInputJson({ schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: result.blocks, presentationFamily: result.presentationFamily ?? (result.status === 'NEEDS_CLARIFICATION' ? 'CLARIFICATION' : null), captureRequests: result.captureRequests ?? [], confirmation: result.confirmation ?? null, clarification: result.clarification ?? null, suggestions: result.suggestions, suggestedNextActionsGoverned: result.suggestedNextActionsGoverned === true, suggestedNextActionsStatus: result.suggestedNextActionsStatus, suggestedNextActions: result.suggestedNextActions ?? [], skillHandoff: result.skillHandoff ?? null, continuesExecutionId: history.continuesExecutionId, originalResponse: history.originalResponse }),
      completedAt: terminalStatus(result.status) ? new Date() : null,
    },
  });
  const saved = await prisma.askExecution.findFirstOrThrow({ where: { id: execution.id, userId } });
  if (write.count !== 1) return { response: mapPersistedExecution(saved, await propertySummary(execution.propertyId)), refreshed: false };
  await prisma.askExecutionEvent.create({ data: { executionId, eventType: 'CONTEXT_CONFLICT_REFRESHED', metadataJson: asInputJson({ contextVersion: result.contextVersion }) } });
  if (result.captureRequests?.length) askInlineCapturesTotal.inc({ operation: operation.operationId, outcome: 'PROMPTED' }, result.captureRequests.length);
  return { response: mapPersistedExecution(saved, await propertySummary(execution.propertyId)), refreshed: true };
}

// ASK_COZY_INTERACTION_MODEL_UI_FRD MAINT-005/A12: after a confirmation-
// gated mutation succeeds, refresh the list execution it was clicked from
// (if any) so it stops showing stale pending/due state instead of leaving
// that reconciliation to a manual re-ask. Reuses
// refreshAskExecutionAfterConflict (already re-runs an execution's own
// operation+message in place) rather than a new mechanism. Best-effort per
// CONF-005: a refresh failure must never fail the mutation that already
// succeeded, so any error here is swallowed and simply yields no refreshed
// card. Originally Maintenance-only (hence the name this function and type
// used to have); nothing about the implementation is actually
// Maintenance-specific -- it just reads parameters.sourceExecutionId, which
// any confirm handler can populate the same way. Generalized as part of the
// B04 fix (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md)
// so confirmBuyerTaskUpdate can reuse it directly instead of duplicating it.
interface AskSourceRefreshOutcome {
  refreshedExecutions: AskExecutionResponse[];
  // Phase 8: this conversation's answers that could not be refreshed and are now marked stale, and answers in other conversations marked stale.
  staleExecutionIds: string[];
  markedElsewhere: number;
  // External review finding: a failed refresh used to be indistinguishable
  // from "nothing to refresh" -- the caller got an empty array either way,
  // so CONF-005's "Saved; list could not refresh" recovery text could never
  // actually be shown. This flag lets the caller add that disclosure only
  // when a refresh was actually attempted and actually failed.
  attemptedAndFailed: boolean;
}

export async function refreshAskSourceExecution(userId: string, currentExecutionId: string, parameters: Record<string, unknown>, becauseOperationId: string | null = null, refresh: typeof refreshAskExecutionDetailed = refreshAskExecutionDetailed): Promise<AskSourceRefreshOutcome> {
  const sourceExecutionId = parameters.sourceExecutionId;
  if (typeof sourceExecutionId !== 'string' || !sourceExecutionId || sourceExecutionId === currentExecutionId) {
    return { refreshedExecutions: [], staleExecutionIds: [], markedElsewhere: 0, attemptedAndFailed: false };
  }
  try {
    const { response, refreshed } = await refresh(userId, sourceExecutionId);
    if (refreshed) return { refreshedExecutions: [response], staleExecutionIds: [], markedElsewhere: 0, attemptedAndFailed: false };
  } catch {
    // fall through: the answer could not be refreshed, so it is marked stale below
  }
  // Marking is best effort like the refresh itself: it must never fail the write that already succeeded.
  let marked: string[] = [];
  try {
    const row = await prisma.askExecution.findFirst({ where: { id: sourceExecutionId, userId }, select: { id: true, updatedAt: true, parametersJson: true } });
    marked = row ? await markExecutionsStale([row], becauseOperationId) : [];
  } catch {
    marked = [];
  }
  return { refreshedExecutions: [], staleExecutionIds: marked, markedElsewhere: 0, attemptedAndFailed: true };
}

// B04 design (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md,
// per explicit user design decision): refreshAskSourceExecution above only
// ever refreshes the ONE list a mutation's row-action was launched from --
// XREC-001 requires "each source result whose membership, totals, status
// or next actions may have changed", not just that one. A server-owned,
// operation-level "this mutation may affect these sibling READ operations"
// map, conservative by design (XREC-001 says "may have changed", not
// "definitely changed for this exact record" -- refreshing a sibling that
// turns out unaffected just re-renders identically, which is harmless, not
// a correctness bug). Deliberately NOT client-supplied: the server already
// has the authoritative userId/sessionId/propertyId, and a client-supplied
// list would be untrusted and would still need the server to know which
// operations are even eligible siblings.
// Phase 8: the sibling-read lists are no longer written here. They come from the validated askMutationImpactRegistry (governance/), which also declares the
// Record sections, Work providers, Saved types, notifications and suggestions a mutation touches. This read-only view keeps the old name for callers.
export const ASK_MUTATION_IMPACT_MAP: Readonly<Partial<Record<AskOperationId, readonly AskOperationId[]>>> = Object.freeze(
  Object.fromEntries(Object.entries(ASK_MUTATION_IMPACT_REGISTRY).map(([operationId, entry]) => [operationId, entry.reads])),
) as Readonly<Partial<Record<AskOperationId, readonly AskOperationId[]>>>;

// Pure decision core, extracted for direct unit testing (same convention as
// mergeEvidence/isCapitalTimelineAnalysisStale/formatUnavailableHomeActionProducers):
// BUYER_MOVE_STATUS is only added when the specific task being mutated is
// itself a move task -- same taskType === 'MOVE' field buyerMoveStatusResult
// already filters on, not a new heuristic. Any other sibling map entry
// (added for other operations later) is unconditional.
export function siblingOperationIdsForBuyerTaskMutation(baseSiblings: readonly AskOperationId[], taskType: string | null | undefined): readonly AskOperationId[] {
  return taskType === 'MOVE' ? [...baseSiblings, 'BUYER_MOVE_STATUS'] : baseSiblings;
}

// BUYER_TASK_UPDATE and BUYER_TASK_COMPLETE both store the mutated task's id
// as parameters.buyerTaskId (confirmed by direct read of both propose-time
// functions) -- the move-task lookup below is keyed on that shared field
// name, not a per-operation branch, so any current or future buyer-task
// mutation using the same field automatically gets the same conditional
// sibling without needing its own case here.
async function impactedSiblingOperationIds(execution: AskExecution, parameters: Record<string, unknown>): Promise<readonly AskOperationId[]> {
  const declared = execution.operationId ? impactedReadOperationIds(execution.operationId) : [];
  const taskId = parameters.buyerTaskId;
  if (typeof taskId !== 'string' || !execution.propertyId) return declared;
  const task = await prisma.homeBuyerTask.findFirst({ where: { id: taskId, checklist: { propertyId: execution.propertyId } }, select: { taskType: true } });
  return siblingOperationIdsForBuyerTaskMutation(declared, task?.taskType);
}

const ASK_SIBLING_REFRESH_ELIGIBLE_STATUSES: readonly AskExecutionStatus[] = ['ANSWERED', 'READY_WITH_LIMITATIONS', 'NOT_APPLICABLE', 'BLOCKED', 'NEEDS_ENTITY'];

// Pure, extracted for direct unit testing with an injected predicate rather
// than the real registry lookup. Defense in depth (never trust the impact
// map alone): a row whose operationId is a registered domain command is a
// mutation/proposal, not a read -- calling refreshAskExecutionAfterConflict
// on one would re-run its PROPOSE-time read, silently injecting a
// brand-new, unrequested confirmation proposal into the transcript rather
// than refreshing a read. Most-recent-per-operation only: an older,
// superseded row for the same operation (asked the same read question
// twice this session) isn't worth refreshing -- only the newest one is
// still what the homeowner would actually revisit.
export function selectSiblingRefreshTargets<T extends { operationId: string | null }>(
  candidates: readonly T[],
  isCommandOperation: (operationId: string) => boolean,
): T[] {
  const seenOperationIds = new Set<string>();
  return candidates.filter((candidate) => {
    if (!candidate.operationId || isCommandOperation(candidate.operationId)) return false;
    if (seenOperationIds.has(candidate.operationId)) return false;
    seenOperationIds.add(candidate.operationId);
    return true;
  });
}

const ASK_STALE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const ASK_STALE_CANDIDATE_LIMIT = 200;

async function refreshImpactedSiblingExecutions(
  userId: string,
  execution: AskExecution,
  parameters: Record<string, unknown>,
  excludeExecutionIds: ReadonlySet<string>,
  refresh: typeof refreshAskExecutionDetailed = refreshAskExecutionDetailed,
): Promise<AskSourceRefreshOutcome> {
  const none = { refreshedExecutions: [], staleExecutionIds: [], markedElsewhere: 0, attemptedAndFailed: false };
  if (!execution.propertyId) return none;
  const siblingOperationIds = await impactedSiblingOperationIds(execution, parameters);
  if (!siblingOperationIds.length) return none;
  const candidates = await prisma.askExecution.findMany({
    where: {
      userId, propertyId: execution.propertyId,
      operationId: { in: [...siblingOperationIds] },
      status: { in: [...ASK_SIBLING_REFRESH_ELIGIBLE_STATUSES] },
      id: { notIn: [execution.id, ...excludeExecutionIds] },
      createdAt: { gte: new Date(Date.now() - ASK_STALE_LOOKBACK_MS) },
    },
    orderBy: { updatedAt: 'desc' },
    take: ASK_STALE_CANDIDATE_LIMIT,
  });
  const isCommand = (operationId: string) => Boolean(getAskDomainCommandByOperation(operationId));
  // The answers on screen are this conversation's; the newest per operation is the one a person would revisit.
  const targets = selectSiblingRefreshTargets(candidates.filter((candidate) => candidate.sessionId === execution.sessionId), isCommand);
  // The same answers in OTHER conversations are history, but reopening one must not show it as current: mark the newest per conversation and operation.
  const elsewhere: typeof candidates = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.sessionId === execution.sessionId || !candidate.operationId || isCommand(candidate.operationId)) continue;
    const key = `${candidate.sessionId}:${candidate.operationId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    elsewhere.push(candidate);
  }
  const markedElsewhere = elsewhere.length ? (await markExecutionsStale(elsewhere, execution.operationId)).length : 0;
  if (!targets.length) return { ...none, markedElsewhere };
  // Promise.allSettled per explicit design decision: one sibling's refresh failing must never prevent the others from refreshing.
  const outcomes = await Promise.allSettled(targets.map((target) => refresh(userId, target.id)));
  const refreshedExecutions: AskExecutionResponse[] = [];
  const unrefreshed: typeof targets = [];
  outcomes.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled' && outcome.value.refreshed) refreshedExecutions.push(outcome.value.response);
    else unrefreshed.push(targets[index]);
  });
  const staleExecutionIds = unrefreshed.length ? await markExecutionsStale(unrefreshed, execution.operationId) : [];
  return { refreshedExecutions, staleExecutionIds, markedElsewhere, attemptedAndFailed: unrefreshed.length > 0 };
}

// Combines the explicit, frontend-supplied single-target refresh with the
// server-owned sibling-impact refresh, so both a confirm handler's first
// run AND confirmAskExecution's completed-replay branch (below) can call
// one function and get the full, current reconciliation behavior.
// AskExecutionResponseSchema's own childExecutions field is capped at the
// composition limit -- the explicit sourceExecutionId refresh plus declared
// declared siblings (BUYER_MOVE_STATUS included) can together exceed that,
// which would fail response validation on an otherwise-successful mutation.
// The explicit source (the one list this row-action was actually launched
// from -- definitely still visible) always keeps its slot; sibling
// refreshes fill whatever budget remains, in the map's own declared order.
const ASK_RECONCILED_CHILD_EXECUTIONS_LIMIT = MAX_ASK_CHILD_EXECUTIONS;

// Pure, extracted for direct unit testing -- a boundary bug here would be a
// silent regression (a successful mutation's response failing schema
// validation only on the specific combination that exceeds the cap).
export function capReconciledChildExecutions<T>(sourceExecutions: readonly T[], siblingExecutions: readonly T[]): T[] {
  const remainingBudget = Math.max(0, ASK_RECONCILED_CHILD_EXECUTIONS_LIMIT - sourceExecutions.length);
  return [...sourceExecutions, ...siblingExecutions.slice(0, remainingBudget)];
}

export async function reconcileAskExecutionSideEffects(userId: string, execution: AskExecution, parameters: Record<string, unknown>, refresh: typeof refreshAskExecutionDetailed = refreshAskExecutionDetailed): Promise<AskSourceRefreshOutcome> {
  const sourceExecutionId = typeof parameters.sourceExecutionId === 'string' ? parameters.sourceExecutionId : null;
  const [sourceOutcome, siblingOutcome] = await Promise.all([
    refreshAskSourceExecution(userId, execution.id, parameters, execution.operationId, refresh),
    refreshImpactedSiblingExecutions(userId, execution, parameters, new Set(sourceExecutionId ? [sourceExecutionId] : []), refresh),
  ]);
  const delivered = capReconciledChildExecutions(sourceOutcome.refreshedExecutions, siblingOutcome.refreshedExecutions);
  const deliveredIds = new Set(delivered.map((response) => response.executionId));
  // A refreshed answer that does not fit in the response is current in the database but the person's screen still shows the old copy. It is reported
  // like a stale one (nothing is marked in the database) so the screen offers a refresh instead of silently showing the old answer.
  const notDelivered = [...sourceOutcome.refreshedExecutions, ...siblingOutcome.refreshedExecutions].map((response) => response.executionId).filter((id) => !deliveredIds.has(id));
  const outcome: AskSourceRefreshOutcome = {
    refreshedExecutions: delivered,
    staleExecutionIds: [...sourceOutcome.staleExecutionIds, ...siblingOutcome.staleExecutionIds, ...notDelivered],
    markedElsewhere: sourceOutcome.markedElsewhere + siblingOutcome.markedElsewhere,
    // Browser run 2026-12-14: every room and item save said "Saved; view could not refresh" because one EARLIER answer in a long session could
    // not be re-run. A sibling that could not refresh is marked stale and shown on screen as possibly out of date with its own Refresh, so it
    // does not also put a warning on the receipt. The receipt warns when the answer this save came from could not refresh, or when a failed
    // sibling could not even be marked stale.
    attemptedAndFailed: sourceOutcome.attemptedAndFailed || (siblingOutcome.attemptedAndFailed && siblingOutcome.staleExecutionIds.length === 0),
  };
  recordReconciliationOutcome({ refreshedExecutionIds: [...deliveredIds], staleExecutionIds: outcome.staleExecutionIds, markedElsewhere: outcome.markedElsewhere });
  return outcome;
}
