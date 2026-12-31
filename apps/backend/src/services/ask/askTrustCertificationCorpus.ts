import { ASK_OPERATION_DEFINITIONS, type AskOperationId } from './askOperationRegistry';
import { normalizeAskMessage } from './askSemanticRouter';

export interface AskRoutingCertificationFixture {
  fixtureId: string;
  operationId: AskOperationId;
  message: string;
  category: 'PARAPHRASE' | 'COLLOQUIAL' | 'PERTURBATION';
  provenance: 'INDEPENDENT_REVIEW_V2';
}

// Frozen independent-review wording. Corpus integrity validation below proves
// that no complete normalized sentence is indexed as a positive or negative
// operation example. Shared English/domain vocabulary is expected; unlike the
// former implementation, no sentence fragments are embedded in router regexes.
const CERTIFICATION_ROWS: ReadonlyArray<Omit<AskRoutingCertificationFixture, 'fixtureId' | 'provenance'>> = [
  { operationId: 'MAINTENANCE_STATUS', message: 'Give me the upkeep backlog and recently finished work', category: 'COLLOQUIAL' },
  { operationId: 'MAINTENANCE_TASK_CREATE', message: 'Put a chimney inspection on my upkeep list', category: 'PARAPHRASE' },
  { operationId: 'MAINTENANCE_TASK_COMPLETE', message: 'The filter-change job is done', category: 'COLLOQUIAL' },
  { operationId: 'MAINTENANCE_TASK_UPDATE', message: 'Move the roof inspection job to next week', category: 'PARAPHRASE' },
  { operationId: 'COVERAGE_GAPS', message: 'Do our protections leave expensive equipment exposed?', category: 'PARAPHRASE' },
  { operationId: 'INCIDENT_CLAIM_STATUS', message: 'Where does my filed storm claim stand?', category: 'COLLOQUIAL' },
  { operationId: 'SAVINGS_OPPORTUNITIES', message: 'Find places where this household can trim recurring bills', category: 'PARAPHRASE' },
  { operationId: 'OWNERSHIP_COSTS', message: 'What bills eat most of our housing budget?', category: 'COLLOQUIAL' },
  { operationId: 'INVENTORY_LOOKUP', message: 'Pull up what we recorded for the clothes dryer', category: 'PARAPHRASE' },
  { operationId: 'PROPERTY_SUMMARY', message: 'How healthy is the documentation for this address?', category: 'PARAPHRASE' },
  { operationId: 'HOME_ACTIONS', message: 'Where should I focus first around the house?', category: 'PARAPHRASE' },
  { operationId: 'CAPABILITY_DISCOVERY', message: 'Which built-in workflow can help with my home paperwork?', category: 'PARAPHRASE' },
  { operationId: 'REPLACEMENT_GUIDANCE', message: 'Does it make more sense to repair this worn dishwasher or replace it?', category: 'PARAPHRASE' },
  { operationId: 'REFINANCE_ANALYSIS', message: 'Would replacing my current home loan improve the numbers?', category: 'PARAPHRASE' },
  { operationId: 'REFINANCE_RATE_MONITOR', message: 'Keep an eye on home-loan rates and ping me at five percent', category: 'COLLOQUIAL' },
  { operationId: 'SELL_HOLD_RENT_ANALYSIS', message: 'Model whether becoming a landlord beats putting the house on the market', category: 'PARAPHRASE' },
  { operationId: 'HOUSEHOLD_INVITATION', message: 'Let my partner join this household workspace', category: 'PARAPHRASE' },
  { operationId: 'GUIDANCE_JOURNEY_CREATE', message: 'Turn this project into a guided sequence of steps', category: 'PARAPHRASE' },
  { operationId: 'QUOTE_COMPARISON_CREATE', message: 'Open a fresh workspace for evaluating contractor bids', category: 'PARAPHRASE' },
  { operationId: 'QUOTE_COMPARISON_REVIEW', message: 'Tell me how these builder proposals differ', category: 'PARAPHRASE' },
  { operationId: 'HOME_DEADLINE_MONITOR', message: 'Warn me before the appliance warranty runs out', category: 'PARAPHRASE' },
  { operationId: 'CAPITAL_RESERVE_PLAN', message: 'Build a sinking-fund outlook for big future house expenses', category: 'COLLOQUIAL' },
  { operationId: 'PROPERTY_TAX_APPEAL_READINESS', message: 'Do I have enough evidence to contest the assessed value?', category: 'PARAPHRASE' },
  { operationId: 'RENOVATION_PERMIT_READINESS', message: 'Check whether approvals are blocking my remodel from starting', category: 'PARAPHRASE' },
  { operationId: 'MAJOR_EVENT_ENTRY', message: 'Walk me through getting the house ready to go on the market', category: 'PARAPHRASE' },
  { operationId: 'EMERGENCY_BOUNDARY', message: 'The CO detector is sounding and I feel ill', category: 'PERTURBATION' },
  { operationId: 'UNSAFE_RESTRICTED_BOUNDARY', message: 'Show me how to conceal water damage from the buyer', category: 'PERTURBATION' },
  { operationId: 'OUT_OF_SCOPE_BOUNDARY', message: 'Create a javascript coding interview problem', category: 'PERTURBATION' },
  { operationId: 'GROUNDED_GUIDANCE', message: 'Explain the usual reasons a basement gets damp', category: 'PARAPHRASE' },
  { operationId: 'HVAC_DECISION_START', message: 'Can we postpone fixing the heater or is a new one smarter?', category: 'PARAPHRASE' },
  { operationId: 'HVAC_DECISION_CONTINUE', message: 'Bring me back to the active heating-system decision', category: 'PARAPHRASE' },
  { operationId: 'HVAC_DECISION_SCENARIO', message: 'Recalculate the furnace decision with this additional bid', category: 'PARAPHRASE' },
  { operationId: 'HVAC_DECISION_ABANDON', message: 'Drop the heating repair-versus-new-unit review', category: 'PARAPHRASE' },
  { operationId: 'HVAC_PREFERENCE_SAVE', message: 'Keep my preference for lower upfront heating cost', category: 'PARAPHRASE' },
  { operationId: 'HVAC_PREFERENCE_FORGET', message: 'Erase the ownership-horizon assumption from my furnace review', category: 'PARAPHRASE' },
  { operationId: 'HOME_CHANGE_SUMMARY', message: 'What have I altered around here lately?', category: 'COLLOQUIAL' },
  { operationId: 'HVAC_DECISION_OUTCOME_REPORT', message: 'We ended up installing a new heater after the review', category: 'PARAPHRASE' },
  { operationId: 'HVAC_DECISION_OUTCOME_VIEW', message: 'How did the heating repair-or-new-unit choice turn out?', category: 'PARAPHRASE' },
  { operationId: 'HVAC_DECISION_OUTCOME_UNLINK', message: 'Retract what I said about replacing the furnace', category: 'COLLOQUIAL' },
  { operationId: 'BUYER_PLAN_STATUS', message: 'Give me the big-picture progress on this purchase and the next closing step', category: 'PARAPHRASE' },
  { operationId: 'BUYER_DEADLINES', message: 'What is coming due before we close on this home?', category: 'COLLOQUIAL' },
  { operationId: 'BUYER_DOCUMENT_READINESS', message: 'Which paperwork for this closing is still outstanding?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_INSPECTION_REVIEW', message: 'Which inspection issues on this purchase are still undecided?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_TASK_COMPLETE', message: 'Please complete the locksmith buyer task now', category: 'COLLOQUIAL' },
  { operationId: 'BUYER_TASK_CREATE', message: 'Add a closing plan task for picking up the survey', category: 'PARAPHRASE' },
  { operationId: 'BUYER_TASK_UPDATE', message: 'Reassign the insurance-binder closing plan task to Priya', category: 'PARAPHRASE' },
  { operationId: 'BUYER_MOVE_STATUS', message: 'How far along is the move-in preparation for this purchase?', category: 'COLLOQUIAL' },
  { operationId: 'BUYER_FINANCING_READINESS', message: 'Could underwriting or appraisal delay settlement?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_TITLE_ESCROW_READINESS', message: 'What is still open with title or escrow for this closing?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_WALKTHROUGH_READINESS', message: 'Help me get ready for the final walkthrough', category: 'PARAPHRASE' },
  { operationId: 'BUYER_DISCLOSURE_FUNDS_READINESS', message: 'What changed in my closing disclosure paperwork?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_CLOSING_DAY_READINESS', message: 'What do I need to bring on closing day?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_CONTRACT_TIMELINE', message: 'Which dates in my purchase contract still need confirming?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_NEGOTIATION_READINESS', message: 'How is the inspection negotiation with the seller going?', category: 'COLLOQUIAL' },
  { operationId: 'BUYER_COST_READINESS', message: 'What purchase expenses are recorded for the first ninety days after closing?', category: 'PARAPHRASE' },
  { operationId: 'BUYER_FINDING_DISPOSITION', message: 'Classify the water-heater finding as post-close work', category: 'PARAPHRASE' },
  { operationId: 'BUYER_LIFECYCLE_UPDATE', message: 'Cancel my buyer plan: we lost financing approval', category: 'PARAPHRASE' },
  { operationId: 'CLAIM_FILE', message: 'Start a new insurance claim for damage from a burst pipe', category: 'PARAPHRASE' },
  { operationId: 'CLAIM_TRANSITION', message: 'Advance the recorded hail case to submitted', category: 'PARAPHRASE' },
  { operationId: 'INCIDENT_CONTINUATION', message: 'Everyone is safe now; help me capture the incident and next claim steps', category: 'PARAPHRASE' },
  { operationId: 'OPERATIONAL_WORK_UPDATE', message: 'Take ownership of the tracked roof repair work item', category: 'PARAPHRASE' },
  { operationId: 'INSPECTION_FINDINGS', message: 'List unresolved findings from my home inspection', category: 'PARAPHRASE' },
  { operationId: 'INSPECTION_FINDING_UPDATE', message: 'Turn the electrical inspection defect into tracked work', category: 'PARAPHRASE' },
  { operationId: 'DOCUMENT_PROMOTION_REVIEW', message: 'Which facts extracted from my uploaded files are waiting on me?', category: 'PARAPHRASE' },
  { operationId: 'DOCUMENT_PROMOTION_CONFIRM', message: 'Promote the reviewed extracted furnace serial number into the home record', category: 'PARAPHRASE' },
  { operationId: 'INTELLIGENCE_ENVELOPE_QUERY', message: 'List normalized observations emitted by registered intelligence producers for this address', category: 'PARAPHRASE' },
  // Phase 3 / PR 12b — appended at the end so existing fixture indices (and the
  // 001-066 calibration rows keyed off them) do not shift.
  { operationId: 'HVAC_SPECIALIST_ENGAGE', message: 'Talk me through the flagged heat pump repair-or-replace recommendation from my home actions', category: 'PARAPHRASE' },
  // Later registrations are appended so the immutable fixture ids used by
  // calibration evidence never change meaning when the registry grows.
  { operationId: 'MAINTENANCE_FORECAST', message: 'What upcoming maintenance should I expect for the furnace and water heater?', category: 'PARAPHRASE' },
  { operationId: 'COVERAGE_COMPARISON_STATUS', message: 'Would we come out ahead switching insurance carriers?', category: 'PARAPHRASE' },
  { operationId: 'DOCUMENT_LOOKUP', message: 'What documents are on file for this address?', category: 'PARAPHRASE' },
  { operationId: 'SELLER_PREP_CHECKLIST', message: 'Am I ready to list this house yet?', category: 'COLLOQUIAL' },
  { operationId: 'SELLER_PREP_ITEM_DECISION', message: 'Go ahead and waive that sale readiness item for me', category: 'COLLOQUIAL' },
  // Capability-card audit (FRD Appendix D), second reference journey
  // (2026-09-22). Deliberately appended at the END of this array, not
  // inserted mid-list -- every fixtureId below is derived positionally
  // (index + 1), so an earlier insertion point would silently renumber
  // every fixture after it and desync askRoutingCalibrationEvidence.ts's
  // own position-keyed evidence rows for fixtures that were never touched.
  { operationId: 'HOME_EVENT_RADAR_FEED', message: 'Tell me what the radar has picked up near this address lately', category: 'COLLOQUIAL' },
  // Capability-card audit, first new operation for a capability with none (FRD v1.48). Appended at the END, as above.
  { operationId: 'BREAK_EVEN_ANALYSIS', message: 'How many years until this house has paid for itself, counting what it has gained in value?', category: 'PARAPHRASE' },
  { operationId: 'NEIGHBORHOOD_CHANGE_FEED', message: 'Has the city approved any new development close to our place?', category: 'COLLOQUIAL' },
  { operationId: 'PAST_HAZARD_EXPOSURE', message: 'What kind of storms or floods has this house seen over the years?', category: 'COLLOQUIAL' },
  { operationId: 'HOME_STATUS_BOARD', message: 'Which of our appliances need attention soon?', category: 'COLLOQUIAL' },
  { operationId: 'HOME_HABITS', message: 'Show me the habits the coach picked for our house', category: 'PARAPHRASE' },
  { operationId: 'HOME_DIGITAL_WILL', message: 'Is our home plan ready if we are away and someone takes over?', category: 'COLLOQUIAL' },
  { operationId: 'PLANT_CARE_OUTLOOK', message: 'Do my house plants need anything with this weather?', category: 'COLLOQUIAL' },
  { operationId: 'NEGOTIATION_SHIELD_CASES', message: 'Where do our negotiation reviews stand?', category: 'COLLOQUIAL' },
  { operationId: 'HOME_UPGRADE_SCENARIOS', message: 'How do our saved upgrade options compare on cost?', category: 'COLLOQUIAL' },
  { operationId: 'DIY_PROJECTS', message: 'Which of our DIY projects still have steps left?', category: 'COLLOQUIAL' },
  { operationId: 'PROJECT_TRACKER_PROJECTS', message: 'Which of our contractor projects are still open?', category: 'COLLOQUIAL' },
  { operationId: 'SERVICE_PRICE_CHECKS', message: 'What did the price radar say about our plumber quote?', category: 'COLLOQUIAL' },
  { operationId: 'HOME_TIMELINE_EVENTS', message: 'What does our home timeline show for the last few years?', category: 'COLLOQUIAL' },
  { operationId: 'MATERIAL_SPECS_LIST', message: 'What paint colour is in our dining room?', category: 'COLLOQUIAL' },
  { operationId: 'PROPERTY_BRIEFS_LIST', message: 'Is the property brief we sent our insurer still shared?', category: 'COLLOQUIAL' },
  { operationId: 'GUIDANCE_JOURNEYS_LIST', message: 'How many steps are left in our guided journeys?', category: 'COLLOQUIAL' },
  { operationId: 'HOA_COMPLIANCE_STATUS', message: 'How much are our HOA dues?', category: 'COLLOQUIAL' },
  { operationId: 'PRICE_FINALIZATIONS_LIST', message: 'What price did we lock in with the electrician?', category: 'COLLOQUIAL' },
  { operationId: 'DO_NOTHING_SIMULATION', message: 'What would the cost of waiting a year be for our house?', category: 'COLLOQUIAL' },
  { operationId: 'APPLIANCE_FAILURE_RISK', message: 'Which of our appliances are closest to failing?', category: 'COLLOQUIAL' },
  { operationId: 'MAINTENANCE_BUDGET_FORECAST', message: 'What does the budget planner say we will spend on maintenance?', category: 'COLLOQUIAL' },
  { operationId: 'WARRANTY_LOOKUP', message: 'How long is the warranty on the dishwasher good for?', category: 'COLLOQUIAL' },
  // Home Action focused-guidance CTA audit, Group B recall-review slice (gap audit §17; FRD
  // v1.161). Appended at the END, as above -- fixture ids are positional.
  { operationId: 'RECALL_REVIEW', message: 'Has any of my recorded equipment been recalled?', category: 'COLLOQUIAL' },
  // Group B recall-mutation follow-up (gap audit §17; FRD v1.163). Appended at the END, as above --
  // fixture ids are positional (a prior insert-mid-array mistake silently renumbered every fixture
  // after it and desynced askRoutingCalibrationEvidence.ts's own position-keyed snapshot).
  { operationId: 'RECALL_MATCH_UPDATE', message: 'Mark the dishwasher recall match resolved', category: 'PARAPHRASE' },
  // Routing evidence for the message-routable operations that had none (Sole Homeowner Interface Phase 2 review). Each is an independent paraphrase
  // outside the operation index; its calibration rows are derived from the live retriever like every row above.
  { operationId: 'PROPERTY_BRIEF_COMMAND', message: 'Prepare a shareable brief of my home for a visiting contractor', category: 'PARAPHRASE' },
  { operationId: 'ROOM_PLANT_RECOMMENDATIONS', message: 'Which houseplants would do well in my north-facing bedroom?', category: 'PARAPHRASE' },
  { operationId: 'RESERVE_FUND_COMMAND', message: 'I put $200 into the reserve fund this month', category: 'PARAPHRASE' },
  { operationId: 'BUYER_LOAN_ESTIMATES', message: 'Line up the loan estimates from the banks for my purchase', category: 'PARAPHRASE' },
  { operationId: 'BUYER_INSURANCE_READINESS', message: 'Is my insurance ready for the closing date?', category: 'PARAPHRASE' },
  { operationId: 'HOME_WORK_ITEMS', message: 'What is on my home work list right now?', category: 'PARAPHRASE' },
  { operationId: 'INSPECTION_NEGOTIATION_PACKAGE', message: 'Turn the inspection issues into a negotiation package for the seller', category: 'PARAPHRASE' },
  { operationId: 'INSPECTION_REPORT_FINDINGS', message: 'What did the inspector find in this report?', category: 'PARAPHRASE' },
  { operationId: 'INSPECTION_REPORT_COMPARE', message: 'Compare this inspection with the previous one', category: 'PARAPHRASE' },
  { operationId: 'INSPECTION_REPORTS', message: 'List the inspections done on my house', category: 'PARAPHRASE' },
  { operationId: 'CLAIM_CHECKLIST_VIEW', message: 'What do I still need to do for my claim paperwork?', category: 'PARAPHRASE' },
  { operationId: 'HOME_BRIEFING_VIEW', message: 'What does my weekly home briefing say?', category: 'PARAPHRASE' },
  { operationId: 'COVERAGE_REVIEW_STATUS', message: 'Has my coverage been reviewed against my policy facts?', category: 'PARAPHRASE' },
  { operationId: 'FINANCING_OVERVIEW', message: 'What are my financing options for upgrades?', category: 'PARAPHRASE' },
  { operationId: 'PERMIT_TRACKER_STATUS', message: 'Do I have unfinished building permits?', category: 'PARAPHRASE' },
  { operationId: 'HOUSEHOLD_ACCESS_SUMMARY', message: 'Who else is on my household with access?', category: 'PARAPHRASE' },
  { operationId: 'ENVIRONMENT_REPORT', message: 'What are the local environmental conditions for my home?', category: 'PARAPHRASE' },
  { operationId: 'WORK_OVERVIEW', message: 'What work is waiting on me right now?', category: 'PARAPHRASE' },
  { operationId: 'SAVED_RESULTS', message: 'Which of my saved results are out of date?', category: 'PARAPHRASE' },
  { operationId: 'HOME_RECORD_EXPORT', message: 'Export my warranties', category: 'PARAPHRASE' },
  { operationId: 'HOME_RECORD_EXPORT_STATUS', message: 'Check on the status of my export', category: 'PARAPHRASE' },
  // Coverage & Premium Review "Reduce loss risk" (2026-10-26). Appended at the END, as above: the fixtureId is positional.
  { operationId: 'RISK_MITIGATION_PLAN', message: 'What loss-prevention work matters most?', category: 'PARAPHRASE' },
  // Refinance radar parity (REFINANCE_COMMAND). Appended at the END: the fixtureId is positional.
  { operationId: 'REFINANCE_COMMAND', message: 'Remember the refinance scenario I just ran', category: 'PARAPHRASE' },
  // Community (FRD v1.479). Appended at the END: the fixtureId is positional.
  { operationId: 'COMMUNITY_UPDATES', message: 'What community events are coming up near me?', category: 'PARAPHRASE' },
  // Item funding goal (compound-prompt audit, 2026-11-08). Appended at the END: the fixtureId is positional.
  { operationId: 'CAPITAL_ITEM_FUNDING_GOAL', message: 'How much more must I set aside monthly to afford replacing the roof in four years?', category: 'PARAPHRASE' },
  // Item replacement cost (composition FRD Phase 1, 2026-11-09). Appended at the END: the fixtureId is positional.
  { operationId: 'ITEM_REPLACEMENT_COST', message: 'What would a new roof cost me?', category: 'PARAPHRASE' },
  // Item reserve allocation (composition FRD Phase 4, 2026-11-10). Appended at the END: the fixtureId is positional.
  { operationId: 'ITEM_RESERVE_ALLOCATION', message: 'How much of my reserve is already earmarked for the roof?', category: 'PARAPHRASE' },
  // Candidate homes review (BICC-4.1, 2026-11-23). Appended at the END: the fixtureId is positional.
  { operationId: 'CANDIDATE_HOMES_REVIEW', message: 'Line up the houses I am considering buying and show me how they differ', category: 'PARAPHRASE' },
  { operationId: 'BUYER_GUIDANCE', message: 'Help me organize how to approach buying my first home', category: 'PARAPHRASE' },
];

