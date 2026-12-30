// Ask support: no answer ends with nothing to do. A request that could not be carried out ("That plan is no longer available", "A contributor or owner can
// change this") is excluded from the ordinary "Ask next" row, so many of those messages used to be a dead end. This gives any such result one button: the
// list or answer the request belongs to, as an ordinary read question. Every destination is an entry in RECEIPT_FOLLOW_UPS, so the trust policy already
// knows it and a test already proves where its question lands.
import type { AskOperationResult, AskOperationId } from '../askOperationRegistry';
import { getAskOperationDefinition } from '../askOperationRegistry';
import { RECEIPT_FOLLOW_UPS, receiptFollowUpAction, type ReceiptFollowUpKey } from './receiptFollowUps';

const UNFINISHED_STATUSES: ReadonlySet<string> = new Set(['NOT_APPLICABLE', 'BLOCKED']);
const GONE = /(?:_NOT_FOUND|_NOT_AVAILABLE|_CHANGED|_TARGET_REQUIRED|_ACTION_REQUIRED|_ACTION_INVALID)$/;

/** Where each kind of request belongs, by the start of its operation id. The longest match wins. */
const DESTINATIONS: Readonly<Record<string, ReceiptFollowUpKey>> = {
  MAINTENANCE_: 'MAINTENANCE', SEASONAL_: 'MAINTENANCE', INVENTORY_: 'INVENTORY', ROOM_: 'ROOMS', WARRANTY_: 'WARRANTIES', DOCUMENT_: 'DOCUMENTS',
  HOME_EVENT_: 'TIMELINE', HOME_EVENT_RADAR_: 'RADAR', CLAIM_: 'CLAIMS', RECALL_: 'RECALLS', INSPECTION_FINDING: 'INSPECTION_FINDINGS',
  INSPECTION_REPORT: 'INSPECTION_REPORTS', OPERATIONAL_WORK_: 'WORK_ITEMS', HOME_WORK_ITEM_: 'WORK_ITEMS', WORK_REQUEST_: 'WORK_ITEMS',
  HOME_DIGITAL_WILL: 'CONTINUITY_PLAN', PROJECT_TRACKER_: 'PROJECTS', DIY_: 'DIY_PROJECTS', OWNERSHIP_COST: 'OWNERSHIP_COSTS',
  RESERVE_FUND_: 'RESERVE_PLAN', CAPITAL_: 'RESERVE_PLAN', PROPERTY_BRIEF: 'PROPERTY_BRIEFS', REFINANCE_: 'REFINANCE', FINANCING_: 'FINANCING',
  COVERAGE_: 'INSURANCE', PERMIT_: 'PERMITS', HOA_: 'HOA', SAVINGS_: 'SAVINGS', PROPERTY_TAX_: 'PROPERTY_TAX', RENOVATION_: 'RENOVATION',
  NEGOTIATION_: 'NEGOTIATIONS', HOME_BRIEFING_: 'HOME_BRIEFING', SELL_HOLD_RENT_: 'SELL_HOLD_RENT', HOME_UPGRADE_: 'UPGRADES', HOUSEHOLD_: 'HOUSEHOLD',
  PRICE_FINALIZATION: 'PRICE_AGREEMENTS', SERVICE_PRICE_: 'PRICE_CHECKS', QUOTE_: 'QUOTES', GUIDANCE_: 'GUIDED_PLANS', SELLER_PREP_: 'SELLER_PREP',
  MATERIAL_SPEC_: 'MATERIAL_SPECS', HOME_PLANT_: 'PLANT_CARE', PLANT_: 'PLANT_CARE', ROOM_PLANT_: 'PLANT_CARE', HOME_HABIT: 'HOME_HABITS',
  DO_NOTHING_: 'DO_NOTHING', PAST_HAZARD_: 'PAST_HAZARDS', HOME_RECORD_: 'PROPERTY_RECORD', PROPERTY_CONTEXT_: 'PROPERTY_RECORD', BUYER_: 'BUYER_PLAN',
};
const PREFIXES = Object.keys(DESTINATIONS).sort((a, b) => b.length - a.length);

/** The one place to go next. A question that was itself refused is never offered back; what Ask can help with always is a safe answer. */
export function wayForwardKey(operationId: AskOperationId, reasonCode: string | null | undefined, message: string): ReceiptFollowUpKey {
  const prefix = PREFIXES.find((candidate) => operationId.startsWith(candidate));
  const key = prefix ? DESTINATIONS[prefix] : undefined;
  if (!key) return 'CAPABILITIES';
  const target = RECEIPT_FOLLOW_UPS[key];
  const same = (value: string) => value.trim().toLowerCase().replace(/[.?!]+$/, '');
  if (same(target.message) === same(message)) return 'CAPABILITIES';
  // A refused read (this audience, this role) would be refused again; a read that only lost the record it was opened on is worth reopening.
  const refusedRead = getAskOperationDefinition(operationId).family !== 'COMMAND' && !GONE.test(reasonCode ?? '');
  return refusedRead ? 'CAPABILITIES' : key;
}

const hasActions = (node: unknown): boolean => {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasActions);
  return Object.entries(node).some(([key, value]) => ((key === 'actions' || key === 'capabilities') && Array.isArray(value) && value.length > 0)
    || ((key === 'cta' || key === 'linkedAction') && Boolean(value)) || hasActions(value));
};

/** The result with one button on its first message block; unchanged when it finished, asks for something, or already offers a next step. */
export function withWayForward<T extends AskOperationResult>(result: T, operationId: AskOperationId, message: string): T {
  if (!UNFINISHED_STATUSES.has(result.status)) return result;
  const family = getAskOperationDefinition(operationId).family;
  // Emergency and safety answers keep only their own instructions.
  if (family === 'UNSAFE_OR_RESTRICTED' || result.blocks.some((block) => block.type === 'BOUNDARY' && block.severity === 'EMERGENCY')) return result;
  if (result.confirmation || result.captureRequests?.length || result.suggestedNextActions?.length || result.skillHandoff || hasActions(result.blocks)) return result;
  const index = result.blocks.findIndex((block) => block.type === 'SUMMARY' || block.type === 'EMPTY_STATE' || block.type === 'BOUNDARY');
  if (index < 0) return result;
  const action = receiptFollowUpAction(wayForwardKey(operationId, result.reasonCode, message));
  return { ...result, blocks: result.blocks.map((block, position) => (position === index ? { ...block, actions: [action] } : block)) };
}
