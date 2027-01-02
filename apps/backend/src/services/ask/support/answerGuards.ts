// Ask handler support: answerGuards. Moved out of askHandlerSupport.ts unchanged (FRD v1.110); that file re-exports these modules.
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type PropertyAccess } from '../../propertyAccess.service';
import { AskExecutionStatus, HouseholdRole } from '@prisma/client';
import { z } from 'zod';
import { ASK_OPERATION_DEFINITIONS, getAskOperationDefinition, type AskOperationId, type AskOperationResolution, type AskOperationResult } from '../askOperationRegistry';
import { prisma } from '../../../lib/prisma';
import { logger } from '../../../lib/logger';
import { askAnswerTrustTotal, askAnswerTrustUnlistedActionTotal, askSemanticAnswerValidationDurationSeconds, askSemanticAnswerValidationTotal, askSkillPresentationDurationSeconds } from '../../../lib/metrics';
import { operatingModeForOwnershipState, type PropertyJourneyContext } from '../../skills/context/propertyJourneyContext.contract';
import { isAskOperationDiscoverableForAudience, type AskAudienceApplicabilityDecision } from '../askAudiencePolicy';
import { getSkillForOperation, resolveEffectiveSkillOperationPolicy } from '../../skills/skillRegistry';
import { type SkillExecutionTimingTrace } from '../../skills/skillExecutionTelemetry';
import { resolveAskAudienceContext } from '../askAudienceContext';
import { validateAskAnswerTrustPipeline } from '../askAnswerTrustValidator';
import { skillRuntimeUnavailableReason } from '../capabilityHandlerRegistry';
import { readAskOperationalControls } from '../../../config/askOperationalControls';
import { mapPersistedExecution } from './executionState';
import { HOME_JOURNEY_SET_MESSAGE } from './homeSettingsConstants';

const STAGE_NOUN: Readonly<Record<string, string>> = { OWNING: 'a home you own', SELLING: 'a home you’re selling', BUYING: 'a home you’re buying' };

/** "This home isn’t in a purchase": a buying-only request on an owned or selling home (and the selling-only counterpart). */
export function stageMismatchCopy(eligibleModes: ReadonlyArray<string> | undefined, operatingMode: string): { title: string; body: string } | null {
  const recorded = STAGE_NOUN[operatingMode];
  if (!eligibleModes || !recorded || eligibleModes.includes(operatingMode)) return null;
  if (eligibleModes.length === 1 && eligibleModes[0] === 'BUYING') {
    return { title: 'This home isn’t in a purchase', body: `Closing tasks, purchase documents and other buying steps belong to a home you’re buying. This home is recorded as ${recorded}, so there’s nothing here to change or check. No home record was changed.` };
  }
  if (eligibleModes.length === 1 && eligibleModes[0] === 'SELLING') {
    return { title: 'This home isn’t being sold', body: `Listing and sale steps belong to a home you’re selling. This home is recorded as ${recorded}, so there’s nothing here to change or check. No home record was changed.` };
  }
  return null;
}