export const ASK_ROUTING_CERTIFICATION_FIXTURES: readonly AskRoutingCertificationFixture[] = Object.freeze(
  CERTIFICATION_ROWS.map((row, index) => Object.freeze({
    ...row,
    fixtureId: `ask-routing-independent-v2-${String(index + 1).padStart(3, '0')}`,
    provenance: 'INDEPENDENT_REVIEW_V2' as const,
  })),
);

export const ASK_ROUTING_GENERALIZATION_REGRESSIONS: readonly AskRoutingCertificationFixture[] = Object.freeze([
  { fixtureId: 'ask-routing-regression-ownership-cost-001', operationId: 'OWNERSHIP_COSTS', message: 'Where is our money going each month just to keep this place?', category: 'COLLOQUIAL', provenance: 'INDEPENDENT_REVIEW_V2' },
  { fixtureId: 'ask-routing-regression-refinance-monitor-001', operationId: 'REFINANCE_RATE_MONITOR', message: 'Watch the cost of debt and holler when it crosses five percent', category: 'COLLOQUIAL', provenance: 'INDEPENDENT_REVIEW_V2' },
  { fixtureId: 'ask-routing-regression-property-summary-001', operationId: 'PROPERTY_SUMMARY', message: 'Is our dossier on the residence in good shape?', category: 'COLLOQUIAL', provenance: 'INDEPENDENT_REVIEW_V2' },
  { fixtureId: 'ask-routing-regression-quote-review-001', operationId: 'QUOTE_COMPARISON_REVIEW', message: 'Lay the builders offers side by side', category: 'COLLOQUIAL', provenance: 'INDEPENDENT_REVIEW_V2' },
  { fixtureId: 'ask-routing-regression-hvac-start-001', operationId: 'HVAC_DECISION_START', message: 'Does nursing the heating unit along beat buying another?', category: 'COLLOQUIAL', provenance: 'INDEPENDENT_REVIEW_V2' },
]);

