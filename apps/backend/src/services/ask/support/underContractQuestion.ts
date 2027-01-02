// Home Buyer review (2027-01-01). Questions that name no purchase ("What's overdue?") are about upkeep on a home someone owns, and about the closing on a home they are
// still buying. Whole-message forms only, and only reads: the home's recorded stage decides, never the wording.
import type { AskOperationId } from '../askOperationRegistry';

const DAYS = '(?:seven|7|few) days';
const QUESTIONS: ReadonlyArray<readonly [AskOperationId, RegExp]> = [
  ['BUYER_DEADLINES', /^(?:what(?:'s| is)|is anything|show(?: me)?(?: what(?:'s| is))?) (?:overdue|late|past due)$/],
  ['BUYER_DEADLINES', new RegExp(`^(?:what(?:'s| is)|what do i have|is anything|show(?: me)?(?: what(?:'s| is))?) (?:due|coming up)(?: (?:this week|next week|soon|in the next ${DAYS}|in the next week|over the next ${DAYS}))?$`)],
  ['BUYER_DEADLINES', /^(?:what are )?(?:my|our|the) (?:next |upcoming )?deadlines$/],
  ['BUYER_DEADLINES', /^what is due before closing$/],
  ['BUYER_PLAN_STATUS', /^what (?:should|do) (?:i|we) (?:need to )?do (?:next|now|first)(?: for this purchase)?$/],
  ['BUYER_PLAN_STATUS', /^show (?:my|our) remaining purchase tasks$/],
  ['BUYER_CONTRACT_TIMELINE', /^(?:which|what) contract dates (?:still )?need confirmation$/],
  ['BUYER_NEGOTIATION_READINESS', /^what (?:should|can) (?:i|we) negotiate$/],
  ['BUYER_NEGOTIATION_READINESS', /^(?:which|what) findings should (?:i|we) negotiate$/],
  ['BUYER_INSPECTION_REVIEW', /^(?:which|what) (?:inspection )?findings (?:still )?need (?:my |our )?(?:attention|review|a decision)$/],
  ['BUYER_FINDING_DISPOSITION', /^(?:classify|decide on) (?:my|our) (?:inspection )?findings$/],
  ['BUYER_FINANCING_READINESS', /^(?:what|which) financing items (?:could|might) delay closing$/],
  ['BUYER_LOAN_ESTIMATES', /^(?:show )?(?:my|our) loan estimates$/],
  ['BUYER_INSURANCE_READINESS', /^(?:show )?(?:my|our) insurance quotes for closing$/],
  ['BUYER_TITLE_ESCROW_READINESS', /^what is (?:still )?open with title (?:or|and) escrow$/],
  ['BUYER_DOCUMENT_READINESS', /^(?:which|what) (?:closing|transaction) documents (?:need review|are missing(?: before closing)?)$/],
  ['BUYER_DISCLOSURE_FUNDS_READINESS', /^what changed in (?:my|our) closing disclosure$/],
  ['BUYER_WALKTHROUGH_READINESS', /^what is left for (?:my|our) final walkthrough$/],
  ['BUYER_CLOSING_DAY_READINESS', /^what do (?:i|we) need for closing day$/],
  ['BUYER_MOVE_STATUS', /^(?:how is|what(?:'s| is) the status of) (?:my|our) move(?: progressing)?$/],
  ['BUYER_MOVE_STATUS', /^(?:show )?(?:my|our) moving (?:tasks|plan|status)$/],
  ['BUYER_COST_READINESS', /^what could cost (?:me|us) money in the first 90 days$/],
];

const plain = (message: string) => message.toLowerCase().replace(/[’]/g, "'").replace(/[?.!,]+/g, ' ').replace(/\s+/g, ' ').trim();

export function underContractOperation(message: string): AskOperationId | null {
  const text = plain(message);
  return QUESTIONS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