export function audienceApplicabilityResult(
  decision: AskAudienceApplicabilityDecision,
  propertyId?: string | null,
  householdRole?: HouseholdRole | null,
  /** The stages the operation serves: a buying-only (or selling-only) request on a home in another stage is said plainly (owner ruling 2026-12-13). */
  eligibleModes?: ReadonlyArray<string>,
): AskOperationResult {
  const contextRequired = decision.outcome === 'CONTEXT_REQUIRED';
  const blocked = decision.outcome === 'INAPPLICABLE_BLOCK';
  const stageCopy = !contextRequired && decision.reasonCode !== 'ASK_PERMISSION_REQUIRED' && decision.reasonCode !== 'ASK_ACCOUNT_ROLE_NOT_ELIGIBLE'
    ? stageMismatchCopy(eligibleModes, decision.operatingMode)
    : null;
  const correctionAction = contextRequired && propertyId && householdRole !== 'VIEWER'
    ? [{
      id: 'review-home-journey',
      label: 'Confirm home journey',
      interactionType: 'START_WORKFLOW' as const,
      message: HOME_JOURNEY_SET_MESSAGE,
      operationId: 'HOME_JOURNEY_SET',
      style: 'SECONDARY' as const,
    }]
    : [];
  return {
    status: contextRequired ? 'NEEDS_CONTEXT' : blocked ? 'BLOCKED' : 'NOT_APPLICABLE',
    reasonCode: decision.reasonCode ?? 'ASK_AUDIENCE_INAPPLICABLE',
    blocks: [{
      type: 'BOUNDARY',
      id: 'ask-audience-applicability',
      title: stageCopy?.title ?? (contextRequired ? 'First, are you buying, living in or selling this home?' : 'This capability does not fit the home’s current stage'),
      severity: 'INFO',
      body: stageCopy?.body ?? (contextRequired
        ? 'The answer to this is different for each, and it isn’t recorded for this home yet. You only need to say it once.'
        : `This request is not applicable to the selected home’s ${decision.operatingMode.toLowerCase()} stage. No home record was changed.`),
      // The one step that helps is the button; other questions here only get in its way.
      suggestions: contextRequired && correctionAction.length ? [] : ['Summarize my home record', 'What maintenance is pending?', 'What should I plan for next?'],
      actions: correctionAction,
    }],
    suggestions: [],
    parameters: {
      audiencePresentation: householdRole ? { householdRole } : undefined,
      audienceApplicability: {
        outcome: decision.outcome,
        reasonCode: decision.reasonCode,
        policyVersion: decision.policyVersion,
        operatingMode: decision.operatingMode,
      },
    },
  };
}

export function audienceTelemetryFor(input: {
  propertyAccess?: PropertyAccess | null;
  journeyContext?: PropertyJourneyContext | null;
  audiencePolicyEnabled: boolean;
  journeyContextStatus?: NonNullable<SkillExecutionTimingTrace['audience']>['journeyContextStatus'];
}): NonNullable<SkillExecutionTimingTrace['audience']> {
  const audience = resolveAskAudienceContext({
    accountRole: 'HOMEOWNER',
    propertyAccess: input.propertyAccess,
    journeyContext: input.journeyContext,
  });
  return {
    accountRole: audience.accountRole,
    householdRole: audience.householdRole ?? 'UNKNOWN',
    operatingMode: audience.operatingMode,
    propertyRelationship: audience.propertyRelationship,
    audienceEligibilityOutcome: 'ELIGIBLE' as const,
    audienceApplicabilityOutcome: 'NOT_EVALUATED' as const,
    audiencePolicyVersion: null,
    audiencePolicyEvaluationMode: input.audiencePolicyEnabled ? 'ENABLED' as const : 'SAFE_FALLBACK' as const,
    journeyContextStatus: (input.journeyContextStatus ?? 'NOT_EVALUATED') as NonNullable<SkillExecutionTimingTrace['audience']>['journeyContextStatus'],
  };
}

export function recordAskAnswerTrustMetrics(
  operationId: AskOperationId,
  validation: ReturnType<typeof validateAskAnswerTrustPipeline>,
): void {
  askAnswerTrustTotal.inc({
    operation: operationId,
    outcome: validation.trust.outcome,
    source: validation.trust.checks.sourceIntegrity,
    repaired: validation.repaired ? 'yes' : 'no',
  });
  // A blocked or clarified answer reaches the homeowner as a generic "couldn't verify" card; this is the only place the reason is visible.
  if (validation.trust.outcome === 'BLOCK' || validation.trust.outcome === 'CLARIFY') {
    logger.warn({
      operationId,
      outcome: validation.trust.outcome,
      reasonCodes: validation.trust.reasonCodes,
      checks: validation.trust.checks,
      validatorVersion: validation.trust.validatorVersion,
      semanticOutcome: validation.semantic?.outcome ?? null,
      competingOperationId: validation.semantic?.competingOperationId ?? null,
    }, 'Ask answer trust blocked an answer');
  }
  if (validation.trust.reasonCodes.includes('UNLISTED_ACTION_RETAINED')) askAnswerTrustUnlistedActionTotal.inc({ operation: operationId });
  if (validation.semantic) {
    askSemanticAnswerValidationTotal.inc({ operation: operationId, outcome: validation.semantic.outcome });
    askSemanticAnswerValidationDurationSeconds.observe(
      { operation: operationId, outcome: validation.semantic.outcome },
      validation.semantic.latencyMs / 1_000,
    );
  }
}

