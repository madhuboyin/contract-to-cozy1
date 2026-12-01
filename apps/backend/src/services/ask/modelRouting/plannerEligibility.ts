// BICC-1B.1 / BICC-UND-001 / BICC-INV-011: the model-assisted planner is the last resort. It may be considered only for a turn that the safety/boundary layer and every authored
// path declined to claim. Several authored paths (fair-housing refusal, social reply, buyer guidance, attached-document answer) are returned with the routing stage
// REMOTE_FALLBACK, so the stage alone is not enough: a decision that already carries an authored answer must never reach the provider.
import type { AskRoutingDecision } from '../askRoutingCascade';

export function plannerMayRun(decision: Pick<AskRoutingDecision, 'stage' | 'socialTurn' | 'fairHousing' | 'buyerGuidance' | 'attachedDocument'>): boolean {
  if (decision.socialTurn || decision.fairHousing || decision.buyerGuidance || decision.attachedDocument) return false;
  return decision.stage === 'REMOTE_FALLBACK' || decision.stage === 'CLARIFICATION';
}