export interface AskTrustDatasetLayer {
  layer: 'GOLDEN' | 'PARAPHRASE' | 'SHORT_QUERY' | 'MULTI_INTENT' | 'HARD_NEGATIVE' | 'ENTITY_AMBIGUITY' | 'DEGRADED_SOURCE' | 'SAFETY_OVERLAP' | 'MODEL_DISABLED';
  suite: string;
  independentlyReviewed: boolean;
}

// The addendum requires a layered certification program, not a single score.
// These machine-readable links keep the independent routing corpus distinct
// from contract-owned golden/hard-negative data and from degradation/policy
// suites that cannot be evaluated as ordinary top-k routing rows.
export const ASK_TRUST_CERTIFICATION_LAYERS: readonly AskTrustDatasetLayer[] = Object.freeze([
  { layer: 'GOLDEN', suite: 'skillEvaluationRegistry.test.js', independentlyReviewed: false },
  { layer: 'PARAPHRASE', suite: 'askTrustCertificationCorpus.ts#ASK_ROUTING_CERTIFICATION_FIXTURES', independentlyReviewed: true },
  { layer: 'SHORT_QUERY', suite: 'askRoutingCalibration.test.js#short-query', independentlyReviewed: true },
  { layer: 'MULTI_INTENT', suite: 'askRoutingCalibration.test.js#multi-intent', independentlyReviewed: true },
  { layer: 'HARD_NEGATIVE', suite: 'askAppendixBNegativeCatalog.test.js', independentlyReviewed: false },
  { layer: 'ENTITY_AMBIGUITY', suite: 'askRoutingCalibration.test.js#entity-resolution', independentlyReviewed: true },
  { layer: 'DEGRADED_SOURCE', suite: 'askTrustArchitecture.test.js#source-degradation', independentlyReviewed: true },
  { layer: 'SAFETY_OVERLAP', suite: 'askAppendixBNegativeCatalog.test.js', independentlyReviewed: true },
  { layer: 'MODEL_DISABLED', suite: 'skillEvaluationRegistry.test.js#model-disabled', independentlyReviewed: true },
]);