export type AskOperationUnavailableReason = 'BOUNDARY' | 'HEALTH' | 'AUTHORIZATION' | 'AUDIENCE';

/**
 * The single source of truth for "may this operation be offered/used here", with the first failing rule per operation
 * (null = available). `discoverableAskOperationIds` is exactly the null entries; the Suggested Next Action eligibility
 * evaluator reads the reasons so health, authorization and audience stay distinct, audited rules without a second copy
 * of this filter drifting out of sync.
 */
export async function evaluateAskOperationAvailability(input: {
  propertyId?: string | null;
  propertyAccess?: PropertyAccess | null;
  controls: ReturnType<typeof readAskOperationalControls>;
}): Promise<Map<AskOperationId, AskOperationUnavailableReason | null>> {
  const ownershipState = input.propertyId && input.propertyAccess && input.controls.audienceDiscoveryEnabled
    ? (await prisma.propertyOnboarding.findUnique({
      where: { propertyId: input.propertyId }, select: { ownershipState: true },
    }))?.ownershipState ?? null
    : null;
  const operatingMode = operatingModeForOwnershipState(ownershipState);
  const rank = { VIEWER: 1, CONTRIBUTOR: 2, OWNER: 3 } as const;
  const availability = new Map<AskOperationId, AskOperationUnavailableReason | null>();
  for (const definition of Object.values(ASK_OPERATION_DEFINITIONS)) {
    let reason: AskOperationUnavailableReason | null = null;
    const skill = getSkillForOperation(definition.operationId);
    if (definition.safetyClass.endsWith('_BOUNDARY')) reason = 'BOUNDARY';
    else if (!input.controls.operationEnabled(definition.operationId)) reason = 'HEALTH';
    else if (skill && !(input.controls.skillEnabled(skill.id) && skillRuntimeUnavailableReason(definition.operationId, input.controls) == null)) reason = 'HEALTH';
    else if (input.propertyAccess && definition.propertyRoleFloor && rank[input.propertyAccess.role] < rank[definition.propertyRoleFloor]) reason = 'AUTHORIZATION';
    else if (input.propertyId && input.propertyAccess && input.controls.audienceDiscoveryEnabled
      && !isAskOperationDiscoverableForAudience({
        operationId: definition.operationId, operationVersion: definition.version,
        accountRole: 'HOMEOWNER', householdRole: input.propertyAccess.role, operatingMode, ownershipState,
      })) reason = 'AUDIENCE';
    availability.set(definition.operationId, reason);
  }
  return availability;
}

export async function discoverableAskOperationIds(input: {
  propertyId?: string | null;
  propertyAccess?: PropertyAccess | null;
  controls: ReturnType<typeof readAskOperationalControls>;
}): Promise<AskOperationId[]> {
  const availability = await evaluateAskOperationAvailability(input);
  return [...availability].filter(([, reason]) => reason === null).map(([operationId]) => operationId);
}

export function allowedResultBlocksForOperation(operationId: AskOperationId): AskPresentationBlock['type'][] {
  const operation = getAskOperationDefinition(operationId);
  const skill = getSkillForOperation(operationId);
  if (!skill) return operation.allowedBlockTypes;
  return resolveEffectiveSkillOperationPolicy(skill.id, operationId, 'ASK')?.allowedResultBlocks ?? [];
}

/** Disclosures the platform appends to every estimate or recommendation (BICC-ANS-006/007). */
const PLATFORM_DISCLOSURE_BLOCK_IDS: ReadonlySet<string> = new Set(['estimate-disclosure', 'recommendation-disclosure']);

