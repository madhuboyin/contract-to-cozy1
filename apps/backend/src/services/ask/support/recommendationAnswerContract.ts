import type { AskOperationId, AskOperationResult } from '../askOperationRegistry';

export const RECOMMENDATION_OPERATION_IDS: ReadonlySet<string> = new Set<AskOperationId>([
  'REPLACEMENT_GUIDANCE', 'REFINANCE_ANALYSIS', 'BREAK_EVEN_ANALYSIS', 'SELL_HOLD_RENT_ANALYSIS', 'QUOTE_COMPARISON_REVIEW',
  'RENOVATION_PERMIT_READINESS', 'SELLER_PREP_CHECKLIST', 'FINANCING_OVERVIEW', 'HVAC_DECISION_START', 'HVAC_DECISION_CONTINUE',
  'HVAC_SPECIALIST_ENGAGE', 'HVAC_DECISION_SCENARIO',
]);
const SETTLED = new Set(['ANSWERED', 'READY_WITH_LIMITATIONS', 'COMPLETED']);

const sentenceList = (values: string[]): string => values.length ? values.join('; ') : 'none separately identified';

// Internal record ids and fingerprints mean nothing to a homeowner.
const INTERNAL_EVIDENCE = /^Ownership-cost (?:snapshot|forecast):/i;
const plainDate = (iso: string): string => {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

function evidenceSentences(result: AskOperationResult): string[] {
  const items = result.blocks
    .flatMap((block) => block.type === 'EVIDENCE' ? block.items : [])
    .filter((item) => !INTERNAL_EVIDENCE.test(item.label));
  const dates = new Set(items.map((item) => (item.observedAt ? plainDate(item.observedAt) : '')));
  // One shared date is said once, not after every source.
  const shared = dates.size === 1 && !dates.has('') ? [...dates][0] : null;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const item of items) {
    const line = shared || !item.observedAt ? `${item.label} (${item.source}${shared || item.observedAt ? '' : ', date unknown'})` : `${item.label} (${item.source}, as of ${plainDate(item.observedAt)})`;
    if (!seen.has(line)) { seen.add(line); lines.push(line); }
  }
  if (shared && lines.length) lines.push(`all as of ${shared}`);
  return lines;
}

export function enforceRecommendationAnswerContract(result: AskOperationResult, operationId: string | null): AskOperationResult {
  if (!operationId || !RECOMMENDATION_OPERATION_IDS.has(operationId) || !SETTLED.has(result.status)) return result;
  if (result.blocks.some((block) => block.id === 'recommendation-disclosure')) return result;
  const evidence = evidenceSentences(result);
  const assumptions = result.blocks.flatMap((block) => block.type === 'ASSUMPTIONS' ? block.items : []);
  const evidenceText = evidence.length
    ? sentenceList(evidence)
    : 'the validated record and analysis blocks shown in this answer; no separate evidence citation was supplied';
  const assumptionText = assumptions.length
    ? sentenceList(assumptions)
    : 'the shown records are complete and current; no additional structured assumptions were supplied';
  const hasBoundary = result.blocks.some((block) => block.type === 'BOUNDARY');
  return {
    ...result,
    blocks: [...result.blocks, {
      type: 'LIMITATION', id: 'recommendation-disclosure', title: 'Recommendation basis and decision boundary', severity: 'INFO',
      // One point per line: the card shows a list, not a paragraph.
      body: [
        `Evidence used: ${evidenceText}.`,
        `Assumptions: ${assumptionText}.`,
        'Material uncertainty and tradeoffs remain in cost, timing, condition, risk tolerance, and facts that are missing or may change.',
        ...(hasBoundary ? [] : [
          'This is decision support, not a guarantee.',
          'Use a qualified inspector, financial, tax, legal, insurance, or trade professional when the decision depends on their expertise or has material safety, legal, coverage, structural, or financial consequences.',
        ]),
      ].join('\n'),
    }],
  };
}
