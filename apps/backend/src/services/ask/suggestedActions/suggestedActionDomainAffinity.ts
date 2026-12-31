// Reviewed, deterministic domain affinity for exact-four ordering. Affinity is a TIEBREAKER only: it never admits, removes or
// re-classes a candidate, and it never outranks the keys each slot class already orders by (profile materiality; opportunity
// ownership and goal; starter rotation). It is data, not parsing: no operation name is inspected at runtime.
//
// An operation that is not listed has no domain, so it earns no affinity and ordering falls through to the shared deterministic order.
// The LOCATION profile area is deliberately absent: it is unreachable from the actionable-profile producer (location identity fields
// stay in the home record and use separate correction paths), so no affinity is invented for it.
import type { AskOperationId } from '../askOperationRegistry';
import type { SuggestedNextActionCandidate } from './suggestedNextActionCandidate';
import { profileAreaForOutcome, type ProfileArea } from './actionableProfileRegistry';

export const SUGGESTED_ACTION_DOMAIN_AFFINITY_VERSION = 'sna-domain-affinity-3';

export const SUGGESTED_ACTION_DOMAINS = ['MAINTENANCE', 'INSPECTION', 'COVERAGE', 'FINANCE', 'SAFETY', 'HOME_RECORD', 'SEASONAL', 'GUIDANCE'] as const;
export type SuggestedActionDomain = typeof SUGGESTED_ACTION_DOMAINS[number];

const group = (domain: SuggestedActionDomain, operations: readonly AskOperationId[]): [AskOperationId, SuggestedActionDomain][] => operations.map((operation) => [operation, domain]);

