import type { AskOperationId, AskOperationResult } from '../askOperationRegistry';

// BICC-ANS-006: material uncertainty is declared per operation, rather than
// inferred from answer prose. These declarations are also the source of truth
// for ESTIMATE answer-mode assignment.
export const ESTIMATE_DISCLOSURES: Readonly<Partial<Record<AskOperationId, string>>> = Object.freeze({
  MAINTENANCE_FORECAST: 'recorded maintenance history plus projected due dates, default intervals, and expected costs',
  MAINTENANCE_BUDGET_FORECAST: 'planned maintenance timing and recorded or default task-cost assumptions',
  APPLIANCE_FAILURE_RISK: 'recorded age and condition compared with typical service-life assumptions',
  CAPITAL_RESERVE_PLAN: 'capital-item cost ranges, expected-life windows, cost growth, and funding timing',
  CAPITAL_ITEM_FUNDING_GOAL: 'the item cost range, replacement window, target date, and currently recorded funding',
  ITEM_REPLACEMENT_COST: 'stored replacement-cost ranges, expected-life windows, and cost-growth assumptions',
  SAVINGS_OPPORTUNITIES: 'recorded household costs, program eligibility assumptions, and estimated benefit amounts',
  OWNERSHIP_COSTS: 'recorded recurring costs together with defaults used where a cost is missing',
  HOME_UPGRADE_SCENARIOS: 'scenario cost, benefit, timing, and household-use assumptions',
  PROPERTY_TAX_APPEAL_READINESS: 'recorded assessment facts, comparable availability, and reviewed-rule coverage',
});

export const ESTIMATE_OPERATION_IDS: ReadonlySet<string> = new Set(Object.keys(ESTIMATE_DISCLOSURES));
const SETTLED = new Set(['ANSWERED', 'READY_WITH_LIMITATIONS', 'COMPLETED']);

export function enforceEstimateAnswerContract(result: AskOperationResult, operationId: string | null): AskOperationResult {
  if (!operationId || !ESTIMATE_OPERATION_IDS.has(operationId) || !SETTLED.has(result.status)) return result;
  if (result.blocks.some((block) => block.id === 'estimate-disclosure')) return result;
  // No rules for this location: nothing was estimated, so there is nothing to qualify.
  if (result.reasonCode === 'PROPERTY_TAX_RULE_COVERAGE_UNAVAILABLE') return result;
  const assumptions = ESTIMATE_DISCLOSURES[operationId as AskOperationId];
  return {
    ...result,
    blocks: [...result.blocks, {
      type: 'LIMITATION', id: 'estimate-disclosure', title: 'Estimate assumptions and uncertainty',
      // One point per line: the card shows a list, not a paragraph.
      body: [
        'This is a planning estimate, not a quote.',
        `Material assumptions: ${assumptions}.`,
        'Figures use a range when the underlying source provides one; otherwise a point estimate means a meaningful range was not available.',
        'Source and as-of dates are shown in the evidence above when recorded; an absent date means the source timing is unknown.',
      ].join('\n'),
      severity: 'INFO',
    }],
  };
}
