// Home Buyer review (2027-01-01). Questions that name no purchase ("What's overdue?") are about upkeep on a home someone owns, and about the closing on a home they are
// still buying. Whole-message forms only, and only reads: the home's recorded stage decides, never the wording.
import type { AskOperationId } from '../askOperationRegistry';

const DAYS = '(?:seven|7|few) days';
const QUESTIONS: ReadonlyArray<readonly [AskOperationId, RegExp]> = [
  ['BUYER_DEADLINES', /^(?:what(?:'s| is)|is anything|show(?: me)?(?: what(?:'s| is))?) (?:overdue|late|past due)$/],
  ['BUYER_DEADLINES', new RegExp(`^(?:what(?:'s| is)|what do i have|is anything|show(?: me)?(?: what(?:'s| is))?) (?:due|coming up)(?: (?:this week|next week|soon|in the next ${DAYS}|in the next week|over the next ${DAYS}))?$`)],
  ['BUYER_DEADLINES', /^(?:what are )?(?:my|our|the) (?:next |upcoming )?deadlines$/],
  ['BUYER_PLAN_STATUS', /^what (?:should|do) (?:i|we) (?:need to )?do (?:next|now|first)$/],
  ['BUYER_NEGOTIATION_READINESS', /^what (?:should|can) (?:i|we) negotiate$/],
  ['BUYER_INSPECTION_REVIEW', /^(?:which|what) (?:inspection )?findings (?:still )?need (?:my |our )?(?:attention|review|a decision)$/],
];

const plain = (message: string) => message.toLowerCase().replace(/[’]/g, "'").replace(/[?.!,]+/g, ' ').replace(/\s+/g, ' ').trim();

export function underContractOperation(message: string): AskOperationId | null {
  const text = plain(message);
  return QUESTIONS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
