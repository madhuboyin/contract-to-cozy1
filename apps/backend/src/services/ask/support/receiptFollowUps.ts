// What a confirmation receipt offers next, now that it cannot link to a desktop page (owner decision 2026-10-10: Ask never sends the homeowner to
// a desktop page). Each entry is an ordinary question that routes, deterministically, to the in-Ask answer that shows the record the receipt is about;
// `operationId` is what that question must resolve to, and receiptFollowUps.test.js proves it for every entry.
export const RECEIPT_FOLLOW_UPS = {
  TIMELINE: { label: 'Show my home timeline', message: 'Show my home timeline', operationId: 'HOME_TIMELINE_EVENTS' },
  WARRANTIES: { label: 'Show my warranties', message: 'Show my warranties', operationId: 'WARRANTY_LOOKUP' },
  INVENTORY: { label: 'Show my home inventory', message: 'Show my home inventory', operationId: 'INVENTORY_LOOKUP' },
  ROOMS: { label: 'Show my rooms', message: 'Show my rooms', operationId: 'PROPERTY_SUMMARY' },
  PROPERTY_RECORD: { label: 'Show my home record', message: 'Give me a summary of my home record', operationId: 'PROPERTY_SUMMARY' },
  DOCUMENTS: { label: 'Show my documents', message: 'Show my documents', operationId: 'DOCUMENT_LOOKUP' },
  MAINTENANCE: { label: 'Show pending maintenance', message: 'What maintenance is pending?', operationId: 'MAINTENANCE_STATUS' },
  HOME_ACTIONS: { label: 'Show what needs attention', message: 'What needs my attention next?', operationId: 'HOME_ACTIONS' },
  BUYER_PLAN: { label: 'Show my purchase status', message: 'What is the status of my home purchase?', operationId: 'BUYER_PLAN_STATUS' },
  BUYER_INSPECTION: { label: 'Show inspection decisions', message: 'Which inspection findings still need a decision?', operationId: 'BUYER_INSPECTION_REVIEW' },
  INSPECTION_FINDINGS: { label: 'Show open inspection findings', message: 'Show my open inspection findings', operationId: 'INSPECTION_FINDINGS' },
  CLAIMS: { label: 'Show my claims', message: 'Do I have any pending claims?', operationId: 'INCIDENT_CLAIM_STATUS' },
  RECALLS: { label: 'Show my recall matches', message: 'Show my open recall matches', operationId: 'RECALL_REVIEW' },
  SELLER_PREP: { label: 'Show my sale readiness checklist', message: 'Show my sale readiness checklist', operationId: 'SELLER_PREP_CHECKLIST' },
  GUIDED_PLANS: { label: 'Show my guided plan', message: 'Show my guided plan', operationId: 'GUIDANCE_JOURNEYS_LIST' },
  QUOTES: { label: 'Show my quote comparisons', message: 'Show my quote comparisons', operationId: 'QUOTE_COMPARISON_REVIEW' },
  MATERIAL_SPECS: { label: 'Show my material specs', message: 'Show my material specs', operationId: 'MATERIAL_SPECS_LIST' },
  PLANT_CARE: { label: 'Show my plant care outlook', message: 'Show my plant care outlook', operationId: 'PLANT_CARE_OUTLOOK' },
  HOME_HABITS: { label: 'Show my home habits', message: 'Show my home habits', operationId: 'HOME_HABITS' },
  DO_NOTHING: { label: 'Show my do-nothing simulation', message: 'Show my do-nothing simulation', operationId: 'DO_NOTHING_SIMULATION' },
  PRICE_CHECKS: { label: 'Show my quote checks', message: 'Show my service price radar', operationId: 'SERVICE_PRICE_CHECKS' },
  RADAR: { label: 'Show my home event radar', message: 'Show my home event radar feed', operationId: 'HOME_EVENT_RADAR_FEED' },
  // Places to go when a request ends without an answer (support/wayForward.ts).
  CONTINUITY_PLAN: { label: 'Show my home continuity plan', message: 'Show my home continuity plan', operationId: 'HOME_DIGITAL_WILL' },
  PROJECTS: { label: 'Show my projects', message: 'Show my projects in the project tracker', operationId: 'PROJECT_TRACKER_PROJECTS' },
  DIY_PROJECTS: { label: 'Show my DIY projects', message: 'Show my DIY projects', operationId: 'DIY_PROJECTS' },
  WORK_ITEMS: { label: 'Show my open work items', message: 'Show my open work items', operationId: 'HOME_WORK_ITEMS' },
  OWNERSHIP_COSTS: { label: 'Show my ownership costs', message: 'Show my current ownership costs', operationId: 'OWNERSHIP_COSTS' },
  RESERVE_PLAN: { label: 'Show my capital reserve plan', message: 'Show my capital reserve plan.', operationId: 'CAPITAL_RESERVE_PLAN' },
  PROPERTY_BRIEFS: { label: 'Show my property briefs', message: 'Show my property briefs', operationId: 'PROPERTY_BRIEFS_LIST' },
  REFINANCE: { label: 'Show my refinance analysis', message: 'Should I refinance?', operationId: 'REFINANCE_ANALYSIS' },
  FINANCING: { label: 'Show my financing', message: 'Show my financing', operationId: 'FINANCING_OVERVIEW' },
  INSURANCE: { label: 'Show my insurance policies', message: 'Show my insurance policies', operationId: 'COVERAGE_GAPS' },
  PERMITS: { label: 'Show my permits', message: 'Show my permits', operationId: 'PERMIT_TRACKER_STATUS' },
  HOA: { label: 'Show my HOA compliance', message: 'Show my HOA compliance', operationId: 'HOA_COMPLIANCE_STATUS' },
  SAVINGS: { label: 'Show my savings opportunities', message: 'Show my savings opportunities', operationId: 'SAVINGS_OPPORTUNITIES' },
  PROPERTY_TAX: { label: 'Show my property tax appeal', message: 'Show my property tax appeal readiness', operationId: 'PROPERTY_TAX_APPEAL_READINESS' },
  RENOVATION: { label: 'Show my upgrade ideas', message: 'Is my renovation ready to start?', operationId: 'RENOVATION_PERMIT_READINESS' },
  NEGOTIATIONS: { label: 'Show my negotiation cases', message: 'Show my negotiation cases', operationId: 'NEGOTIATION_SHIELD_CASES' },
  HOME_BRIEFING: { label: 'Show my home briefing', message: 'Show my home briefing', operationId: 'HOME_BRIEFING_VIEW' },
  SELL_HOLD_RENT: { label: 'Compare selling, holding and renting', message: 'Should I sell, hold, or rent my home?', operationId: 'SELL_HOLD_RENT_ANALYSIS' },
  UPGRADES: { label: 'Show my saved upgrades', message: 'Show my home upgrade options', operationId: 'HOME_UPGRADE_SCENARIOS' },
  HOUSEHOLD: { label: 'Show who is in my household', message: 'Who is in my household?', operationId: 'HOUSEHOLD_ACCESS_SUMMARY' },
  INSPECTION_REPORTS: { label: 'Show my inspection reports', message: 'Show my inspection reports', operationId: 'INSPECTION_REPORTS' },
  PRICE_AGREEMENTS: { label: 'Show my price agreements', message: 'Show my price finalizations', operationId: 'PRICE_FINALIZATIONS_LIST' },
  PAST_HAZARDS: { label: 'Show past hazards', message: 'Show my past hazard exposure', operationId: 'PAST_HAZARD_EXPOSURE' },
  CAPABILITIES: { label: 'See what I can ask', message: 'What can Ask help me with?', operationId: 'CAPABILITY_DISCOVERY' },
} as const;
export type ReceiptFollowUpKey = keyof typeof RECEIPT_FOLLOW_UPS;