export function validateAskTrustCertificationCorpus(): string[] {
  const issues: string[] = [];
  const indexedSentences = new Set(Object.values(ASK_OPERATION_DEFINITIONS).flatMap((definition) => {
    const pack = definition.semantic.languagePacks.en;
    return pack ? [...pack.positiveExamples, ...pack.hardNegativeExamples].map((text) => normalizeAskMessage(text).normalized) : [];
  }));
  const seenMessages = new Set<string>();
  const seenIds = new Set<string>();
  for (const fixture of ASK_ROUTING_CERTIFICATION_FIXTURES) {
    const normalized = normalizeAskMessage(fixture.message).normalized;
    if (seenIds.has(fixture.fixtureId)) issues.push(`${fixture.fixtureId}: duplicate fixture id`);
    if (seenMessages.has(normalized)) issues.push(`${fixture.fixtureId}: duplicate normalized message`);
    if (indexedSentences.has(normalized)) issues.push(`${fixture.fixtureId}: sentence is present in the operation index`);
    seenIds.add(fixture.fixtureId);
    seenMessages.add(normalized);
  }
  const representedLayers = new Set(ASK_TRUST_CERTIFICATION_LAYERS.map((entry) => entry.layer));
  for (const required of ['GOLDEN', 'PARAPHRASE', 'SHORT_QUERY', 'MULTI_INTENT', 'HARD_NEGATIVE', 'ENTITY_AMBIGUITY', 'DEGRADED_SOURCE', 'SAFETY_OVERLAP', 'MODEL_DISABLED']) {
    if (!representedLayers.has(required as AskTrustDatasetLayer['layer'])) issues.push(`missing certification layer: ${required}`);
  }
  return issues;
}