export function assertSkillResultBlocksAllowed(operationId: AskOperationId, result: AskOperationResult, trace?: SkillExecutionTimingTrace): void {
  const skill = getSkillForOperation(operationId);
  const startedAt = process.hrtime.bigint();
  let status: string = result.status;
  try {
    // Operation/Skill block allowlists describe successful answer payloads.
    // Non-answer states use shared explanatory blocks (for example, a
    // semantic-validation clarification uses SUMMARY even when the operation
    // itself answers with CHANGE_SUMMARY). The trust pipeline intentionally
    // preserves those explanations; applying the answer allowlist here as a
    // second, stricter pass turns a recoverable clarification/unavailable
    // result into FAILED_TERMINAL with "undeclared block type".
    const answerShaped = ['ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS'].includes(result.status);
    if (!answerShaped) return;
    const allowedResultBlocks = allowedResultBlocksForOperation(operationId);
    const disallowedBlock = result.blocks.find((block) => block.type !== 'BOUNDARY' && block.type !== 'ERROR_STATE' && !PLATFORM_DISCLOSURE_BLOCK_IDS.has(block.id) && !allowedResultBlocks.includes(block.type));
    if (disallowedBlock) {
      status = 'unsupported_block';
      throw new Error(`Ask adapter returned undeclared block type ${disallowedBlock.type}.`);
    }
  } finally {
    if (trace) trace.presentationLatencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    if (skill) {
      askSkillPresentationDurationSeconds.observe(
        { skill: skill.id, operation: operationId, status },
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000,
      );
    }
  }
}

export function askFailureStatus(error: unknown): Extract<AskExecutionStatus, 'FAILED_RETRYABLE' | 'FAILED_TERMINAL' | 'CANCELLED'> {
  // BICC-TRN-001/002: a user stop is a normal state, not a failure.
  if (error instanceof Error && error.name === 'AskExecutionCancelledError') return 'CANCELLED';
  const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
  if (error instanceof z.ZodError || code === 'ASK_PERMISSION_REQUIRED' || code === 'ASK_PROPERTY_NOT_FOUND'
    || (error instanceof Error && /undeclared block type|invalid configuration|invariant/i.test(error.message))) return 'FAILED_TERMINAL';
  return 'FAILED_RETRYABLE';
}

// A typed ERROR_STATE block for an execution-phase failure, so the caller
// gets a durably persisted, renderable response instead of a bare thrown
// error the homeowner-visible conversation has no record of. Without a
// stored result, mapPersistedExecution falls back to blocks: [] and a
// later reload (or the failed attempt never being added to the frontend's
// conversation state at all, since the request itself failed) renders as
// an empty card with no way to retry.
export function askFailureBlocks(error: unknown, retryable: boolean): AskPresentationBlock[] {
  const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
  const timedOut = code === 'AI_TIMEOUT' || (error instanceof Error && error.name === 'AskExecutionTimeoutError');
  const cancelled = error instanceof Error && error.name === 'AskExecutionCancelledError';
  const { title, body } = cancelled
    ? { title: 'Stopped', body: 'You stopped this request before it finished. Nothing was changed. You can ask again.' }
    : timedOut
    ? { title: 'Ask timed out', body: 'Ask exceeded its operational time limit. No changes were made; try again with current records.' }
    : code === 'AI_CIRCUIT_OPEN' || code === 'AI_UPSTREAM_ERROR' || code === 'AI_EMPTY_RESPONSE'
      ? { title: 'Guidance temporarily unavailable', body: 'Generated guidance is temporarily unavailable. Record-based Ask operations remain available.' }
      : { title: 'Ask could not complete this request', body: 'No changes were made. Your question is preserved below — you can try again.' };
  return [{ type: 'ERROR_STATE', id: 'execution-failed', title, body, retryable, actions: [] }];
}

/** Raised when the person stopped the request and the work was cancellable (a read, never a write). */
export function askCancelledError(): Error {
  const error = new Error('The person stopped this Ask request.');
  error.name = 'AskExecutionCancelledError';
  return error;
}

/**
 * Races an execution against its operational timeout and, when a signal is supplied, against the person stopping the request. The signal is
 * supplied only for cancellable work (a read or a non-committing proposal): committed canonical work is never raced against a stop, so it
 * finishes and a reload shows its true final state (BICC-TRN-001).
 */
export async function withAskTimeout<T>(promise: Promise<T>, timeoutMs: number, cancel?: AbortSignal): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      ...(cancel ? [new Promise<T>((_, reject) => {
        if (cancel.aborted) { reject(askCancelledError()); return; }
        onAbort = () => reject(askCancelledError());
        cancel.addEventListener('abort', onAbort, { once: true });
      })] : []),
      new Promise<T>((_, reject) => {
        timeout = setTimeout(() => {
          const error = new Error('Ask execution exceeded its operational timeout.');
          error.name = 'AskExecutionTimeoutError';
          reject(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (cancel && onAbort) cancel.removeEventListener('abort', onAbort);
  }
}
