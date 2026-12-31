import { sellHoldRentDecisionFamilyAdapter } from '../../decisionPlatform/domainSnapshotAdapters';
import { listActiveDecisionThreadsForProperty } from '../../decisionPlatform/decisionThreadService';
import { guidanceJourneyService } from '../../guidanceEngine/guidanceJourney.service';
import { getGuidanceJourneyDisplayTitle } from '../../guidanceEngine/guidanceTemplateRegistry';
import { getHomeAssetDisplayLabel } from '../../../productFramework/homeAssetDisplay';
import {
  DEFAULT_CANDIDATE_SIGNALS, DEFAULT_CANDIDATE_TRAITS, SuggestedNextActionCandidateSchema,
  type SuggestedNextActionCandidate,
} from './suggestedNextActionCandidate';
import { planFits } from './suggestedActionDomainAffinity';

export const ACTIVE_PLAN_PRODUCER_ID = 'active-plan.decision-thread';

export interface ActivePlanState {
  sellHoldRentActive: boolean;
  hvacThreads: Array<{ id: string; contextVersion: string }>;
  guidanceJourneys: Array<{ id: string; contextVersion: string; /** What it is about, as the journeys list names it. */ title?: string | null; issueDomain?: string | null }>;
}

function journeyTitle(journey: { journeyTypeKey?: string | null; issueType?: string | null; inventoryItem?: { name?: string | null; assetType?: string | null; category?: string | null } | null }): string | null {
  const title = getGuidanceJourneyDisplayTitle(journey.journeyTypeKey, journey.issueType).trim();
  if (!title) return null;
  return journey.inventoryItem ? `${title} for ${getHomeAssetDisplayLabel(journey.inventoryItem)}` : title;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** One suggestion per name: two rows that read the same can't be told apart, so only the most recent is offered. */
function namedJourneys(journeys: ActivePlanState['guidanceJourneys']) {
  const seen = new Set<string>();
  return journeys.map((journey) => ({ ...journey, label: journey.title ? clip(`Continue: ${journey.title}`, 80) : 'Continue an active guide' }))
    .filter((journey) => !seen.has(journey.label) && seen.add(journey.label));
}

/** The next step can't be done until something else is. It stays in "My guides", which says what it waits for, but is not offered as a next step. */
export const waiting = (journey: { steps?: Array<{ status?: string | null }> | null }) => journey.steps?.find((step) => step.status !== 'COMPLETED' && step.status !== 'SKIPPED')?.status === 'BLOCKED';

export async function loadActivePlanState(input: { propertyId: string }): Promise<ActivePlanState> {
  const [selection, threads, journeys] = await Promise.all([
    sellHoldRentDecisionFamilyAdapter.selectThread(input.propertyId, input.propertyId),
    listActiveDecisionThreadsForProperty(input.propertyId, 10),
    guidanceJourneyService.listActiveJourneysForProperty(input.propertyId),
  ]);
  return {
    sellHoldRentActive: selection.kind === 'UNIQUE',
    hvacThreads: threads.filter((thread) => thread.decisionDefinitionId === 'HVAC_REPAIR_REPLACE').map((thread) => ({ id: thread.id, contextVersion: thread.updatedAt.toISOString() })),
    guidanceJourneys: journeys.filter((journey: any) => !waiting(journey)).slice(0, 10).map((journey: any) => ({ id: journey.id, contextVersion: journey.updatedAt.toISOString(), title: journeyTitle(journey), issueDomain: journey.issueDomain ?? null })),
  };
}

export async function activePlanCandidates(
  input: { propertyId: string; sourceOperationId?: string | null },
  loadState: typeof loadActivePlanState = loadActivePlanState,
): Promise<SuggestedNextActionCandidate[]> {
  const state = await loadState(input);
  const candidates: unknown[] = [];
  // Unfinished work is offered where it belongs: under an answer about the same thing, or one about the whole home.
  const fits = (operationId: string, issueDomain?: string | null) => planFits(input.sourceOperationId, { operationId, issueDomain });
  if (state.sellHoldRentActive && fits('SELL_HOLD_RENT_ANALYSIS')) candidates.push({
    source: 'ACTIVE_GOAL', sourceOperationId: null,
    label: 'Continue your sell, hold, or rent plan', message: 'Show the latest on my sell, hold, or rent plan.',
    operationId: 'SELL_HOLD_RENT_ANALYSIS', interactionType: 'CONVERSATION_CONTINUE', outcomeKey: 'CONTINUE_SELL_HOLD_RENT_PLAN',
    entityContext: { propertyId: input.propertyId, entityType: null, entityId: null, contextVersion: null },
    tier: 'CONTINUE', slotClass: 'CONTINUE_WORK', requiredFacts: [], reasonCodes: ['ACTIVE_DECISION_THREAD'],
    signals: { ...DEFAULT_CANDIDATE_SIGNALS, activeGoalMatch: true, materiality: 2, sourceConfidence: 1 },
    traits: { ...DEFAULT_CANDIDATE_TRAITS },
  });
  for (const thread of fits('HVAC_DECISION_CONTINUE') ? state.hvacThreads ?? [] : []) candidates.push({
    source: 'ACTIVE_GOAL', sourceOperationId: null, label: 'Continue an active HVAC decision', message: 'Continue this HVAC decision.',
    operationId: 'HVAC_DECISION_CONTINUE', interactionType: 'CONVERSATION_CONTINUE', outcomeKey: 'CONTINUE_ACTIVE_HVAC_DECISION',
    entityContext: { propertyId: input.propertyId, entityType: 'DECISION_THREAD', entityId: thread.id, contextVersion: thread.contextVersion },
    tier: 'CONTINUE', slotClass: 'CONTINUE_WORK', requiredFacts: [], reasonCodes: ['ACTIVE_DECISION_THREAD'],
    signals: { ...DEFAULT_CANDIDATE_SIGNALS, exactEntityMatch: true, activeGoalMatch: true, materiality: 2, sourceConfidence: 1 }, traits: { ...DEFAULT_CANDIDATE_TRAITS },
  });
  for (const journey of namedJourneys((state.guidanceJourneys ?? []).filter((row) => fits('GUIDANCE_JOURNEY_CONTINUE', row.issueDomain)))) candidates.push({
    source: 'ACTIVE_GOAL', sourceOperationId: null, label: journey.label, message: 'Continue this guided journey.',
    operationId: 'GUIDANCE_JOURNEY_CONTINUE', interactionType: 'CONVERSATION_CONTINUE', outcomeKey: 'CONTINUE_ACTIVE_GUIDANCE_JOURNEY',
    entityContext: { propertyId: input.propertyId, entityType: 'GUIDANCE_JOURNEY', entityId: journey.id, contextVersion: journey.contextVersion },
    tier: 'CONTINUE', slotClass: 'CONTINUE_WORK', requiredFacts: [], reasonCodes: ['ACTIVE_GUIDANCE_JOURNEY'],
    signals: { ...DEFAULT_CANDIDATE_SIGNALS, exactEntityMatch: true, activeGoalMatch: true, materiality: 1, sourceConfidence: 1 }, traits: { ...DEFAULT_CANDIDATE_TRAITS },
  });
  return candidates.map((candidate) => SuggestedNextActionCandidateSchema.parse(candidate));
}