const BASE_OPERATION_DOMAIN: Readonly<Partial<Record<AskOperationId, SuggestedActionDomain>>> = Object.freeze(Object.fromEntries([
  ...group('MAINTENANCE', [
    'MAINTENANCE_BUDGET_FORECAST', 'MAINTENANCE_EVIDENCE_ATTACH', 'MAINTENANCE_FORECAST', 'MAINTENANCE_STATUS', 'MAINTENANCE_TASK_COMPLETE',
    'MAINTENANCE_TASK_CREATE', 'MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TEMPLATES_BROWSE', 'APPLIANCE_FAILURE_RISK', 'REPLACEMENT_GUIDANCE',
    'HVAC_DECISION_ABANDON', 'HVAC_DECISION_CONTINUE', 'HVAC_DECISION_OUTCOME_REPORT', 'HVAC_DECISION_OUTCOME_UNLINK', 'HVAC_DECISION_OUTCOME_VIEW',
    'HVAC_DECISION_SCENARIO', 'HVAC_DECISION_START', 'HVAC_PREFERENCE_FORGET', 'HVAC_PREFERENCE_SAVE', 'HVAC_SPECIALIST_ENGAGE',
    'INVENTORY_ITEM_CORRECT', 'INVENTORY_ITEM_CREATE', 'INVENTORY_ITEM_RECORD_LINK', 'INVENTORY_LOOKUP',
    'HOME_WORK_ITEMS', 'WORK_OVERVIEW', 'HOME_STATUS_BOARD', 'ITEM_REPAIR_REPLACE_VERDICT', 'DIY_PROJECTS', 'DIY_PROJECT_GUIDE', 'DIY_TEMPLATE_BROWSE',
    'PROJECT_TRACKER_PROJECTS', 'HOME_UPGRADE_SCENARIOS', 'RENOVATION_PERMIT_READINESS', 'PERMIT_TRACKER_STATUS',
  ]),
  ...group('INSPECTION', [
    'INSPECTION_FINDINGS', 'INSPECTION_FINDINGS_CHECK', 'INSPECTION_FINDING_DECISION_COMMAND', 'INSPECTION_FINDING_UPDATE', 'INSPECTION_NEGOTIATION_PACKAGE',
    'INSPECTION_REPORTS', 'INSPECTION_REPORT_COMMAND', 'INSPECTION_REPORT_COMPARE', 'INSPECTION_REPORT_FINDINGS', 'INSPECTION_REPORT_REVIEW',
  ]),
  ...group('COVERAGE', [
    'WARRANTY_LOOKUP', 'WARRANTY_UPDATE', 'CAPTURE_WARRANTY_CONFIRM', 'COVERAGE_ANALYSIS_RUN', 'COVERAGE_COMMAND', 'COVERAGE_COMPARISON_STATUS',
    'COVERAGE_GAPS', 'COVERAGE_RECORD_CHECK', 'COVERAGE_REVIEW_STATUS', 'COVERAGE_TERM_REVIEW', 'CLAIM_ACTIVITY_COMMAND', 'CLAIM_CHECKLIST_VIEW',
    'CLAIM_FILE', 'CLAIM_TRANSITION', 'INCIDENT_CLAIM_STATUS',
  ]),
  ...group('FINANCE', [
    'CAPITAL_RESERVE_PLAN', 'CAPITAL_ITEM_FUNDING_GOAL', 'ITEM_REPLACEMENT_COST', 'ITEM_RESERVE_ALLOCATION', 'CAPITAL_TIMELINE_COMMAND', 'RESERVE_FUND_COMMAND', 'BREAK_EVEN_ANALYSIS', 'FINANCING_OVERVIEW', 'FINANCING_PROFILE_COMMAND',
    'OWNERSHIP_COSTS', 'OWNERSHIP_COST_COMMAND', 'REFINANCE_ANALYSIS', 'REFINANCE_COMMAND', 'REFINANCE_RATE_MONITOR', 'SAVINGS_BENEFIT_COMMAND',
    'SAVINGS_OPPORTUNITIES', 'SELL_HOLD_RENT_ANALYSIS', 'SELL_HOLD_RENT_COMMAND', 'DO_NOTHING_SIMULATION', 'DO_NOTHING_SIMULATION_RUN', 'DO_NOTHING_SCENARIO_COMMAND',
    'QUOTE_COMPARISON_COMMAND', 'QUOTE_COMPARISON_CREATE', 'QUOTE_COMPARISON_REVIEW', 'SERVICE_PRICE_CHECKS', 'SERVICE_PRICE_CHECK_RUN',
    'NEGOTIATION_SHIELD_CASES', 'PRICE_FINALIZATIONS_LIST', 'PROPERTY_TAX_APPEAL_READINESS',
  ]),
  ...group('SAFETY', ['RECALL_MATCH_UPDATE', 'RECALL_REVIEW', 'RISK_MITIGATION_PLAN', 'EMERGENCY_BOUNDARY', 'PAST_HAZARD_EXPOSURE', 'PAST_HAZARD_OUTCOME_COMMAND', 'HOME_EVENT_RADAR_FEED', 'ENVIRONMENT_REPORT']),
  ...group('HOME_RECORD', [
    'PROPERTY_SUMMARY', 'DOCUMENT_LOOKUP', 'HOME_RECORD_EXPORT', 'HOME_RECORD_EXPORT_SHARE', 'HOME_RECORD_EXPORT_STATUS', 'HOME_RECORD_STATE_COMMAND',
    'PROPERTY_CONTEXT_AREA_CAPTURE', 'PROPERTY_PURCHASE_DATE_SET', 'CAPTURE_FACT_CONFIRM', 'ROOM_CREATE', 'ROOM_RENAME',
    'DOCUMENT_PROMOTION_REVIEW', 'MATERIAL_SPECS_LIST', 'HOME_TIMELINE_EVENTS', 'PROPERTY_BRIEFS_LIST', 'SELLER_PREP_CHECKLIST',
  ]),
  ...group('SEASONAL', ['SEASONAL_HOME_CARE', 'SEASONAL_CHECKLIST_SETUP', 'SEASONAL_ITEM_COMMAND']),
  ...group('GUIDANCE', ['HOME_BASICS_GUIDE', 'HIRING_GUIDE', 'GROUNDED_GUIDANCE', 'GUIDANCE_JOURNEYS_LIST', 'GUIDANCE_JOURNEY_CONTINUE', 'GUIDANCE_JOURNEY_CREATE']),
] as [string, SuggestedActionDomain][]));

/**
 * Reviewed ADDITIONAL domains for operations that genuinely span more than one (inventory, replacement guidance, cross-domain hubs, price/quote
 * tools). Product policy: each row is a deliberate claim that the operation is relevant to those domains, not a convenience. An operation's
 * domains are its base domain plus any extras listed here. Anything absent from both tables stays neutral.
 */