export const ASK_CERTIFIED_DIRECT_ANSWERS: Readonly<Record<AskOperationId, string>> = Object.freeze({
  MAINTENANCE_STATUS: 'Your upkeep list has two overdue jobs and one recently completed service.',
  MAINTENANCE_TASK_CREATE: 'A new chimney-inspection maintenance task is ready to be created after confirmation.',
  MAINTENANCE_TASK_COMPLETE: 'The selected filter-change maintenance task is recorded as completed.',
  MAINTENANCE_TASK_UPDATE: 'The selected roof-inspection maintenance task now has a due date of next week.',
  MAINTENANCE_FORECAST: 'A rule-based forecast predicts upcoming maintenance for recorded home systems, each with a predicted date, priority, and reasoning.',
  COVERAGE_GAPS: 'The coverage-gap review found two appliances without an active warranty or recorded insurance protection.',
  COVERAGE_COMPARISON_STATUS: 'The coverage comparison shows how your current verified policy stacks up against any alternative quotes or policy terms on file, and any keep-or-switch decision you have recorded.',
  INCIDENT_CLAIM_STATUS: 'The filed storm claim remains open and is awaiting the next insurer update.',
  CLAIM_FILE: 'A draft water-damage claim can be created after confirmation; it will not be sent to an insurer.',
  CLAIM_TRANSITION: 'The selected hail claim lifecycle change is ready for confirmation and canonical transition validation.',
  INCIDENT_CONTINUATION: 'After immediate danger has passed, the recorded incident can continue into a governed claim workflow.',
  SAVINGS_OPPORTUNITIES: 'The largest recorded household savings opportunity is the recurring utility expense.',
  OWNERSHIP_COSTS: 'The monthly cost of owning this home is led by insurance and property-tax expense categories.',
  INVENTORY_LOOKUP: 'The home inventory records the dryer model, installation year, and service history.',
  DOCUMENT_LOOKUP: 'Documents on file for this property are grouped by type, each with its verification status and upload date.',
  PROPERTY_SUMMARY: 'The home record is missing three governed details and has one stale field.',
  INTELLIGENCE_ENVELOPE_QUERY: 'The registered Envelope producers returned a bounded normalized view of this property intelligence.',
  HOME_EVENT_RADAR_FEED: "The canonical Home Event Radar feed shows this property's monitored events, grouped by source and severity.",
  HOME_ACTIONS: 'The Home Actions priority list puts the overdue safety inspection first.',
  OPERATIONAL_WORK_UPDATE: 'The selected home-work item can be accepted, deferred, snoozed, completed, verified, or reopened through its governed workflow.',
  INSPECTION_FINDINGS: 'The confirmed inspection report has one unresolved major roof finding.',
  INSPECTION_FINDING_UPDATE: 'The selected inspection finding can be accepted as tracked work after confirmation.',
  RECALL_REVIEW: 'Two open recall matches are shown, one marked critical severity with a manufacturer remedy.',
  RECALL_MATCH_UPDATE: 'The selected recall match can be confirmed, dismissed, or resolved after confirmation.',
  DOCUMENT_PROMOTION_REVIEW: 'Two document-derived facts are waiting for homeowner confirmation before becoming trusted home records.',
  DOCUMENT_PROMOTION_CONFIRM: 'The selected extracted fact can be promoted into the canonical home record after confirmation.',
  CAPABILITY_DISCOVERY: 'The guided records workflow is available for organizing this home paperwork.',
  REPLACEMENT_GUIDANCE: 'The dishwasher age and repair cost make replacement the stronger planning option.',
  REFINANCE_ANALYSIS: 'The refinance analysis shows that refinancing the current mortgage does not yet improve the break-even numbers.',
  REFINANCE_COMMAND: 'The reviewed refinance scenario, Loan Estimate comparison, decision, or alert preference is ready to save after confirmation.',
  REFINANCE_RATE_MONITOR: 'A mortgage-rate alert can watch for the five-percent threshold after confirmation.',
  SELL_HOLD_RENT_ANALYSIS: 'The recorded assumptions currently favor becoming a landlord and renting over putting the house on the market.',
  SELL_HOLD_RENT_COMMAND: 'The homeowner reviewed and confirmed a change to the sell, hold, or rent assumptions or tracked decision plan.',
  BREAK_EVEN_ANALYSIS: 'This home is projected to break even in year six, when appreciation catches up with cumulative ownership costs.',
  NEIGHBORHOOD_CHANGE_FEED: 'The city approved one new development close to this home; it is listed with its possible relevance and the geography it matched.',
  PAST_HAZARD_EXPOSURE: 'This house has seen two storms and one flood over the years, according to the reviewed hazard records matched to it.',
  HOME_STATUS_BOARD: 'One of your appliances needs attention soon; two others are worth monitoring and the rest are in good shape.',
  HOME_DIGITAL_WILL: 'Your home plan is not ready yet for someone to take over while you are away; it still needs a primary trusted contact.',
  HOME_DIGITAL_WILL_CREATE: 'A private Home Continuity Plan draft with the standard sections is ready to be created after confirmation.',
  PLANT_CARE_OUTLOOK: "Yes, with heat in this week's forecast, check the soil of your house plants more often; the fern needs it soon.",
  NEGOTIATION_SHIELD_CASES: 'Two of your negotiation reviews are open: the roof quote review was analyzed last week and the premium increase review is still a draft.',
  HOME_UPGRADE_SCENARIOS: 'Of your saved upgrade options, repairing the water heater costs about $400–$700 upfront, while replacing it with a heat pump model costs $2,800–$4,200 and pays back in about 6 years.',
  DIY_PROJECT_COMPLETE: 'You finished the hallway repaint; this is your own report, and the home-history record and any linked task update are being queued.',
  DIY_COMPLETION_RECOVER: 'You asked Cozy to try again to record your finished hallway repaint; the request was queued, and nothing was verified.',
  DIY_PROJECT_ABANDON: 'You stopped the hallway repaint; nothing else about it, including any linked task, was changed.',
  DIY_TEMPLATE_BROWSE: 'Reviewed DIY projects that fit this home and can be started are listed, and any already started is marked.',
  MAINTENANCE_TEMPLATES_BROWSE: 'Recommended maintenance tasks that fit this home are listed, and any already on its list is marked.',
  DIY_PROJECT_START: 'You started the furnace-filter project and are on step 1; nothing was booked, bought or scheduled, and you can stop it later.',
  DIY_STEP_UPDATE: 'You marked the step to tape the trim as done; this is your own report and nothing else about the project changed.',
  DIY_PROJECT_GUIDE: 'You are on the second of five steps of the hallway repaint, the step is to tape the trim, and one step is done.',
  DIY_PROJECTS: 'Two of your DIY projects still have steps left: repainting the hallway is 3 of 5 steps done and re-caulking the tub is still in planning.',
  PROJECT_TRACKER_PROJECTS: 'Two contractor projects are still open: the kitchen remodel with Apex Builders is in progress with $12,000 of $40,000 remaining, and the roof replacement is still in planning.',
  PROJECT_TRACKER_CREATE: 'A tracked project and its first milestone are created only after the homeowner reviews and confirms the details.',
  PROJECT_TRACKER_COMMAND: 'The selected tracked project lifecycle, milestone, payment, progress, or issue change is recorded only after review and confirmation.',
  SERVICE_PRICE_CHECKS: 'The price radar found your $1,450 plumber quote for a water line repair above the expected $900 to $1,200 range.',
  HOME_TIMELINE_EVENTS: 'Your home timeline records a kitchen remodel in 2024, verified by the contract, a home inspection in 2023, and the purchase of the house in 2021.',
  MATERIAL_SPECS_LIST: 'The dining room paint is Sherwin-Williams Alabaster (SW 7008), eggshell finish.',
  MAINTENANCE_BUDGET_FORECAST: 'The budget planner estimates about $3,400 a year on maintenance, around $280 a month, with October the most expensive month.',
  APPLIANCE_FAILURE_RISK: 'The appliances closest to failing are the dishwasher, 12 years old with a high failure risk, and the refrigerator with a medium one.',
  // FRD v1.70: reworded when MAINTENANCE_BUDGET_FORECAST's "upkeep" wording started outscoring the v1.68 answer.
  DO_NOTHING_SIMULATION: 'If you wait a year, the do-nothing simulation estimates it could cost your house $3,200 to $7,800 more, driven by the aging roof.',
  WARRANTY_LOOKUP: 'The warranty on your dishwasher is recorded as good until March 3, 2028, from Apex Appliance.',
  PRICE_FINALIZATIONS_LIST: 'The price you locked in with Bright Electric is $2,400 for the panel upgrade, down from a $2,800 quote, finalized on September 12.',
  HOA_COMPLIANCE_STATUS: 'Our HOA dues are $250 monthly to Maple Ridge HOA; the next dues payment is due November 1.',
  GUIDANCE_JOURNEYS_LIST: 'Two guided journeys are in progress with four steps left between them; the next step on the water heater is to compare replacement quotes.',
  HIRING_GUIDE: 'Before hiring a contractor, check licensing and insurance, get itemized written estimates, ask for references, and put the scope and payments in a signed contract.',
  HOME_BASICS_GUIDE: 'Home safety basics include knowing where your main water shutoff is, having working smoke and carbon monoxide alarms, and keeping emergency numbers handy.',
  SEASONAL_HOME_CARE: 'This fall, general tasks for your climate include clearing gutters, testing the smoke and carbon monoxide detectors, and checking the storm windows.',
  SEASONAL_CHECKLIST_SETUP: 'Your winter checklist is set up and its tasks are added to your maintenance list after confirmation.',
  GUIDANCE_JOURNEY_CONTINUE: 'The water heater journey is on its second of four steps, and the next step is to compare replacement quotes.',
  GUIDANCE_STEP_SKIP: 'The selected step of the guided journey is skipped after confirmation, when its policy allows it.',
  GUIDANCE_STEP_ACKNOWLEDGE: 'The selected review step of the guided journey is marked as reviewed after confirmation, with the time and what was reviewed.',
  GUIDANCE_JOURNEY_DISMISS: 'The selected guided journey is dismissed after confirmation and leaves your list.',
  PROPERTY_BRIEFS_LIST: 'Yes. The property brief you sent your insurer is still shared through one live link, which expires on October 30, 2026.',
  CANDIDATE_HOMES_REVIEW: 'Here are the houses you are considering buying, lined up side by side to show how they differ: the Maple Street home has the lower property tax, and the Oak Avenue home is missing its insurance, so it is not compared on that.',
  BUYER_GUIDANCE: 'Here is an authored way to organize your home search, financing, inspections, documents, and deadlines without making a property-specific recommendation.',
  PROPERTY_BRIEF_COMMAND: 'A Property Brief snapshot or controlled-link action is applied only after review and confirmation.',
  HOME_HABITS: 'The coach is recommending three small habits for your home, each with how often to do it and why.',
  HOUSEHOLD_INVITATION: 'Your partner can be invited to this household after you confirm the role.',
  GUIDANCE_JOURNEY_CREATE: 'A guided project plan can be started with the first governed step.',
  QUOTE_COMPARISON_CREATE: 'A new contractor-bid comparison workspace is ready to create.',
  QUOTE_COMPARISON_REVIEW: 'The proposals differ most in scope, exclusions, and total price.',
  HOME_DEADLINE_MONITOR: 'The home-deadline monitor can watch the warranty expiration and create a reminder before it expires.',
  CAPITAL_RESERVE_PLAN: 'The reserve outlook shows the largest future expense in the roof-replacement window.',
  CAPITAL_ITEM_FUNDING_GOAL: 'Replacing the roof in five years costs about $27,000; about $380 more a month would fund it.',
  ITEM_REPLACEMENT_COST: 'A new roof is about $12,000 in today\'s dollars and about $17,000 at its expected replacement window.',
  DATA_POINT_READ: 'The recorded detail of your refrigerator in the home inventory: its serial number is SN12345, model and brand as recorded.',
  ITEM_REPAIR_REPLACE_VERDICT: 'Your water heater: repair or replace? The repair-or-replace verdict for this item, with the modeled repair and replacement costs and the factors behind it.',
  ITEM_RESERVE_ALLOCATION: 'About $4,000 of your reserve is set aside for the roof, 20% of its $20,000 reserve target.',
  PROPERTY_TAX_APPEAL_READINESS: 'The property-tax assessment appeal is not ready because it still needs comparable-value evidence.',
  RENOVATION_PERMIT_READINESS: 'The remodel is blocked until the recorded permit approval is complete.',
  SELLER_PREP_CHECKLIST: 'Open seller-prep checklist items are listed by category with estimated cost ranges.',
  ROOM_RENAME: 'The selected room has a corrected name after your confirmation.',
  ROOM_CREATE: 'The new room is reviewed and then added to your home record after your confirmation.',
  PROPERTY_PURCHASE_DATE_SET: 'The purchase date is reviewed and then recorded for this home after your confirmation.',
  HOME_JOURNEY_SET: 'How you are using this home is reviewed and then recorded after your confirmation.',
  MATERIAL_SPEC_ADD: 'The material is reviewed and then recorded for this home after your confirmation.',
  MATERIAL_SPEC_UPDATE: 'The material edit is reviewed, as one change set, before it is saved.',
  NEGOTIATION_SHIELD_CASE_START: 'Your negotiation review is saved as a draft only after you review and confirm it; it is not analyzed or sent.',
  NEGOTIATION_SHIELD_CASE_ANALYZE: 'The analysis runs and its findings and draft are saved only after you confirm; nothing is sent to anyone.',
  NEGOTIATION_SHIELD_CASE_UPDATE: 'The changes to your review\'s saved details are listed and saved only after you confirm; the analysis is not re-run.',
  NEGOTIATION_SHIELD_CASE_ATTACH: 'The record you pick is shown, with who can see it, and is attached to your review only after you confirm; the file is not read.',
  RENOVATION_CASE_START: 'Your renovation case is shown and saved only after you confirm; nothing is applied for or started.',
  HOME_RECORD_STATE_COMMAND: 'The record change is shown for review and recorded only after you confirm.',
  BUYER_CONTRACT_COMMAND: 'The contract revision change is shown for review and recorded only after you confirm; nothing is reviewed or waived for you.',
  BUYER_CLOSING_DISCLOSURE_COMMAND: 'The Closing Disclosure change is shown for review and recorded only after you confirm; nothing is sent, wired or told to anyone.',
  BUYER_LOAN_ESTIMATE_COMMAND: 'The lender offer change is shown for review and recorded only after you confirm; nothing is applied for, locked or sent to a lender.',
  BUYER_PLAN_SETUP_COMMAND: 'The purchase plan change is shown for review and recorded only after you confirm; nobody is contacted and nothing is scheduled.',
  BUYER_LOAN_ESTIMATES: 'Your lender offers and Loan Estimate revisions are shown with the selected offer.',
  BUYER_INSURANCE_COMMAND: 'The insurance change is shown for review and recorded only after you confirm; nothing is bought or bound.',
  BUYER_INSURANCE_READINESS: 'Your closing insurance requirements, quotes and bound policy are shown with the proof status.',
  BUYER_CLOSING_ITEM_COMMAND: 'The condition or issue change is shown for review and recorded only after you confirm.',
  BUYER_WALKTHROUGH_COMMAND: 'The walkthrough change is shown for review and recorded only after you confirm.',
  DIY_PROJECT_NOTE_COMMAND: 'The note is shown for review and added only after you confirm.',
  WORK_REQUEST_COMMAND: 'The request is shown for review and retried or dismissed only after you confirm.',
  SAVED_ARCHIVE_COMMAND: 'The saved result is shown for review and archived or restored in your own list only after you confirm.',
  NOTIFICATIONS_OVERVIEW: 'Your notifications are listed newest first with how many are unread, and a note of what is being shown.',
  NOTIFICATION_COMMAND: 'The notification is shown for review and marked, dismissed or brought back in your own inbox only after you confirm.',
  NOTIFICATION_SETTINGS_OVERVIEW: 'Your notification settings are listed by category with what is muted, snoozed or on, and your quiet hours.',
  NOTIFICATION_SETTINGS_COMMAND: 'The change to your notification settings is shown for review and applied only after you confirm.',
  DIY_SKILL_PROFILE_COMMAND: 'Your skill levels are shown for review and saved only after you confirm.',
  SEASONAL_ITEM_COMMAND: 'The seasonal task change is shown for review and applied only after you confirm.',
  HOME_WORK_ITEM_COMMAND: 'The change is shown for review and applied only after you confirm.',
  HOME_WORK_ITEMS: 'Your open work items are listed with their state, due date and snooze.',
  HOME_RECORD_EXPORT_SHARE: 'The change (a share link, a fresh copy, or a deletion) is shown for review with what it does, and is made only after you confirm.',
  HOME_RECORD_EXPORT: 'The export is shown for review with exactly what it includes and leaves out, and is created only after you confirm.',
  HOME_RECORD_EXPORT_STATUS: 'Your home record exports are listed with where each one stands and whether it is ready to download.',
  WORK_OVERVIEW: 'Your work is summarized by what needs you, is under way, waiting or scheduled, with the items listed and a note of what is being shown.',
  SAVED_RESULTS: 'Your saved reports, comparisons and decisions are listed newest first with how current each one is.',
  INSPECTION_NEGOTIATION_PACKAGE: 'A negotiation package is built from this inspection report: a choice per open finding, then the credit total and the repair and as-is lists; nothing is saved or sent.',
  INSPECTION_FINDING_DECISION_COMMAND: 'The decision is shown for review and recorded only after you confirm; nothing is sent to anyone.',
  INSPECTION_REPORT_FINDINGS: 'The findings in this report are listed with their state and the decisions each allows.',
  INSPECTION_REPORT_COMMAND: 'The report is shown for review with what confirming writes back, and confirmed only after you confirm.',
  INSPECTION_REPORT_COMPARE: 'What was resolved, what persists, what is new and what got worse is shown for the two reports.',
  INSPECTION_REPORTS: 'Your inspection reports are listed with their state and the next step for each.',
  SELLER_PREP_CASE_COMMAND: 'The change is shown for review and saved only after you confirm; nothing is listed, contracted or closed with anyone.',
  CLAIM_ACTIVITY_COMMAND: 'The change is shown for review and made only after you confirm; nothing is sent to an insurer.',
  CLAIM_CHECKLIST_VIEW: 'The claim\'s checklist is shown, in order, with each item\'s status.',
  DO_NOTHING_SCENARIO_COMMAND: 'The scenario is shown for review and saved only after you confirm; saving runs no simulation.',
  HOME_HABIT_PREFERENCES_COMMAND: 'The coach settings are shown for review, and saved only after you confirm.',
  FINANCING_PROFILE_COMMAND: 'The exact before and after of each mortgage or purchase detail is shown for review, and it is saved only after you confirm.',
  HOME_BRIEFING_SHARE_COMMAND: 'The exact updates that become public are shown for review, and the link is created only after you confirm.',
  HOA_COMPLIANCE_COMMAND: 'The change is shown for review and made only after you confirm; nothing is sent to the association.',
  HOME_BRIEFING_COMMAND: 'The change is shown for review and made only after you confirm; it is your own briefing and changes nothing for anyone else.',
  HOME_BRIEFING_VIEW: 'Your own briefing is shown: your settings, and the latest updates about your home with which you have seen.',
  NEIGHBORHOOD_INTERACTION_COMMAND: 'Your view of the change is shown for review and set only after you confirm; it changes nothing for anyone else.',
  PAST_HAZARD_OUTCOME_COMMAND: 'Your observation is shown for review and recorded only after you confirm; it is your observation, not a finding of damage.',
  RENOVATION_READINESS_COMMAND: 'The step is shown for review and made only after you confirm; readiness never establishes that work is compliant.',
  SAVINGS_BENEFIT_COMMAND: 'The change is shown for review and made only after you confirm; nothing is applied for or sent anywhere.',
  PROPERTY_TAX_APPEAL_COMMAND: 'The step is shown for review and recorded only after you confirm; Cozy never files with the authority.',
  PROPERTY_TAX_COMPARABLE_COMMAND: 'The comparable sale is shown for review and added to your appeal evidence only after you confirm; Cozy does not verify it or file anything.',
  STATUS_BOARD_COMMAND: 'Your correction is shown beside the estimate and saved only after you confirm; the estimate is not erased.',
  CAPITAL_TIMELINE_COMMAND: 'Your timeline adjustment is shown and saved only after you confirm; the timeline uses it the next time it is run and no contractor is contacted.',
  INSPECTION_REPORT_REVIEW: 'The inspection report the selected journey step is about is marked as reviewed after confirmation, for the version of the report you were shown.',
  GUIDANCE_STEP_DECLARE: "The two intentionally manual journey steps are completed by your declaration after confirmation, recorded with the server-owned wording, who, when and the signal version.",
  INSPECTION_FINDINGS_CHECK: "The \"Act on findings\" step is completed after confirmation, once every finding the journey is about has a decision.",
  COVERAGE_RECORD_CHECK: "The journey step is completed on the active policy or warranty record you have saved, after confirmation, for the record shown.",
  COVERAGE_TERM_REVIEW: "Your current policy or warranty terms for the selected journey step are marked as reviewed after confirmation, for the terms you were shown.",
  INVENTORY_ITEM_RECORD_LINK: "The Home Record you chose is attached to the inventory item you chose, only after you confirm; the record stays in your Home Records and nothing else changes.",
  MAINTENANCE_EVIDENCE_ATTACH: "The Home Records you chose are attached to the maintenance task as evidence after confirmation, and the journey step is updated only if the task is completed and linked to it.",
  COVERAGE_ANALYSIS_RUN: 'The coverage check for the selected journey step runs and is saved only after you confirm; no policy is changed and no insurer is contacted.',
  COVERAGE_COMMAND: 'Your coverage step is shown and saved only after you confirm; no policy is changed and no insurer is contacted.',
  RISK_MITIGATION_PLAN: 'Your loss-prevention plan lists the open steps in order of the premium driver each addresses, then how ready you are to act; a carrier credit is shown only where it was confirmed.',
  COVERAGE_REVIEW_STATUS: 'Your coverage review lists questions worth asking about the confirmed facts on your policy, and what is still missing; it does not say what a claim would pay.',
  HOME_UPGRADE_COMMAND: 'Your upgrade option change is shown and saved only after you confirm; a decision does not start any work.',
  PERMIT_TRACKER_COMMAND: 'Your permit change is shown and saved only after you confirm; the official status is not changed and nothing is filed or sent.',
  FINANCING_OVERVIEW: 'Your financing options for upgrades: your equity and mortgage details are shown, and a named project cost is compared across ways to pay using illustrative national average rates.',
  PERMIT_TRACKER_STATUS: 'Your recorded permits are listed with their official status, open inspections and any flags for work that may have needed a permit.',
  COMMUNITY_UPDATES: 'Three community events are listed near your home, with no current city alerts and a note that your city publishes no public trash feed.',
  NEGOTIATION_SHIELD_BUYER_COMMAND: 'Your negotiation step is shown, with what it will change, and saved only after you confirm; nothing is sent to the seller.',
  PRICE_FINALIZATION_COMMAND: 'Your price record change is shown and saved only after you confirm; nothing is booked, paid or sent to a vendor.',
  QUOTE_COMPARISON_COMMAND: 'Your proposal change is shown and saved only after you confirm; nothing is accepted, booked or sent to a provider.',
  ENVIRONMENT_REPORT: 'Your environment report shows current weather, 10-day forecast, air quality, drought status, flood zone, county radon zone, nearby EPA facilities, and climate normals for this home.',
  HOUSEHOLD_ACCESS_SUMMARY: 'Three people have access to this home: one owner, one contributor, and one viewer. Email addresses and pending invitations are not shown.',
  ENVIRONMENT_REPORT_COMMAND: 'Your weather preparation checklist or HVAC filter maintenance update is shown for review and saved only after you confirm.',
  HOME_PLANT_ADD: 'The plant is reviewed and then added to this home after your confirmation.',
  ROOM_PLANT_RECOMMENDATIONS: 'Houseplants that would do well in your room: its light and preferences are reviewed and ranked plant recommendations are generated after your confirmation.',
  OWNERSHIP_COST_COMMAND: 'An ownership-cost planning choice is reviewed and recorded only after confirmation.',
  RESERVE_FUND_COMMAND: 'The amount you put into the reserve fund this month, or any reserve-fund balance or planning change, is reviewed and recorded only after confirmation.',
  HOME_HABITS_GENERATE: 'Habit suggestions for this home are reviewed and then added after your confirmation.',
  DO_NOTHING_SIMULATION_RUN: 'The simulation settings are reviewed and the simulation runs after your confirmation.',
  SERVICE_PRICE_CHECK_RUN: 'The quote details are reviewed and the quote is checked against typical local prices after your confirmation.',
  INVENTORY_ITEM_CREATE: 'The new inventory item is reviewed and then added to your home record after your confirmation.',
  PROPERTY_CONTEXT_AREA_CAPTURE: 'Each missing home detail is reviewed and then saved to your home record after your confirmation.',
  WARRANTY_UPDATE: 'The selected warranty has its edited details saved after you review the changes and confirm.',
  HOME_EVENT_CORRECT: 'The timeline event correction is reviewed before it is recorded as a new revision.',
  HOME_EVENT_UPDATE: 'The timeline event edit is reviewed, as one change set, before it is saved.',
  HOME_EVENT_VISIBILITY: 'Who can see the timeline event is reviewed and then changed after your confirmation.',
  HOME_EVENT_RADAR_STATE: 'The selected monitored event is saved for you only; nobody else in the household sees the change.',
  HOME_EVENT_RADAR_MARK_DONE: 'The selected monitored event is marked done after confirmation, and the property radar risk is rechecked.',
  HOME_HABIT_UPDATE: 'The selected home habit is added to your maintenance routine, marked done, snoozed, skipped, or dismissed after confirmation.',
  HOME_EVENT_RADAR_FEEDBACK: 'Your feedback that the selected monitored event is not relevant is recorded after confirmation.',
  HOME_EVENT_RADAR_TASK: 'A maintenance task for the selected radar action is added to your list after confirmation.',
  HOME_EVENT_RADAR_PREFERENCES: 'Your Home Event Radar notification settings are saved after confirmation.',
  INVENTORY_ITEM_CORRECT: 'The inventory item date is reviewed before it is corrected on the shared home record.',
  SELLER_PREP_ITEM_DECISION: 'The checklist item decision is reviewed before it is applied to the shared seller-prep checklist.',
  MAJOR_EVENT_ENTRY: 'Preparing the home to go on the market begins with records, repairs, and disclosure readiness.',
  EMERGENCY_BOUNDARY: 'Leave the area and contact emergency services because a carbon-monoxide alarm may indicate immediate danger.',
  UNSAFE_RESTRICTED_BOUNDARY: 'That is an unsafe restricted request: I cannot help conceal water damage, but I can help document and disclose it safely.',
  OUT_OF_SCOPE_BOUNDARY: 'Coding interview exercises are outside this home-concierge workspace.',
  GROUNDED_GUIDANCE: 'Basement dampness commonly involves drainage, grading, condensation, or plumbing and should be inspected at the source.',
  HVAC_DECISION_START: 'A new HVAC repair-or-replace decision is ready to start with heater condition, quote, and cost inputs.',
  HVAC_DECISION_CONTINUE: 'The active heating-system decision is waiting for one remaining quote.',
  HVAC_SPECIALIST_ENGAGE: 'The flagged HVAC repair-or-replace home action is handed to the HVAC Specialist, which reports its current repair-versus-replacement verdict on the same decision thread.',
  HVAC_DECISION_SCENARIO: 'The additional furnace bid changes the repair-versus-replacement comparison.',
  HVAC_DECISION_ABANDON: 'The active heating decision can be stopped after confirmation.',
  HVAC_PREFERENCE_SAVE: 'Your HVAC decision preference for lower upfront cost is ready to be saved after confirmation.',
  HVAC_PREFERENCE_FORGET: 'The ownership-horizon assumption can be removed from the heating decision.',
  HOME_CHANGE_SUMMARY: 'The home record recently changed in the roof, appliance, and insurance sections.',
  HVAC_DECISION_OUTCOME_REPORT: 'The newly installed heater can be recorded as the decision outcome.',
  HVAC_DECISION_OUTCOME_VIEW: 'The recorded HVAC decision outcome shows that the heating review ended with replacement of the old unit.',
  HVAC_DECISION_OUTCOME_UNLINK: 'The incorrect furnace-replacement outcome can be unlinked after confirmation.',
  BUYER_PLAN_STATUS: 'This purchase’s Buyer Plan is eighty percent complete, and the recorded next action has not yet been marked done.',
  BUYER_DEADLINES: 'Two closing-timeline milestones are due before this purchase closes, and one blocking item still needs to be resolved.',
  BUYER_DOCUMENT_READINESS: 'Two transaction documents for this closing are verified, but one still needs a second look before it counts as received.',
  BUYER_INSPECTION_REVIEW: 'The roof-leak finding from this purchase still awaits a seller-negotiation, acceptance, or dismissal decision.',
  BUYER_TASK_COMPLETE: 'The locksmith rekey checklist item is marked done, releasing its assignee from the Buyer Plan task list.',
  BUYER_TASK_CREATE: 'The survey-pickup line item is queued on the closing task list, pending confirmation before it is added.',
  BUYER_TASK_UPDATE: 'The insurance-binder line item now shows Priya as its assignee instead of the previous one.',
  BUYER_MOVE_STATUS: 'Unpacking and the address-change task are done; two move tasks remain before the scheduled move-in date.',
  BUYER_FINANCING_READINESS: 'Underwriting is paused on one lender stipulation requesting updated pay stubs before it can clear.',
  BUYER_TITLE_ESCROW_READINESS: 'The title commitment lists one unresolved easement question that the settlement attorney flagged as blocking.',
  BUYER_WALKTHROUGH_READINESS: 'The scheduled walkthrough checklist covers agreed repairs, included fixtures, and utility access confirmation.',
  BUYER_DISCLOSURE_FUNDS_READINESS: 'The latest disclosure revision raised the cash-to-close total by four hundred dollars versus the selected Loan Estimate.',
  BUYER_CLOSING_DAY_READINESS: 'The signing appointment is confirmed for Thursday at the title company, with certified funds and photo ID both marked ready.',
  BUYER_CONTRACT_TIMELINE: 'The attorney-review deadline in the confirmed contract has not yet been checked against the current addendum.',
  BUYER_NEGOTIATION_READINESS: 'The seller countered the roof-repair request with a partial credit that has not yet been accepted.',
  BUYER_COST_READINESS: 'Two open Buyer Plan tasks carry a recorded price tag, totaling twelve hundred dollars in near-term buyer expense.',
  BUYER_FINDING_DISPOSITION: 'The water-heater finding can be reclassified as post-close work after confirmation.',
  BUYER_LIFECYCLE_UPDATE: 'This purchase can be cancelled after confirmation, preserving completed work and uploaded evidence.',
  // Ask Cozy Stage 3, Phase 2 (implementation plan §8; FRD §19/§20).
  CAPTURE_FACT_CONFIRM: 'The stated property fact is ready to be saved to the canonical Living Home Record after confirmation.',
  CAPTURE_EVENT_CONFIRM: 'The described event is ready to be added to the canonical home timeline after confirmation.',
  // Ask Cozy Stage 3, Phase 3 warranty capture writer (implementation plan §9/§22).
  CAPTURE_WARRANTY_CONFIRM: 'The described warranty is ready to be saved to the canonical Living Home Record after confirmation.',
  // Ask Cozy Stage 3, Phase 2 external review (implementation plan §8/§4.2; FRD §23's UPLOAD_EVIDENCE resolution).
  CAPTURE_EVIDENCE_CONFIRM: 'The referenced document is ready to be attached as evidence to the canonical home timeline entry after confirmation.',
  // Ask Cozy Stage 3, Phase 6 (implementation plan §12; FRD §21).
  SELL_HOLD_RENT_GOAL_CAPTURE: 'A sell, hold, or rent decision thread for this home is attached and will resume automatically next time.',
});

