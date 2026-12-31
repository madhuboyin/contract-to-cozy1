// An intentionally manual step: the homeowner explicitly declares something only they can know (continuation FRD section 48). It is rare and narrow. A declaration records the actor, the time, the EXACT
// declaration text the server owns (the caller names a key, never supplies the words), the subject (journey, item, signal) and the signal version. It never stands in for a mutation, a document, a provider
// outcome, a financial decision or safety/compliance proof: only steps listed here can be declared, and each listed step is one of those low-consequence "I did / I chose" facts.

import { logger } from '../../lib/logger';
import { guidanceJourneyService } from './guidanceJourney.service';
import { getGuidanceModels } from './guidanceTypes';
import { resolveGuidanceStepBinding, type GuidanceStepRefusal } from './guidanceStepBinding';

export const MANUAL_DECLARATION_TOOL_KEY = 'guidance-overview';

type Declaration = { text: string; extra?: Record<string, unknown> };
const cleaning = (key: string, label: string): [string, Declaration] => [key, { text: `I choose: ${label}.`, extra: { selectedCleaningType: key, selectedCleaningTypeLabel: label } }];

/** step key -> declaration key -> the exact declaration. Nothing else may be declared. */
export const MANUAL_DECLARATIONS: Readonly<Record<string, Readonly<Record<string, Declaration>>>> = {
  prepare_property_access: { access_prepared: { text: 'I have prepared access to the property for this service.' } },
  select_cleaning_type: Object.fromEntries([
    cleaning('standard_clean', 'Standard recurring clean'), cleaning('deep_clean', 'One-time deep clean'),
    cleaning('move_clean', 'Move-in / move-out clean'), cleaning('post_construction', 'Post-construction clean-up'),
  ]),
};
export const MANUAL_DECLARATION_STEP_KEYS = Object.keys(MANUAL_DECLARATIONS);

/**
 * The homeowner's own estimate (owner decision 2026-12-31, reversing the one of 2026-10-01): no tool can work out what an uninsured repair, a repair an
 * inspection found, or an upgrade would cost, so the person's own figure finishes the step. It is recorded as their estimate, with where it came from, and is never presented as a market price or used as one.
 */
export const OWN_ESTIMATE_TOOL_KEY = 'service-price-radar';
export const OWN_ESTIMATE_QUESTIONS: Readonly<Record<string, { title: string; question: string }>> = {
  estimate_uninsured_cost: { title: 'What would this cost you without coverage?', question: 'About how much would this repair cost you without coverage?' },
  estimate_repair_cost: { title: 'What do you expect the repairs to cost?', question: 'About how much do you expect to pay for the repairs in this guide?' },
  estimate_improvement_cost: { title: 'What do you expect the upgrade to cost?', question: 'About how much do you expect to pay a contractor for the upgrade in this guide?' },
};
export const OWN_ESTIMATE_STEP_KEYS = Object.keys(OWN_ESTIMATE_QUESTIONS);
export const OWN_ESTIMATE_SOURCES = { CONTRACTOR: 'A contractor told me', PAST_REPAIR: 'Past work on my home', LOOKED_UP: 'I looked it up', GUESS: 'My best guess' } as const;
export type OwnEstimateSource = keyof typeof OWN_ESTIMATE_SOURCES;
export const OWN_ESTIMATE_MAX = 1_000_000;

export type DeclareResult = { ok: true } | { ok: false; reason: GuidanceStepRefusal | 'UNKNOWN_DECLARATION' | 'RECORD_FAILED' };

type Bound = Extract<Awaited<ReturnType<typeof resolveGuidanceStepBinding>>, { ok: true }>['binding'];

async function record(propertyId: string, actorUserId: string, stepId: string, binding: Bound, toolKey: string, dedupe: string, data: Record<string, unknown>): Promise<DeclareResult> {
  const step = await getGuidanceModels().guidanceJourneyStep.findFirst({ where: { id: stepId, journey: { propertyId } }, select: { journey: { select: { primarySignal: { select: { id: true, signalIntentFamily: true, updatedAt: true } } } } } });
  const signal = step?.journey.primarySignal ?? null;
  const signalVersion = signal?.updatedAt ? new Date(signal.updatedAt).toISOString() : null;
  try {
    await guidanceJourneyService.recordToolCompletion({
      propertyId, actorUserId, journeyId: binding.journeyId, inventoryItemId: binding.inventoryItemId,
      signalIntentFamily: signal?.signalIntentFamily ?? 'generic_actionable_signal', sourceToolKey: toolKey,
      sourceEntityType: 'GUIDANCE_SIGNAL', sourceEntityId: signal?.id ?? stepId, stepKey: binding.stepKey, status: 'COMPLETED' as const,
      dedupeKey: `${dedupe}:${signalVersion ?? 'none'}`,
      producedData: {
        proofId: stepId, ...data,
        subject: { journeyId: binding.journeyId, inventoryItemId: binding.inventoryItemId, signalId: signal?.id ?? null }, signalVersion,
        declaredByUserId: actorUserId, declaredAt: new Date().toISOString(),
      },
    });
    return { ok: true };
  } catch (error) {
    logger.warn({ error, stepId }, '[GUIDANCE] manual declaration failed');
    return { ok: false, reason: 'RECORD_FAILED' };
  }
}

export async function declareGuidanceStep(propertyId: string, actorUserId: string, stepId: string, declarationKey: string): Promise<DeclareResult> {
  const bound = await resolveGuidanceStepBinding(propertyId, stepId, { toolKey: MANUAL_DECLARATION_TOOL_KEY, stepKeys: MANUAL_DECLARATION_STEP_KEYS });
  if (!bound.ok) return { ok: false, reason: bound.reason };
  const declaration = MANUAL_DECLARATIONS[bound.binding.stepKey]?.[declarationKey];
  if (!declaration) return { ok: false, reason: 'UNKNOWN_DECLARATION' };
  return record(propertyId, actorUserId, stepId, bound.binding, MANUAL_DECLARATION_TOOL_KEY, `manual-declaration:${propertyId}:${stepId}:${declarationKey}`,
    { proofType: 'manual_declaration', declarationKey, declarationText: declaration.text, ...(declaration.extra ?? {}) });
}

export async function recordOwnEstimate(propertyId: string, actorUserId: string, stepId: string, amount: number, source: OwnEstimateSource): Promise<DeclareResult> {
  const bound = await resolveGuidanceStepBinding(propertyId, stepId, { toolKey: OWN_ESTIMATE_TOOL_KEY, stepKeys: OWN_ESTIMATE_STEP_KEYS });
  if (!bound.ok) return { ok: false, reason: bound.reason };
  const cents = Math.round(amount * 100);
  return record(propertyId, actorUserId, stepId, bound.binding, OWN_ESTIMATE_TOOL_KEY, `own-estimate:${propertyId}:${stepId}:${cents}:${source}`,
    { proofType: 'homeowner_estimate', homeownerEstimateCents: cents, currency: 'USD', estimateSource: source, isMarketPrice: false });
}
