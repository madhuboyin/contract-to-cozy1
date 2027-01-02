import type { HouseholdRole, OnboardingOwnershipState } from '@prisma/client';
import type { AskOperatingMode } from '../skills/context/propertyJourneyContext.contract';
import { PROPERTY_JOURNEY_CONTEXT_PROVIDER } from '../skills/context/propertyJourneyContext.contract';
import { SKILL_DEFINITIONS } from '../skills/skillRegistry';
import {
  getAskOperationDefinition,
  type AskOperationId,
  type AskPropertyRoleFloor,
} from './askOperationRegistry';
import type { AskAccountRole } from './askAccountEligibility';

export const ASK_AUDIENCE_POLICY_VERSION = '1.2' as const;

export type AskAudienceUnknownModeBehavior = 'ALLOW_GENERAL' | 'EXPLAIN' | 'BLOCK';
export type AskAudienceIneligibleTypedRequestBehavior = 'EXPLAIN' | 'BLOCK';
export type AskAudienceDiscoveryBehavior = 'SHOW' | 'HIDE';
export type AskAudienceJourneyPresentation = 'CONTEXTUAL' | 'NEUTRAL';
export type AskAudienceApplicabilityOutcome =
  | 'APPLICABLE'
  | 'APPLICABLE_GENERAL'
  | 'CONTEXT_REQUIRED'
  | 'INAPPLICABLE_EXPLAIN'
  | 'INAPPLICABLE_BLOCK'
  | 'HIDDEN';

export interface AskAudiencePolicy {
  operationId: AskOperationId;
  operationVersion: string;
  policyVersion: typeof ASK_AUDIENCE_POLICY_VERSION;
  eligibleAccountRoles: readonly AskAccountRole[];
  eligibleOperatingModes: readonly AskOperatingMode[];
  /** Also answered in the first 90 days after closing, when the home is owned but its purchase plan still has open work. */
  recentOwner: boolean;
  minimumHouseholdRole: AskPropertyRoleFloor;
  unknownModeBehavior: AskAudienceUnknownModeBehavior;
  ineligibleTypedRequestBehavior: AskAudienceIneligibleTypedRequestBehavior;
  discoveryBehavior: AskAudienceDiscoveryBehavior;
  journeyPresentation: AskAudienceJourneyPresentation;
}

export interface AskAudienceApplicabilityDecision {
  outcome: AskAudienceApplicabilityOutcome;
  allowed: boolean;
  discoverable: boolean;
  reasonCode: string | null;
  policyVersion: typeof ASK_AUDIENCE_POLICY_VERSION;
  operatingMode: AskOperatingMode;
}

const ALL_MODES: readonly AskOperatingMode[] = ['BUYING', 'OWNING', 'SELLING', 'UNKNOWN'];
const KNOWN_MODES: readonly AskOperatingMode[] = ['BUYING', 'OWNING', 'SELLING'];
const OWNER_LIFECYCLE_MODES: readonly AskOperatingMode[] = ['OWNING', 'SELLING'];

function definePolicy(
  operationId: AskOperationId,
  eligibleOperatingModes: readonly AskOperatingMode[],
  options: Partial<Pick<AskAudiencePolicy, 'unknownModeBehavior' | 'ineligibleTypedRequestBehavior' | 'discoveryBehavior' | 'journeyPresentation' | 'recentOwner'>> = {},
): AskAudiencePolicy {
  const operation = getAskOperationDefinition(operationId);
  return Object.freeze({
    operationId,
    operationVersion: operation.version,
    policyVersion: ASK_AUDIENCE_POLICY_VERSION,
    eligibleAccountRoles: ['HOMEOWNER'] as const,
    eligibleOperatingModes: Object.freeze([...eligibleOperatingModes]),
    recentOwner: options.recentOwner ?? false,
    minimumHouseholdRole: operation.propertyRoleFloor,
    unknownModeBehavior: options.unknownModeBehavior ?? (eligibleOperatingModes.includes('UNKNOWN') ? 'ALLOW_GENERAL' : 'EXPLAIN'),
    ineligibleTypedRequestBehavior: options.ineligibleTypedRequestBehavior ?? 'EXPLAIN',
    discoveryBehavior: options.discoveryBehavior ?? 'SHOW',
    journeyPresentation: options.journeyPresentation ?? 'CONTEXTUAL',
  });
}