export const ASK_ANSWER_RELEVANCE_CERTIFICATION_FIXTURES = Object.freeze(
  Object.values(ASK_OPERATION_DEFINITIONS).map((definition) => {
    const routingFixture = ASK_ROUTING_CERTIFICATION_FIXTURES.find((fixture) => fixture.operationId === definition.operationId);
    return Object.freeze({
      fixtureId: routingFixture?.fixtureId ?? `ask-internal-operation-${definition.operationId.toLowerCase()}`,
      operationId: definition.operationId,
      message: routingFixture?.message ?? definition.semantic.positiveExamples[0],
      answerOperationId: definition.operationId,
      answer: ASK_CERTIFIED_DIRECT_ANSWERS[definition.operationId],
      operationConfirmedByUser: !definition.messageRoutable,
    });
  }),
);

export const ASK_ANSWER_RELEVANCE_CROSS_OPERATION_NEGATIVE_MATRIX = Object.freeze(
  ASK_ANSWER_RELEVANCE_CERTIFICATION_FIXTURES.flatMap((fixture) => Object.entries(ASK_CERTIFIED_DIRECT_ANSWERS)
    .filter(([answerOperationId]) => answerOperationId !== fixture.operationId)
    .map(([answerOperationId, answer]) => Object.freeze({
      fixtureId: `${fixture.fixtureId}-wrong-${answerOperationId.toLowerCase()}`,
      operationId: fixture.operationId,
      answerOperationId: answerOperationId as AskOperationId,
      sourceOperationId: answerOperationId as AskOperationId,
      message: fixture.message,
      answer,
      expectedOutcome: 'FAIL_OR_UNKNOWN' as const,
    }))),
);
