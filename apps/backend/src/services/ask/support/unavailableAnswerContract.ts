import type { AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import type { AskOperationResult } from '../askOperationRegistry';

// BICC-ANS-008: the durable result identifies why an answer is unavailable.
// The category is deliberately small and homeowner-safe; the more precise,
// stable reasonCode remains available for telemetry and handler-specific copy.
export const UNAVAILABLE_REASON_CATEGORIES = [
  'MISSING_DATA', 'AMBIGUITY', 'AUTHORIZATION', 'UNSUPPORTED_SCOPE', 'SOURCE_UNAVAILABLE', 'TEMPORARY_FAILURE',
] as const;
export type UnavailableReasonCategory = typeof UNAVAILABLE_REASON_CATEGORIES[number];

const RULES: ReadonlyArray<readonly [UnavailableReasonCategory, RegExp]> = [
  ['AUTHORIZATION', /(?:AUTH|PERMISSION|ACCESS|FORBIDDEN|NOT_FOUND|OWNER|VIEWER|HOUSEHOLD)/i],
  ['AMBIGUITY', /(?:AMBIG|CLARIF|ENTITY_REQUIRED|TARGET_REQUIRED|SELECTION_REQUIRED|MULTIPLE)/i],
  ['MISSING_DATA', /(?:MISSING|NOT_RECORDED|NO_(?:DATA|INVENTORY|FILE|DOCUMENT|RECORD)|REQUIRED|INCOMPLETE|NEEDS_(?:DATA|CONTEXT|ENTITY|PROPERTY))/i],
  ['UNSUPPORTED_SCOPE', /(?:UNSUPPORTED|OUT_OF_SCOPE|NOT_APPLICABLE|REQUIRES_WORKFLOW|BOUNDARY|DISABLED|ROLLOUT)/i],
  ['SOURCE_UNAVAILABLE', /(?:SOURCE|PROVIDER|FEED|BENCHMARK|COVERAGE|ALLOWLIST|STORAGE|DOCUMENT|ATTACHMENT).*UNAVAILABLE|UNAVAILABLE.*(?:SOURCE|PROVIDER|FEED|BENCHMARK|COVERAGE|ALLOWLIST|STORAGE|DOCUMENT|ATTACHMENT)/i],
  ['TEMPORARY_FAILURE', /(?:TEMPOR|TIMEOUT|FAILED|FAILURE|INTERRUPT|RETRY|UNAVAILABLE|HEALTH|CIRCUIT|UPSTREAM)/i],
];

export function unavailableReasonCategory(reasonCode: string): UnavailableReasonCategory | null {
  for (const [category, pattern] of RULES) if (pattern.test(reasonCode)) return category;
  return null;
}

function withoutEmbeddedActions(block: AskPresentationBlock): AskPresentationBlock {
  // Handler-authored actions bypass the governed recovery candidate contract.
  // UNAVAILABLE results therefore carry recovery only through typed candidates,
  // whose `traits.recovery` and non-promotional status are enforced centrally.
  return 'actions' in block && Array.isArray(block.actions) && block.actions.length
    ? { ...block, actions: [] } as AskPresentationBlock
    : block;
}

export function enforceUnavailableAnswerContract(result: AskOperationResult): AskOperationResult {
  if (result.status !== 'UNAVAILABLE') return result;
  const supplied = result.reasonCode?.trim() ?? '';
  const category = supplied ? unavailableReasonCategory(supplied) : null;
  const reasonCode = supplied && category ? supplied : 'ASK_UNAVAILABLE_REASON_UNSPECIFIED';
  return {
    ...result,
    reasonCode,
    blocks: result.blocks.map(withoutEmbeddedActions),
    parameters: {
      ...(result.parameters ?? {}),
      unavailableReason: {
        category: category ?? 'TEMPORARY_FAILURE',
        originalReasonCodeRecognized: Boolean(category),
      },
    },
  };
}