/**
 * The registered Suggested Next Actions outcome each receipt button is the same destination as, so an equivalent compact chip is
 * de-duplicated against it. A key absent here has no registered equivalent outcome and is presentation-only (never inferred from text).
 */
export const RECEIPT_FOLLOW_UP_OUTCOME_KEYS: Readonly<Partial<Record<ReceiptFollowUpKey, string>>> = {
  TIMELINE: 'REVIEW_HOME_TIMELINE',
  WARRANTIES: 'REVIEW_WARRANTIES',
  INVENTORY: 'REVIEW_HOME_INVENTORY',
  DOCUMENTS: 'REVIEW_DOCUMENTS',
  MAINTENANCE: 'REVIEW_MAINTENANCE_STATUS',
  HOME_ACTIONS: 'REVIEW_HOME_ACTIONS',
  BUYER_PLAN: 'REVIEW_BUYER_PLAN',
  INSPECTION_FINDINGS: 'REVIEW_INSPECTION_FINDINGS',
  RECALLS: 'REVIEW_RECALLS',
  QUOTES: 'REVIEW_QUOTES',
};

/** The typed in-Ask action a receipt carries in place of a link: it starts the ordinary read question for the record the receipt is about. */
export function receiptFollowUpAction(key: ReceiptFollowUpKey) {
  const entry = RECEIPT_FOLLOW_UPS[key];
  const outcomeKey = RECEIPT_FOLLOW_UP_OUTCOME_KEYS[key];
  return {
    id: `receipt-show-${key.toLowerCase().replace(/_/g, '-')}`, label: entry.label, interactionType: 'START_WORKFLOW' as const,
    message: entry.message, operationId: entry.operationId, style: 'SECONDARY' as const,
    ...(outcomeKey ? { outcomeKey } : {}),
  };
}

/** True only for exactly the action receiptFollowUpAction builds, so the trust policy can allow it on any receipt without a per-operation list. */
export function isReceiptFollowUpAction(action: { id: string; label?: string; href?: string; interactionType?: string; message?: string; operationId?: string }): boolean {
  if (action.href || action.interactionType !== 'START_WORKFLOW') return false;
  return (Object.keys(RECEIPT_FOLLOW_UPS) as ReceiptFollowUpKey[]).some((key) => {
    const expected = receiptFollowUpAction(key);
    return action.id === expected.id && action.label === expected.label && action.message === expected.message && action.operationId === expected.operationId;
  });
}