const POLICIES: readonly AskAudiencePolicy[] = [
  // Factual maintenance and seasonal-checklist reads do not become more
  // reliable when a buying/owning/selling stage is known. Keep the answer
  // focused on the selected records instead of adding an onboarding CTA.
  definePolicy('MAINTENANCE_STATUS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  // Canonical maintenance work is governed by property authorization and the
  // operation's own confirmation contract. Journey stage may personalize the
  // presentation, but an absent stage must not create an onboarding wall for
  // creating, completing, updating, or monitoring an authorized record.
  definePolicy('MAINTENANCE_TASK_CREATE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('MAINTENANCE_TASK_COMPLETE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('MAINTENANCE_TASK_UPDATE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('MAINTENANCE_FORECAST', ALL_MODES),
  definePolicy('HOME_DEADLINE_MONITOR', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('COVERAGE_GAPS', ALL_MODES),
  definePolicy('COVERAGE_COMPARISON_STATUS', ALL_MODES),
  definePolicy('INCIDENT_CLAIM_STATUS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('CLAIM_FILE', ALL_MODES),
  definePolicy('CLAIM_TRANSITION', ALL_MODES),
  // Emergency follow-up already carries explicit safety and record-scope framing. Lifecycle copy dilutes that hierarchy.
  definePolicy('INCIDENT_CONTINUATION', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('SAVINGS_OPPORTUNITIES', ALL_MODES),
  // This is a factual read of costs recorded against the selected home. An
  // unknown buying/owning/selling stage may change framing, but not whether
  // those canonical records can be shown.
  definePolicy('OWNERSHIP_COSTS', ALL_MODES),
  definePolicy('INVENTORY_LOOKUP', ALL_MODES),
  definePolicy('INVENTORY_ITEM_CORRECT', ALL_MODES),
  definePolicy('HOME_EVENT_CORRECT', ALL_MODES),
  definePolicy('HOME_EVENT_UPDATE', ALL_MODES),
  definePolicy('HOME_EVENT_VISIBILITY', ALL_MODES),
  definePolicy('WARRANTY_UPDATE', ALL_MODES),
  definePolicy('ROOM_RENAME', ALL_MODES),
  definePolicy('ROOM_CREATE', ALL_MODES),
  definePolicy('PROPERTY_PURCHASE_DATE_SET', ALL_MODES),
  definePolicy('HOME_JOURNEY_SET', ALL_MODES),
  definePolicy('MATERIAL_SPEC_ADD', ALL_MODES),
  definePolicy('MATERIAL_SPEC_UPDATE', ALL_MODES),
  definePolicy('NEGOTIATION_SHIELD_CASE_START', ALL_MODES),
  definePolicy('NEGOTIATION_SHIELD_CASE_ANALYZE', ALL_MODES),
  definePolicy('NEGOTIATION_SHIELD_CASE_UPDATE', ALL_MODES),
  definePolicy('NEGOTIATION_SHIELD_CASE_ATTACH', ALL_MODES),
  definePolicy('RENOVATION_CASE_START', KNOWN_MODES),
  definePolicy('HOME_RECORD_STATE_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_CONTRACT_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_CLOSING_DISCLOSURE_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_LOAN_ESTIMATE_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_PLAN_SETUP_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_LOAN_ESTIMATES', KNOWN_MODES),
  definePolicy('BUYER_INSURANCE_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_INSURANCE_READINESS', KNOWN_MODES),
  definePolicy('BUYER_CLOSING_ITEM_COMMAND', KNOWN_MODES),
  definePolicy('BUYER_WALKTHROUGH_COMMAND', KNOWN_MODES),
  definePolicy('DIY_PROJECT_NOTE_COMMAND', KNOWN_MODES),
  definePolicy('DIY_SKILL_PROFILE_COMMAND', KNOWN_MODES),
  definePolicy('WORK_REQUEST_COMMAND', KNOWN_MODES),
  definePolicy('SAVED_ARCHIVE_COMMAND', KNOWN_MODES),
  definePolicy('NOTIFICATION_COMMAND', KNOWN_MODES),
  definePolicy('NOTIFICATION_SETTINGS_COMMAND', KNOWN_MODES),
  definePolicy('SEASONAL_ITEM_COMMAND', KNOWN_MODES),
  definePolicy('HOME_WORK_ITEM_COMMAND', KNOWN_MODES),
  definePolicy('HOME_WORK_ITEMS', KNOWN_MODES),
  definePolicy('HOME_RECORD_EXPORT_SHARE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_RECORD_EXPORT', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_RECORD_EXPORT_STATUS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('WORK_OVERVIEW', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('SAVED_RESULTS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('NOTIFICATIONS_OVERVIEW', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('NOTIFICATION_SETTINGS_OVERVIEW', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('INSPECTION_NEGOTIATION_PACKAGE', KNOWN_MODES),
  definePolicy('INSPECTION_FINDING_DECISION_COMMAND', KNOWN_MODES),
  definePolicy('INSPECTION_REPORT_FINDINGS', KNOWN_MODES),
  definePolicy('INSPECTION_REPORT_COMMAND', KNOWN_MODES),
  definePolicy('INSPECTION_REPORT_COMPARE', KNOWN_MODES),
  definePolicy('INSPECTION_REPORTS', KNOWN_MODES),
  definePolicy('SELLER_PREP_CASE_COMMAND', KNOWN_MODES),
  definePolicy('CLAIM_ACTIVITY_COMMAND', KNOWN_MODES),
  definePolicy('CLAIM_CHECKLIST_VIEW', KNOWN_MODES),
  definePolicy('DO_NOTHING_SCENARIO_COMMAND', KNOWN_MODES),
  definePolicy('HOME_HABIT_PREFERENCES_COMMAND', KNOWN_MODES),
  definePolicy('FINANCING_PROFILE_COMMAND', KNOWN_MODES),
  definePolicy('HOME_BRIEFING_SHARE_COMMAND', KNOWN_MODES),
  definePolicy('HOA_COMPLIANCE_COMMAND', KNOWN_MODES),
  definePolicy('HOME_BRIEFING_COMMAND', KNOWN_MODES),
  definePolicy('HOME_BRIEFING_VIEW', KNOWN_MODES),
  definePolicy('NEIGHBORHOOD_INTERACTION_COMMAND', KNOWN_MODES),
  definePolicy('PAST_HAZARD_OUTCOME_COMMAND', KNOWN_MODES),
  definePolicy('RENOVATION_READINESS_COMMAND', KNOWN_MODES),
  definePolicy('SAVINGS_BENEFIT_COMMAND', KNOWN_MODES),
  definePolicy('PROPERTY_TAX_APPEAL_COMMAND', KNOWN_MODES),
  definePolicy('PROPERTY_TAX_COMPARABLE_COMMAND', KNOWN_MODES),
  definePolicy('STATUS_BOARD_COMMAND', KNOWN_MODES),
  definePolicy('CAPITAL_TIMELINE_COMMAND', KNOWN_MODES),
  definePolicy('COVERAGE_COMMAND', KNOWN_MODES),
  definePolicy('COVERAGE_ANALYSIS_RUN', KNOWN_MODES),
  definePolicy('INSPECTION_REPORT_REVIEW', KNOWN_MODES),
  definePolicy('GUIDANCE_STEP_DECLARE', KNOWN_MODES),
  definePolicy('INSPECTION_FINDINGS_CHECK', KNOWN_MODES),
  definePolicy('COVERAGE_RECORD_CHECK', KNOWN_MODES),
  definePolicy('COVERAGE_TERM_REVIEW', KNOWN_MODES),
  definePolicy('MAINTENANCE_EVIDENCE_ATTACH', KNOWN_MODES),
  definePolicy('INVENTORY_ITEM_RECORD_LINK', KNOWN_MODES),
  definePolicy('COVERAGE_REVIEW_STATUS', KNOWN_MODES),
  definePolicy('RISK_MITIGATION_PLAN', KNOWN_MODES),
  definePolicy('HOME_UPGRADE_COMMAND', KNOWN_MODES),
  definePolicy('PERMIT_TRACKER_COMMAND', KNOWN_MODES),
  definePolicy('FINANCING_OVERVIEW', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PERMIT_TRACKER_STATUS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('COMMUNITY_UPDATES', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('NEGOTIATION_SHIELD_BUYER_COMMAND', KNOWN_MODES),
  definePolicy('PRICE_FINALIZATION_COMMAND', KNOWN_MODES),
  definePolicy('QUOTE_COMPARISON_COMMAND', KNOWN_MODES),
  definePolicy('ENVIRONMENT_REPORT', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOUSEHOLD_ACCESS_SUMMARY', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('ENVIRONMENT_REPORT_COMMAND', KNOWN_MODES),
  definePolicy('HOME_PLANT_ADD', ALL_MODES),
  definePolicy('ROOM_PLANT_RECOMMENDATIONS', ALL_MODES),
  definePolicy('OWNERSHIP_COST_COMMAND', ALL_MODES),
  definePolicy('RESERVE_FUND_COMMAND', OWNER_LIFECYCLE_MODES),
  // A report is put together from saved records; which stage the home is in does not change that, so an unset stage never stands in the way.
  definePolicy('PROPERTY_BRIEF_COMMAND', [...OWNER_LIFECYCLE_MODES, 'UNKNOWN'], { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PROJECT_TRACKER_CREATE', ALL_MODES),
  definePolicy('PROJECT_TRACKER_COMMAND', ALL_MODES),
  definePolicy('HOME_HABITS_GENERATE', ALL_MODES),
  definePolicy('DO_NOTHING_SIMULATION_RUN', ALL_MODES),
  definePolicy('SERVICE_PRICE_CHECK_RUN', ALL_MODES),
  definePolicy('INVENTORY_ITEM_CREATE', ALL_MODES),
  definePolicy('PROPERTY_CONTEXT_AREA_CAPTURE', ALL_MODES),
  definePolicy('DOCUMENT_LOOKUP', ALL_MODES),
  definePolicy('PROPERTY_SUMMARY', ALL_MODES),
  // A bounded read of normalized intelligence already derived for this home.
  // It does not become more reliable when a buying/owning/selling stage is
  // known, and the records exist in every mode — keep the framing neutral.
  definePolicy('INTELLIGENCE_ENVELOPE_QUERY', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_EVENT_RADAR_FEED', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_EVENT_RADAR_STATE', ALL_MODES),
  definePolicy('HOME_EVENT_RADAR_MARK_DONE', ALL_MODES),
  definePolicy('HOME_HABIT_UPDATE', ALL_MODES),
  definePolicy('SEASONAL_CHECKLIST_SETUP', ALL_MODES),
  definePolicy('HOME_EVENT_RADAR_FEEDBACK', ALL_MODES),
  definePolicy('HOME_EVENT_RADAR_TASK', ALL_MODES),
  definePolicy('HOME_EVENT_RADAR_PREFERENCES', ALL_MODES),
  definePolicy('HOME_CHANGE_SUMMARY', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_ACTIONS', ALL_MODES),
  definePolicy('OPERATIONAL_WORK_UPDATE', ALL_MODES),
  definePolicy('INSPECTION_FINDINGS', ALL_MODES),
  definePolicy('INSPECTION_FINDING_UPDATE', ALL_MODES),
  definePolicy('DOCUMENT_PROMOTION_REVIEW', ALL_MODES),
  definePolicy('DOCUMENT_PROMOTION_CONFIRM', ALL_MODES),
  definePolicy('GUIDANCE_JOURNEY_CREATE', ALL_MODES),
  definePolicy('REPLACEMENT_GUIDANCE', ALL_MODES),
  definePolicy('HVAC_DECISION_START', KNOWN_MODES),
  definePolicy('HVAC_DECISION_CONTINUE', KNOWN_MODES),
  // Phase 3 / PR 12b — same material-decision framing as HVAC_DECISION_START:
  // needs a known buying/owning/selling stage for correct framing.
  definePolicy('HVAC_SPECIALIST_ENGAGE', KNOWN_MODES),
  definePolicy('HVAC_DECISION_SCENARIO', KNOWN_MODES),
  definePolicy('HVAC_DECISION_ABANDON', KNOWN_MODES),
  definePolicy('HVAC_PREFERENCE_SAVE', OWNER_LIFECYCLE_MODES),
  definePolicy('HVAC_PREFERENCE_FORGET', OWNER_LIFECYCLE_MODES),
  definePolicy('HVAC_DECISION_OUTCOME_REPORT', KNOWN_MODES),
  definePolicy('HVAC_DECISION_OUTCOME_VIEW', KNOWN_MODES),
  definePolicy('HVAC_DECISION_OUTCOME_UNLINK', KNOWN_MODES),
  definePolicy('REFINANCE_ANALYSIS', ['OWNING']),
  definePolicy('REFINANCE_RATE_MONITOR', ['OWNING']),
  definePolicy('REFINANCE_COMMAND', ['OWNING']),
  definePolicy('SELL_HOLD_RENT_ANALYSIS', OWNER_LIFECYCLE_MODES),
  definePolicy('SELL_HOLD_RENT_COMMAND', OWNER_LIFECYCLE_MODES),
  definePolicy('BREAK_EVEN_ANALYSIS', OWNER_LIFECYCLE_MODES),
  definePolicy('NEIGHBORHOOD_CHANGE_FEED', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PAST_HAZARD_EXPOSURE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_STATUS_BOARD', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_HABITS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_DIGITAL_WILL', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_DIGITAL_WILL_CREATE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PLANT_CARE_OUTLOOK', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('NEGOTIATION_SHIELD_CASES', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_UPGRADE_SCENARIOS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('DIY_PROJECTS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('DIY_PROJECT_GUIDE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('DIY_STEP_UPDATE', ALL_MODES),
  definePolicy('DIY_PROJECT_COMPLETE', ALL_MODES),
  definePolicy('DIY_PROJECT_ABANDON', ALL_MODES),
  definePolicy('DIY_COMPLETION_RECOVER', ALL_MODES),
  definePolicy('DIY_TEMPLATE_BROWSE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('MAINTENANCE_TEMPLATES_BROWSE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('DIY_PROJECT_START', ALL_MODES),
  definePolicy('PROJECT_TRACKER_PROJECTS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('SERVICE_PRICE_CHECKS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_TIMELINE_EVENTS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('MATERIAL_SPECS_LIST', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PROPERTY_BRIEFS_LIST', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  // BICC-4.1: a buyer's own candidate homes; a prospective buyer has no property and so no operating mode (UNKNOWN), which is why every mode is allowed.
  definePolicy('CANDIDATE_HOMES_REVIEW', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('BUYER_GUIDANCE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('GUIDANCE_JOURNEYS_LIST', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HIRING_GUIDE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOME_BASICS_GUIDE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('SEASONAL_HOME_CARE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('GUIDANCE_JOURNEY_CONTINUE', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('GUIDANCE_STEP_SKIP', ALL_MODES),
  definePolicy('GUIDANCE_STEP_ACKNOWLEDGE', ALL_MODES),
  definePolicy('GUIDANCE_JOURNEY_DISMISS', ALL_MODES),
  definePolicy('HOA_COMPLIANCE_STATUS', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PRICE_FINALIZATIONS_LIST', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('DO_NOTHING_SIMULATION', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('WARRANTY_LOOKUP', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  // Explicit, not implicit: RECALL_REVIEW belongs to no skill, so execution never evaluated an audience policy for it and absence meant
  // "allowed in every mode". Exact-four may launch it as urgent work, and relying on absence is fragile (adding it to a skill later would
  // fail validation and fail closed). This entry states the current behavior: every mode, viewer floor, discoverable.
  definePolicy('RECALL_REVIEW', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('APPLIANCE_FAILURE_RISK', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('MAINTENANCE_BUDGET_FORECAST', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('HOUSEHOLD_INVITATION', OWNER_LIFECYCLE_MODES),
  definePolicy('QUOTE_COMPARISON_CREATE', ALL_MODES),
  definePolicy('QUOTE_COMPARISON_REVIEW', ALL_MODES),
  definePolicy('CAPITAL_RESERVE_PLAN', OWNER_LIFECYCLE_MODES),
  definePolicy('CAPITAL_ITEM_FUNDING_GOAL', OWNER_LIFECYCLE_MODES),
  definePolicy('ITEM_REPLACEMENT_COST', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('DATA_POINT_READ', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('ITEM_REPAIR_REPLACE_VERDICT', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('ITEM_RESERVE_ALLOCATION', ALL_MODES, { journeyPresentation: 'NEUTRAL' }),
  definePolicy('PROPERTY_TAX_APPEAL_READINESS', ALL_MODES),
  definePolicy('RENOVATION_PERMIT_READINESS', KNOWN_MODES),
  definePolicy('SELLER_PREP_CHECKLIST', OWNER_LIFECYCLE_MODES),
  definePolicy('SELLER_PREP_ITEM_DECISION', OWNER_LIFECYCLE_MODES),
  definePolicy('MAJOR_EVENT_ENTRY', OWNER_LIFECYCLE_MODES),
  // Buyer & Closing is transaction-scoped. These operations require an
  // active BUYING journey; UNKNOWN receives the standard context-required
  // explanation and OWNING/SELLING audiences do not discover them. Command
  // role floors still come from the immutable operation definitions.
  // The exception is the plan's own open work, which carries on for 90 days after closing (recentOwner).
  definePolicy('BUYER_PLAN_STATUS', ['BUYING'], { recentOwner: true }),
  definePolicy('BUYER_DEADLINES', ['BUYING'], { recentOwner: true }),
  definePolicy('BUYER_DOCUMENT_READINESS', ['BUYING']),
  definePolicy('BUYER_INSPECTION_REVIEW', ['BUYING']),
  definePolicy('BUYER_TASK_COMPLETE', ['BUYING'], { recentOwner: true }),
  definePolicy('BUYER_TASK_CREATE', ['BUYING']),
  definePolicy('BUYER_TASK_UPDATE', ['BUYING'], { recentOwner: true }),
  definePolicy('BUYER_MOVE_STATUS', ['BUYING'], { recentOwner: true }),
  definePolicy('BUYER_FINANCING_READINESS', ['BUYING']),
  definePolicy('BUYER_TITLE_ESCROW_READINESS', ['BUYING']),
  definePolicy('BUYER_WALKTHROUGH_READINESS', ['BUYING']),
  definePolicy('BUYER_DISCLOSURE_FUNDS_READINESS', ['BUYING']),
  definePolicy('BUYER_CLOSING_DAY_READINESS', ['BUYING']),
  definePolicy('BUYER_CONTRACT_TIMELINE', ['BUYING']),
  definePolicy('BUYER_NEGOTIATION_READINESS', ['BUYING']),
  definePolicy('BUYER_COST_READINESS', ['BUYING'], { recentOwner: true }),
  definePolicy('BUYER_FINDING_DISPOSITION', ['BUYING']),
  definePolicy('BUYER_LIFECYCLE_UPDATE', ['BUYING']),
];

export const ASK_AUDIENCE_POLICIES: Readonly<Record<string, AskAudiencePolicy>> = Object.freeze(
  Object.fromEntries(POLICIES.map((policy) => [`${policy.operationId}@${policy.operationVersion}`, policy])),
);

const ROLE_RANK: Record<Exclude<AskPropertyRoleFloor, null>, number> = { VIEWER: 1, CONTRIBUTOR: 2, OWNER: 3 };

export function getAskAudiencePolicy(operationId: AskOperationId, operationVersion = '1.0'): AskAudiencePolicy | undefined {
  return ASK_AUDIENCE_POLICIES[`${operationId}@${operationVersion}`];
}

export function evaluateAskAudienceApplicability(input: {
  policy: AskAudiencePolicy;
  accountRole: AskAccountRole;
  householdRole: HouseholdRole;
  operatingMode: AskOperatingMode;
  ownershipState?: OnboardingOwnershipState | null;
  purpose: 'EXECUTION' | 'DISCOVERY';
}): AskAudienceApplicabilityDecision {
  const base = { policyVersion: input.policy.policyVersion, operatingMode: input.operatingMode } as const;
  if (!input.policy.eligibleAccountRoles.includes(input.accountRole)) {
    return { ...base, outcome: 'INAPPLICABLE_BLOCK', allowed: false, discoverable: false, reasonCode: 'ASK_ACCOUNT_ROLE_NOT_ELIGIBLE' };
  }
  if (input.policy.minimumHouseholdRole && ROLE_RANK[input.householdRole] < ROLE_RANK[input.policy.minimumHouseholdRole]) {
    return { ...base, outcome: 'INAPPLICABLE_BLOCK', allowed: false, discoverable: false, reasonCode: 'ASK_PERMISSION_REQUIRED' };
  }
  const eligible = input.policy.eligibleOperatingModes.includes(input.operatingMode)
    || (input.policy.recentOwner && input.ownershipState === 'RECENT_OWNER');
  if (input.purpose === 'DISCOVERY') {
    if (!eligible || input.policy.discoveryBehavior === 'HIDE') {
      return { ...base, outcome: 'HIDDEN', allowed: false, discoverable: false, reasonCode: 'ASK_AUDIENCE_NOT_DISCOVERABLE' };
    }
    return {
      ...base,
      outcome: input.operatingMode === 'UNKNOWN' ? 'APPLICABLE_GENERAL' : 'APPLICABLE',
      allowed: true,
      discoverable: true,
      reasonCode: input.operatingMode === 'UNKNOWN' ? 'ASK_AUDIENCE_GENERAL_GUIDANCE' : null,
    };
  }
  if (eligible) {
    return {
      ...base,
      outcome: input.operatingMode === 'UNKNOWN' ? 'APPLICABLE_GENERAL' : 'APPLICABLE',
      allowed: true,
      discoverable: input.policy.discoveryBehavior === 'SHOW',
      reasonCode: input.operatingMode === 'UNKNOWN' ? 'ASK_AUDIENCE_GENERAL_GUIDANCE' : null,
    };
  }
  if (input.operatingMode === 'UNKNOWN' && input.policy.unknownModeBehavior === 'EXPLAIN') {
    return { ...base, outcome: 'CONTEXT_REQUIRED', allowed: false, discoverable: false, reasonCode: 'ASK_AUDIENCE_CONTEXT_REQUIRED' };
  }
  const explain = input.policy.ineligibleTypedRequestBehavior === 'EXPLAIN';
  return {
    ...base,
    outcome: explain ? 'INAPPLICABLE_EXPLAIN' : 'INAPPLICABLE_BLOCK',
    allowed: false,
    discoverable: false,
    reasonCode: explain ? 'ASK_AUDIENCE_INAPPLICABLE' : 'ASK_AUDIENCE_BLOCKED',
  };
}

export function isAskOperationDiscoverableForAudience(input: {
  operationId: AskOperationId;
  operationVersion?: string;
  accountRole: AskAccountRole;
  householdRole: HouseholdRole;
  operatingMode: AskOperatingMode;
  ownershipState?: OnboardingOwnershipState | null;
}): boolean {
  const policy = getAskAudiencePolicy(input.operationId, input.operationVersion ?? '1.0');
  if (!policy) return true;
  return evaluateAskAudienceApplicability({ ...input, policy, purpose: 'DISCOVERY' }).discoverable;
}

export function validateAskAudiencePolicies(): string[] {
  const issues: string[] = [];
  const supportedModes = new Set<AskOperatingMode>(ALL_MODES);
  const registeredOperations = new Set<AskOperationId>();
  for (const skill of Object.values(SKILL_DEFINITIONS)) {
    for (const operation of skill.operations) registeredOperations.add(operation.operationId);
  }
  for (const operationId of registeredOperations) {
    const operation = getAskOperationDefinition(operationId);
    const policy = getAskAudiencePolicy(operationId, operation.version);
    if (!policy) {
      issues.push(`${operationId}@${operation.version}: missing audience policy`);
      continue;
    }
    if (policy.policyVersion !== ASK_AUDIENCE_POLICY_VERSION) issues.push(`${operationId}: unsupported audience policy version`);
    if (policy.operationId !== operationId || policy.operationVersion !== operation.version) issues.push(`${operationId}: audience policy identity mismatch`);
    if (!policy.eligibleAccountRoles.length || policy.eligibleAccountRoles.some((role) => role !== 'HOMEOWNER')) issues.push(`${operationId}: unknown or empty account-role policy`);
    if (!policy.eligibleOperatingModes.length || policy.eligibleOperatingModes.some((mode) => !supportedModes.has(mode))) issues.push(`${operationId}: unknown or empty operating-mode policy`);
    if (policy.discoveryBehavior === 'SHOW' && policy.ineligibleTypedRequestBehavior === 'BLOCK') issues.push(`${operationId}: discovery exposure requires an explanation policy for ineligible typed requests`);
    if (operation.propertyRoleFloor && (!policy.minimumHouseholdRole || ROLE_RANK[policy.minimumHouseholdRole] < ROLE_RANK[operation.propertyRoleFloor])) {
      issues.push(`${operationId}: audience role floor is weaker than operation role floor`);
    }
    const skill = Object.values(SKILL_DEFINITIONS).find((candidate) => candidate.operations.some((reference) => reference.operationId === operationId));
    const operationReference = skill?.operations.find((reference) => reference.operationId === operationId);
    const providerReferences: readonly { id: string; version: string }[] = [
      ...(operationReference?.optionalContextProviders ?? []),
      ...(operationReference?.requiredContextProviders ?? []),
    ];
    const declaresJourney = providerReferences.some((provider) => provider.id === PROPERTY_JOURNEY_CONTEXT_PROVIDER.id && provider.version === PROPERTY_JOURNEY_CONTEXT_PROVIDER.version);
    if (!declaresJourney) issues.push(`${operationId}: audience-governed operation lacks the journey context provider`);
  }
  if (Object.keys(ASK_AUDIENCE_POLICIES).length !== POLICIES.length) issues.push('conflicting audience policies for an immutable operation version');
  return issues;
}
