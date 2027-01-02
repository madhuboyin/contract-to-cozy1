import { useQuery } from '@tanstack/react-query';
import type { PurchaseHome } from '../api/endpoints';
import { api } from '../services';
import type { ConciergeHomeView } from './contracts';
import type { IconName } from '../ui/Icon';
import type { AskRequest } from './decode';

/** Where operations of a conversation about no home are kept on the device. Never sent to the server. */
export const NO_HOME = 'no-home';
export const LOOKING = 'Looking to buy';

/** What someone asks before there is a home. The server knows each by its words (buyerGuidance.ts), and answers without one. */
export const SHOPPING_QUESTIONS: ReadonlyArray<{ message: string; icon: IconName }> = [
  { message: 'How does buying a home work?', icon: 'check' },
  { message: 'What can I afford?', icon: 'money' },
  { message: 'What should I check when buying a home?', icon: 'search' },
  { message: 'What are the costs of buying a home?', icon: 'receipt' },
  { message: 'What happens at a home inspection?', icon: 'eye' },
  { message: 'How much should I offer for a home?', icon: 'compare' },
];

export interface Tool { id: string; label: string; message: string; operationId: string; icon: IconName; aliases?: string[] }
const tool = (id: string, label: string, message: string, operationId: string, icon: IconName, aliases?: string[]): Tool => ({ id: `purchase:${id}`, label, message, operationId, icon, aliases });

// The same questions the website's purchase bar asks (BuyerPurchaseBar.tsx), each with the operation that answers it.
const NEXT = tool('next', 'My next step', 'What should I do next for this purchase?', 'BUYER_PLAN_STATUS', 'check', ['buying steps', 'closing plan']);
const DATES = tool('dates', 'Deadlines', 'What is due before closing?', 'BUYER_DEADLINES', 'calendar', ['due', 'overdue', 'blocking closing']);
const CONTRACT = tool('contract', 'Contract dates', 'Which contract dates still need confirmation?', 'BUYER_CONTRACT_TIMELINE', 'document', ['contingency', 'offer']);
const INSPECTION = tool('inspection', 'Inspection findings', 'Which inspection findings still need a decision?', 'BUYER_INSPECTION_REVIEW', 'search');
const NEGOTIATE = tool('negotiate', 'What to negotiate', 'Which findings should I negotiate?', 'BUYER_NEGOTIATION_READINESS', 'chat', ['seller', 'repairs', 'credit']);
const FINANCING = tool('financing', 'Financing', 'What financing items could delay closing?', 'BUYER_FINANCING_READINESS', 'money', ['lender', 'mortgage', 'appraisal', 'underwriting']);
const ESTIMATES = tool('estimates', 'Loan estimates', 'Show my loan estimates', 'BUYER_LOAN_ESTIMATES', 'compare', ['lender offers', 'rates']);
const INSURANCE = tool('insurance', 'Insurance for closing', 'Show my insurance quotes for closing', 'BUYER_INSURANCE_READINESS', 'shield', ['binder', 'homeowners insurance']);
const TITLE = tool('title', 'Title and escrow', 'What is still open with title or escrow?', 'BUYER_TITLE_ESCROW_READINESS', 'box', ['survey', 'hoa']);
const PAPERS = tool('documents', 'Closing documents', 'Which closing documents need review?', 'BUYER_DOCUMENT_READINESS', 'document', ['paperwork', 'inspection report', 'purchase agreement', 'contract documents']);
const DISCLOSURE = tool('disclosure', 'Closing Disclosure and funds', 'What changed in my Closing Disclosure?', 'BUYER_DISCLOSURE_FUNDS_READINESS', 'receipt', ['cash to close', 'wire']);
const WALKTHROUGH = tool('walkthrough', 'Final walkthrough', 'What is left for my final walkthrough?', 'BUYER_WALKTHROUGH_READINESS', 'eye');
const CLOSING = tool('closing', 'Closing day', 'What do I need for closing day?', 'BUYER_CLOSING_DAY_READINESS', 'home', ['what to bring']);
const MOVE = tool('move', 'Moving tasks', 'How is my move progressing?', 'BUYER_MOVE_STATUS', 'box', ['movers', 'utilities', 'possession']);
const COSTS = tool('costs', 'First 90 days’ costs', 'What could cost me money in the first 90 days?', 'BUYER_COST_READINESS', 'money');
const LEFT = tool('left', 'What’s left to do', 'Show my remaining purchase tasks', 'BUYER_PLAN_STATUS', 'check', ['first steps']);

const DECIDE = tool('decide', 'Decide on findings', 'Classify my inspection findings', 'BUYER_FINDING_DISPOSITION', 'check', ['repairs', 'post-close', 'dismiss']);
const REPAIRS = tool('repairs', 'Repairs from your inspection', 'Show my open inspection findings', 'INSPECTION_FINDINGS', 'wrench', ['findings', 'inspector']);
const FILES = tool('files', 'Purchase documents', 'Show my documents', 'DOCUMENT_LOOKUP', 'document', ['closing papers', 'deed', 'disclosure']);

export type PurchaseStage = 'buying' | 'owned';
const AFFORD = tool('afford', 'Affordability', 'How much home can I afford?', 'BUYER_GUIDANCE', 'money', ['budget']);

// The selected property's journey is available independently of the plan details.
export function isBuying(journey: ConciergeHomeView['journeyContext'] | undefined) {
  return journey?.state === 'AVAILABLE' && (journey.ownershipState === 'SHOPPING' || journey.ownershipState === 'UNDER_CONTRACT'
    || (journey.operatingMode === 'BUYING' && (!journey.ownershipState || journey.ownershipState === 'UNKNOWN')));
}