const EXTRA_OPERATION_DOMAINS: Readonly<Partial<Record<AskOperationId, readonly SuggestedActionDomain[]>>> = Object.freeze({
  INVENTORY_LOOKUP: ['COVERAGE', 'HOME_RECORD'],
  INVENTORY_ITEM_CORRECT: ['HOME_RECORD'],
  INVENTORY_ITEM_CREATE: ['HOME_RECORD'],
  REPLACEMENT_GUIDANCE: ['FINANCE', 'COVERAGE'],
  APPLIANCE_FAILURE_RISK: ['COVERAGE', 'SAFETY'],
  HVAC_DECISION_SCENARIO: ['FINANCE'],
  HVAC_DECISION_START: ['FINANCE'],
  HVAC_DECISION_CONTINUE: ['FINANCE'],
  PROPERTY_SUMMARY: ['MAINTENANCE', 'FINANCE'],
  DOCUMENT_LOOKUP: ['COVERAGE', 'INSPECTION'],
  CAPTURE_WARRANTY_CONFIRM: ['HOME_RECORD'],
  INSPECTION_NEGOTIATION_PACKAGE: ['FINANCE'],
  QUOTE_COMPARISON_COMMAND: ['MAINTENANCE'],
  QUOTE_COMPARISON_CREATE: ['MAINTENANCE'],
  QUOTE_COMPARISON_REVIEW: ['MAINTENANCE'],
  SERVICE_PRICE_CHECKS: ['MAINTENANCE'],
  SERVICE_PRICE_CHECK_RUN: ['MAINTENANCE'],
  RISK_MITIGATION_PLAN: ['MAINTENANCE'],
  ITEM_REPAIR_REPLACE_VERDICT: ['FINANCE', 'COVERAGE'],
  HOME_UPGRADE_SCENARIOS: ['FINANCE'],
  HOME_EVENT_RADAR_FEED: ['SEASONAL'],
  NEGOTIATION_SHIELD_CASES: ['MAINTENANCE'],
  SELLER_PREP_CHECKLIST: ['INSPECTION', 'MAINTENANCE'],
  RECALL_MATCH_UPDATE: ['COVERAGE'],
  RECALL_REVIEW: ['COVERAGE', 'MAINTENANCE'],
});

/** The domains an operation belongs to, for both the CURRENT operation and a candidate's destination operation. Affinity is any overlap. */
export const OPERATION_DOMAINS: Readonly<Partial<Record<AskOperationId, readonly SuggestedActionDomain[]>>> = Object.freeze(Object.fromEntries(
  Object.entries(BASE_OPERATION_DOMAIN).map(([operation, base]) => [operation, Object.freeze([...new Set([base as SuggestedActionDomain, ...(EXTRA_OPERATION_DOMAINS[operation as AskOperationId] ?? [])])])]),
));

/**
 * Domains in which a current result makes a profile-area capture more relevant. PROPERTY_CONTEXT_AREA_CAPTURE is one operation, so
 * its candidates are told apart by area (outcomeKey), not by operation. LOCATION is intentionally unmapped.
 */
export const PROFILE_AREA_DOMAINS: Readonly<Partial<Record<ProfileArea, readonly SuggestedActionDomain[]>>> = Object.freeze({
  CORE: Object.freeze<SuggestedActionDomain[]>(['HOME_RECORD']),
  STRUCTURE: Object.freeze<SuggestedActionDomain[]>(['INSPECTION', 'MAINTENANCE']),
  EXTERIOR: Object.freeze<SuggestedActionDomain[]>(['MAINTENANCE', 'SEASONAL']),
  RESPONSIBILITY: Object.freeze<SuggestedActionDomain[]>(['MAINTENANCE', 'COVERAGE']),
  SYSTEMS: Object.freeze<SuggestedActionDomain[]>(['MAINTENANCE', 'FINANCE']),
  SAFETY: Object.freeze<SuggestedActionDomain[]>(['SAFETY', 'SEASONAL']),
});

/** Answers about the whole home, or that lead nowhere by themselves: anything the home could do next belongs under them. */
const GENERAL_OPERATIONS: ReadonlySet<string> = new Set<AskOperationId>(['HOME_ACTIONS', 'HOME_BRIEFING_VIEW', 'CAPABILITY_DISCOVERY', 'OUT_OF_SCOPE_BOUNDARY']);
/** General home reading: one leads on to another. */
const GENERAL_READING: ReadonlySet<string> = new Set<AskOperationId>(['HOME_BASICS_GUIDE', 'HIRING_GUIDE', 'GROUNDED_GUIDANCE']);
const JOURNEY_OPERATIONS: ReadonlySet<string> = new Set<AskOperationId>(['GUIDANCE_JOURNEYS_LIST', 'GUIDANCE_JOURNEY_CONTINUE', 'GUIDANCE_JOURNEY_CREATE', 'GUIDANCE_STEP_SKIP', 'GUIDANCE_STEP_ACKNOWLEDGE', 'GUIDANCE_STEP_DECLARE', 'GUIDANCE_JOURNEY_DISMISS']);

/** What each curated starter is about. A starter under an answer about something else is filler, so it is not offered there (owner decision 2026-12-31). */
const STARTER_TOPICS: Readonly<Record<string, readonly SuggestedActionDomain[]>> = Object.freeze({
  REVIEW_THIS_SEASON: ['SEASONAL', 'MAINTENANCE'],
  PREPARE_NEXT_SEASON: ['SEASONAL', 'MAINTENANCE'],
  REVIEW_SAFETY_BASICS: ['SAFETY'],
  REVIEW_MONTHLY_ROUTINE: ['MAINTENANCE', 'SEASONAL'],
  REVIEW_HIRING_CHECKLIST: ['MAINTENANCE', 'INSPECTION'],
  REVIEW_HOME_SUMMARY: ['HOME_RECORD'],
  REVIEW_COMPLETENESS: ['HOME_RECORD'],
});

/** The home record's own summary covers the whole home, so every starter belongs under it; a guide or a plan still needs its subject. */
const WHOLE_HOME_RECORD = 'PROPERTY_SUMMARY';
/** Answers with no topic of their own above, whose subject the starters still share. */
const STARTER_ONLY_TOPIC: Readonly<Partial<Record<AskOperationId, SuggestedActionDomain>>> = Object.freeze({
  HOME_HABITS: 'MAINTENANCE', HOME_HABIT_UPDATE: 'MAINTENANCE', HOME_HABITS_GENERATE: 'MAINTENANCE', HOA_COMPLIANCE_STATUS: 'HOME_RECORD',
});

/** Whether a curated starter is about what the current answer is about, by the answer's main topic only. With no current operation there is nothing to be off topic from. */
export function starterFits(currentOperationId: string | null | undefined, outcomeKey: string): boolean {
  if (!currentOperationId || currentOperationId === WHOLE_HOME_RECORD || GENERAL_OPERATIONS.has(currentOperationId) || GENERAL_READING.has(currentOperationId)) return true;
  const base = BASE_OPERATION_DOMAIN[currentOperationId as AskOperationId] ?? STARTER_ONLY_TOPIC[currentOperationId as AskOperationId];
  return Boolean(base && STARTER_TOPICS[outcomeKey]?.includes(base));
}

/** A guide's own subject, in the same topics as the answers. */
const JOURNEY_TOPICS: Readonly<Record<string, readonly SuggestedActionDomain[]>> = Object.freeze({
  SAFETY: ['SAFETY'], MAINTENANCE: ['MAINTENANCE', 'INSPECTION'], INSURANCE: ['COVERAGE'], CLAIMS: ['COVERAGE'], FINANCIAL: ['FINANCE'],
  ASSET_LIFECYCLE: ['MAINTENANCE'], WEATHER: ['SAFETY', 'SEASONAL'], COMPLIANCE: ['SAFETY'], ENERGY: ['MAINTENANCE', 'FINANCE'],
});

/** Whether unfinished work is about what the current answer is about: a guide by its subject, anything else by the operation that continues it. */
export function planFits(currentOperationId: string | null | undefined, plan: { operationId: string; issueDomain?: string | null }): boolean {
  if (!currentOperationId || GENERAL_OPERATIONS.has(currentOperationId)) return true;
  const journey = plan.operationId === 'GUIDANCE_JOURNEY_CONTINUE';
  if (journey && JOURNEY_OPERATIONS.has(currentOperationId)) return true;
  const topics = journey ? JOURNEY_TOPICS[plan.issueDomain ?? ''] : OPERATION_DOMAINS[plan.operationId as AskOperationId];
  const current = OPERATION_DOMAINS[currentOperationId as AskOperationId];
  return Boolean(topics && current?.some((domain) => topics.includes(domain)));
}

/**
 * 1 when any of the trusted current operation's domains overlaps the candidate's, else 0. A profile-area capture matches through its area's
 * domains; any other candidate (home opportunity, curated starter) matches through its destination operation's own domain.
 * The current operation comes from the finalizer's trusted execution, never from a candidate.
 */
export function domainAffinity(currentOperationId: string | null | undefined, candidate: SuggestedNextActionCandidate): 0 | 1 {
  if (!currentOperationId) return 0;
  const current = OPERATION_DOMAINS[currentOperationId as AskOperationId];
  if (!current?.length) return 0;
  if (candidate.operationId === 'PROPERTY_CONTEXT_AREA_CAPTURE') {
    const area = profileAreaForOutcome(candidate.outcomeKey);
    const areaDomains = area ? PROFILE_AREA_DOMAINS[area] : undefined;
    return areaDomains && current.some((domain) => areaDomains.includes(domain)) ? 1 : 0;
  }
  const destination = OPERATION_DOMAINS[candidate.operationId as AskOperationId];
  return destination && current.some((domain) => destination.includes(domain)) ? 1 : 0;
}