export const BUYING_SECTIONS = [
  { title: 'My purchase', detail: 'Next steps and deadlines', tools: [NEXT, DATES, CONTRACT] },
  { title: 'Inspection & negotiation', detail: 'Findings and repairs', tools: [INSPECTION, DECIDE, NEGOTIATE] },
  { title: 'Financing', detail: 'Loan estimates and budget', tools: [FINANCING, ESTIMATES, AFFORD] },
  { title: 'Insurance & title', detail: 'Quotes and escrow', tools: [INSURANCE, TITLE] },
  { title: 'Documents', detail: 'Contracts and reports', tools: [PAPERS] },
  { title: 'Closing', detail: 'Funds and walkthrough', tools: [DISCLOSURE, WALKTHROUGH, CLOSING] },
  { title: 'Moving in', detail: 'Possession and early costs', tools: [MOVE, COSTS] },
];

export const purchaseTools = (stage: PurchaseStage): Array<{ title: string; tools: Tool[] }> => (stage === 'owned'
  ? [{ title: 'Your first 90 days', tools: [LEFT, MOVE, COSTS] }, { title: 'From your purchase', tools: [REPAIRS, FILES] }]
  : BUYING_SECTIONS);
export const toolRequest = (t: Pick<Tool, 'message' | 'operationId'>): AskRequest => ({ message: t.message, launchContext: { surface: 'MOBILE_ASK', operationId: t.operationId } });

const PHASES: Record<string, { label: string; tools: Tool[] }> = {
  EXPLORING: { label: 'Planning your purchase', tools: [ESTIMATES] },
  OFFER_CONTRACT: { label: 'Under contract', tools: [CONTRACT, FINANCING] },
  DUE_DILIGENCE: { label: 'Inspection and loan', tools: [INSPECTION, FINANCING] },
  CLOSING_PREP: { label: 'Getting ready to close', tools: [DISCLOSURE, WALKTHROUGH, CLOSING] },
  CLOSED: { label: 'Welcome home', tools: [MOVE, COSTS] },
  MOVE_IN: { label: 'Moving in', tools: [MOVE, COSTS] },
  FIRST_30_DAYS: { label: 'Your first month', tools: [MOVE, COSTS] },
  DAYS_31_TO_90: { label: 'Your first 90 days', tools: [COSTS] },
};

export interface PurchaseCard {
  stage: PurchaseStage; phaseKey?: string; label: string; /** Nothing moves until it is resumed. */ paused: boolean;
  /** As the plan holds it: a calendar day, or none. */ closing: string | null;
  /** When it became theirs, and how many days ago. */ owned?: { since: string; days: number }; /** Still open though closing has passed. */ left?: number;
  done: number; total: number; percent: number; /** What the plan says comes next. */ next: string | null; first: Tool; tools: Tool[];
}

/** The purchase this home is in, or the first weeks after it. Null when it is in neither. */
export function purchaseCard(home: PurchaseHome | undefined): PurchaseCard | null {
  const owner = home?.recentOwner;
  if (owner) {
    const phase = PHASES[owner.journey.stage];
    const { resolved, total, percent } = owner.journey.progress;
    const { ownershipStartedAt: since, daysSinceOwnershipStart: days, openFromBeforeClosing: left } = owner.journey;
    return phase ? { stage: 'owned', label: phase.label, paused: false, closing: null, done: resolved, total, percent, next: null, first: LEFT,
      tools: owner.evidence?.openMaterialFindingCount ? [...phase.tools, REPAIRS] : phase.tools, ...(since && days !== undefined ? { owned: { since, days } } : {}), ...(left ? { left } : {}) } : null;
  }
  const plan = home?.overview;
  if (!plan || !['ACTIVE', 'PAUSED'].includes(plan.journey.status)) return null;
  const phase = PHASES[plan.journey.stage];
  if (!phase) return null;
  const paused = plan.journey.status === 'PAUSED';
  const { completed, total, percent } = plan.journey.progress;
  return { stage: 'buying', phaseKey: plan.journey.stage, label: paused ? 'Purchase paused' : phase.label, paused, closing: plan.journey.targetCloseDate, done: completed, total, percent,
    next: paused ? null : plan.nextAction?.title ?? null, first: paused ? { ...NEXT, label: 'Plan status' } : NEXT, tools: paused ? [] : [DATES, ...phase.tools] };
}
/** No plan, or not this person's to see: nothing to show, and nothing went wrong. */
const NOT_HERE = new Set<unknown>([403, 404]);

/** Read only for a home the server says is being bought, or was just bought; for every other home it is never asked for. */
export function usePurchase(propertyId: string, journey: ConciergeHomeView['journeyContext'] | undefined) {
  const wanted = journey?.state === 'AVAILABLE' && ['SHOPPING', 'UNDER_CONTRACT', 'RECENT_OWNER'].includes(journey.ownershipState ?? '');
  const read = useQuery({ queryKey: ['purchase', propertyId], queryFn: ({ signal }) => api.ask.purchase(propertyId, signal), enabled: wanted, staleTime: 0, retry: false });
  return { card: wanted ? purchaseCard(read.data) : null, pending: wanted && read.isPending, failed: wanted && read.isError && !read.data && !NOT_HERE.has((read.error as { status?: unknown }).status), reload: read.refetch };
}
/** Only the home's owner can do this; for anyone else the answer says so. */
export const RESUME: AskRequest = { message: 'Resume my purchase', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_LIFECYCLE_UPDATE' } };
