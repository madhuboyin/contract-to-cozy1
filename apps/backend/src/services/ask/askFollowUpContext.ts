import type { AskExecutionStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import type { AskOperationId } from './askOperationRegistry';
import { evaluateContinuationContext, singularEntityOf, type ContinuationChecks, type ContinuationContext } from './conversationSummary';
import { resolvePropertyAccess } from '../propertyAccess.service';

// A registered operation family that a bare filter/scope refinement ("only
// show the urgent ones") may legitimately continue without the homeowner
// repeating the whole question. Command/write/analysis operations are
// deliberately excluded: continuing a filter refinement into a mutation or
// a scenario-bound analysis would silently change what gets acted on.
const FILTER_CONTINUABLE_OPERATIONS: ReadonlySet<AskOperationId> = new Set([
  'MAINTENANCE_STATUS',
  'COVERAGE_GAPS',
  'INCIDENT_CLAIM_STATUS',
  'INCIDENT_CONTINUATION',
  'HOME_EVENT_RADAR_FEED',
  'SAVINGS_OPPORTUNITIES',
  'OWNERSHIP_COSTS',
  'INVENTORY_LOOKUP',
  'WARRANTY_LOOKUP',
  'DOCUMENT_LOOKUP',
  'PROPERTY_SUMMARY',
  'HOME_ACTIONS',
  'WORK_OVERVIEW',
  'SAVED_RESULTS',
  'NOTIFICATIONS_OVERVIEW',
  // B02 fix (docs/architecture/ASK_COZY_PHASE6_BUYER_ACCEPTANCE_VERIFICATION.md):
  // without this, a declared lane-filter chip's own canned message (which
  // does carry sourceExecutionId) would not be recognized as continuing
  // BUYER_DEADLINES -- it would instead route through ordinary
  // classification, which is not guaranteed to land back on the same
  // operation.
  'BUYER_DEADLINES',
]);

const ENVELOPE_PAGINATION_PATTERN = /^\s*(?:(?:show|load|see|get)\s+(?:me\s+)?(?:the\s+)?(?:next|more|previous)|continue\s+(?:the\s+)?(?:intelligence|results?))\b/i;
const SPECIALIST_CONTINUATION_PATTERN = /\b(?:new|good|fair|poor|unknown|installed|installation|year|cost|estimate|quote|assessment|wrong|incorrect|not right|dispute|resume|continue|hvac|furnace|heater|heat pump|boiler|air conditioner|a\/?c|unit|system|one)\b/i;

// Resolved executions worth treating as follow-up context. Boundary,
// expired, cancelled, and failed executions carry no reusable content.
const REUSABLE_PRIOR_STATUSES: AskExecutionStatus[] = [
  'ANSWERED',
  'COMPLETED',
  'NEEDS_ENTITY',
  'NEEDS_CONTEXT',
  'NEEDS_CONFIRMATION',
  'READY_WITH_LIMITATIONS',
];

// How far back a follow-up may reach. Bounded and durable: this reads prior
// *typed executions* already persisted for this session, never raw model
// chat history, and only within a short recency window so an unrelated
// question from an hour ago can't be silently reattached to a new one.
const FOLLOW_UP_LOOKBACK_MS = 30 * 60 * 1000;

const ENTITY_CONTINUATION_PATTERN = /\b(?:complete|finish|mark|update|reschedule|cancel|archive|reopen)\b.{0,25}\b(it|that one|this one|that task|this task|the other one)\b/i;
// Browser run 2026-12-14 (FU-02): "What about its coverage?" / "Is it covered?" right after an answer about one inventory item.
export const ITEM_COVERAGE_FOLLOW_UP_PATTERN = /^\s*(?:(?:and|so)\s+)?(?:(?:what|how)\s+about\s+|what(?:'s|’s| is)\s+)?(?:its|it’s|it's)\s+(?:coverage|insurance coverage|warranty coverage)\s*[?.!]?\s*$|^\s*(?:and\s+)?is\s+it\s+(?:covered|insured)\s*[?.!]?\s*$/i;
const FILTER_CONTINUATION_PATTERN = /^\s*(?:only|just|now show|now only show|instead show|filter to|show only|and only)\b/i;
// Audit Phase 4: conversational ways of narrowing the list just shown ("What about the overdue ones?", "Which ones are urgent?", "How about in the
// kitchen?", "And the completed ones?"). They are rewritten, for routing and parsing only, into the "Only show ..." wording every list handler already
// understands, so no handler learns a second grammar. The rewrite happens only when the prior result is a list that has this kind of filter AND what follows
// the lead-in is a filter word for that list: "What about my mortgage rate?" or "What about the kitchen faucet?" never qualifies and is routed as a new question.
const CONVERSATIONAL_FILTER_LEAD = /^\s*(?:(?:and\s+)?what about|how about|and|which (?:ones|items|tasks|of them) (?:are|is))\s+(?:just\s+|only\s+)?(?:the\s+|those\s+|any\s+)?([^?.!]{1,40}?)\s*[?.!]*\s*$/i;
// What each list can actually narrow by, written in the words its own handler parses. Words a list has no equivalent for are left out, so
// "What about the completed ones?" after a priority list is a new question and is never silently answered with the unfiltered list.
const STATUS_FILTER_WORDS = /^(overdue|urgent|critical|high[- ]priority|due soon|coming up|upcoming|pending|open|completed|done|cancelled|canceled)(?:\s+(?:ones|items|tasks|things))?$/i;
const STATUS_WORD_FOR_OPERATION: Record<string, Array<[RegExp, string]>> = {
  MAINTENANCE_STATUS: [[/^overdue$/, 'overdue'], [/^(?:urgent|critical|high[- ]priority)$/, 'urgent'], [/^(?:due soon|coming up|upcoming)$/, 'due soon'], [/^(?:pending|open)$/, 'open'], [/^(?:completed|done)$/, 'completed'], [/^cancell?ed$/, 'cancelled']],
  HOME_ACTIONS: [[/^(?:urgent|critical|high[- ]priority|overdue)$/, 'urgent'], [/^(?:due soon|coming up|upcoming)$/, 'due soon']],
  WORK_OVERVIEW: [[/^(?:completed|done)$/, 'completed'], [/^(?:coming up|upcoming)$/, 'scheduled'], [/^open$/, 'active']],
};
const ROOM_FILTER_PHRASE = /^(?:in|for|from)\s+(?:the|my)\s+(kitchen|bathroom|bedroom|master bedroom|garage|basement|attic|living room|dining room|laundry room|office|yard|backyard|hallway|closet|nursery|porch|patio|deck|utility room)$/i;
/** True when a message itself names a room ("... in the kitchen"), so a remembered room scope must not be added beside it. */
export const messageNamesRoom = (message: string): boolean => new RegExp(ROOM_FILTER_PHRASE.source.replace(/^\^/, '\\b').replace(/\$$/, ''), 'i').test(message);
const ROOM_CONVERSATIONAL_OPERATIONS: ReadonlySet<string> = new Set(['MAINTENANCE_STATUS']);

// A filter sentence joined to the prior question used to leave the prior question's own filter words in place, so a new filter of the same kind lost to the
// old one ("right now" over "soon", "needs me" over "completed", "overdue" over "due soon", the first room over the second). The rule now, per list:
//  - WORK_OVERVIEW and HOME_ACTIONS keep their state in the saved view (or have none), so the filter stands alone. HOME_ACTIONS carries over the one scope
//    its message can hold, the all-properties mode.
//  - MAINTENANCE_STATUS keeps joining, because a filter of a different kind should still narrow ("due soon" then "only the urgent ones" is both), but
//    the prior question's words of the SAME kind as the new filter are removed first.
//  - Every other list keeps the older join; its handler reads scope from the joined sentence and nothing here shows otherwise.
const FILTER_STANDS_ALONE_OPERATIONS: ReadonlySet<string> = new Set(['WORK_OVERVIEW', 'HOME_ACTIONS']);
const ALL_PROPERTIES_PHRASE = /\b(?:all (?:my |our )?(?:propert(?:y|ies)|homes)|across (?:all )?(?:my |our )?(?:propert(?:y|ies)|homes)|every propert(?:y|ies))\b/i;
const ROOM_NAMES = 'kitchen|bathroom|bedroom|master bedroom|garage|basement|attic|living room|dining room|laundry room|office|yard|backyard|hallway|closet|nursery|porch|patio|deck|utility room';
const MAINTENANCE_TIMING_WORDS = /\b(?:overdue|past due|due soon|coming up|upcoming|what(?:'s| is) due|due)\b/gi;
const MAINTENANCE_STATE_WORDS = /\b(?:completed|finished|done|cancelled|canceled|archived|dismissed)\b/gi;
const MAINTENANCE_OPEN_WORDS = /\b(?:open|pending|remaining|in progress)\b/gi;
const MAINTENANCE_PRIORITY_WORDS = /\b(?:urgent|high priority|highest priority|priority tasks?)\b/gi;
const MAINTENANCE_ROOM_WORDS = new RegExp(`\\b(?:${ROOM_NAMES})\\b`, 'gi');
const hasWords = (pattern: RegExp, text: string) => new RegExp(pattern.source, 'i').test(text);
function maintenanceBaseWithoutSameKind(priorMessage: string, filter: string): string {
  let base = priorMessage;
  const strip = (...patterns: RegExp[]) => { for (const pattern of patterns) base = base.replace(pattern, ' '); };
  if (hasWords(MAINTENANCE_TIMING_WORDS, filter) || hasWords(MAINTENANCE_OPEN_WORDS, filter)) strip(MAINTENANCE_TIMING_WORDS, MAINTENANCE_STATE_WORDS);
  if (hasWords(MAINTENANCE_STATE_WORDS, filter)) strip(MAINTENANCE_TIMING_WORDS, MAINTENANCE_STATE_WORDS, MAINTENANCE_OPEN_WORDS);
  if (hasWords(MAINTENANCE_PRIORITY_WORDS, filter)) strip(MAINTENANCE_PRIORITY_WORDS);
  if (hasWords(MAINTENANCE_ROOM_WORDS, filter)) strip(MAINTENANCE_ROOM_WORDS);
  return base.replace(/\s{2,}/g, ' ').trim();
}
function filterEffectiveMessage(prior: { operationId: string | null; message: string }, filterMessage: string, declaredSource: boolean): string {
  if (declaredSource) return filterMessage;
  if (prior.operationId === 'MAINTENANCE_STATUS') return `${maintenanceBaseWithoutSameKind(prior.message, filterMessage)}. ${filterMessage}`;
  if (!prior.operationId || !FILTER_STANDS_ALONE_OPERATIONS.has(prior.operationId)) return `${prior.message}. ${filterMessage}`;
  return prior.operationId === 'HOME_ACTIONS' && ALL_PROPERTIES_PHRASE.test(prior.message) && !ALL_PROPERTIES_PHRASE.test(filterMessage)
    ? `${filterMessage} across all my properties`
    : filterMessage;
}

const WHICH_OF_THOSE_PATTERN = /^\s*which of (?:those|these|them)\b\s*(.{3,80}?)\s*[?.!]*\s*$/i;
const ASSUMPTIONS_FOLLOWUP_PATTERN = /^\s*(?:what|which) (?:assumptions|inputs|numbers|figures|rates)(?: did you (?:use|assume)| (?:are|were) (?:used|behind (?:this|that|it)))\s*[?.!]*\s*$/i;
const ASSUMPTIONS_TOPIC: Readonly<Record<string, string>> = { OWNERSHIP_COSTS: 'the ownership costs', BREAK_EVEN_ANALYSIS: 'the break-even analysis', CAPITAL_RESERVE_PLAN: 'the reserve plan' };

// IP-26b (browser run 2026-12-15): "When does it run out?" right after a policy or warranty question. "It" is the policy or warranty that question named.
const IT_DATE_FOLLOWUP_PATTERN = /^\s*(?:and\s+|so\s+)?when\s+(?:does|will|did)\s+(?:it|that(?:\s+one)?|this(?:\s+one)?)\s+(?:run\s+out|expire|end|renew|lapse|start|begin)\s*[?.!]*\s*$/i;

/** The wording the follow-up reader must not skip past before it looks at the previous answer. */
// A bare warranty status ("Expiring soon") is listed too: without it the reader returned before the restatement below ever ran (prod re-run 2026-12-28, WA-08.2).
export const isQuestionAboutPriorAnswer = (message: string): boolean => WHICH_OF_THOSE_PATTERN.test(message) || ASSUMPTIONS_FOLLOWUP_PATTERN.test(message) || IT_DATE_FOLLOWUP_PATTERN.test(message) || WARRANTY_STATUS_REPLY.test(message);

/** "When does it run out?" restated against the policy or warranty the prior question named, or null when the prior question named neither. */
export function restateDateFollowUp(message: string, priorMessage: string | null | undefined): string | null {
  const asked = IT_DATE_FOLLOWUP_PATTERN.exec(message);
  if (!asked || !priorMessage) return null;
  const verb = /^(?:start|begin)$/i.test(asked[0].match(/(start|begin)\s*[?.!]*\s*$/i)?.[1] ?? '') ? 'start' : 'expire';
  if (/\bwarrant(?:y|ies)\b/i.test(priorMessage)) {
    const named = /\b(?:my|the|our)\s+((?:[\w&'.-]+\s+){0,4}?)(?:home\s+)?warranty\b/i.exec(priorMessage)?.[1]?.trim();
    return named ? `When does my ${named} warranty ${verb}?` : null;
  }
  if (/\b(?:insurance|polic(?:y|ies)|homeowners?\s+coverage)\b/i.test(priorMessage)) return `When does my insurance policy ${verb}?`;
  return null;
}

/**
 * A short question about the answer just shown ("Which of those have warranties?", "What assumptions did you use?") restated so the routing rules see what it is about.
 * Only for the operations named here; anything else is left to the other follow-up rules. The question the homeowner sees is unchanged.
 */
export function restateFollowUpAboutPriorAnswer(message: string, priorOperationId: string | null): string | null {
  if (!priorOperationId) return null;
  const which = WHICH_OF_THOSE_PATTERN.exec(message);
  if (which && priorOperationId === 'INVENTORY_LOOKUP') return `Which of my appliances ${which[1].trim()}?`;
  if (ASSUMPTIONS_FOLLOWUP_PATTERN.test(message) && ASSUMPTIONS_TOPIC[priorOperationId]) return `What assumptions did you use for ${ASSUMPTIONS_TOPIC[priorOperationId]}?`;
  // Browser run 2026-12-28 (WA-08): "Expiring soon" typed after a warranty list asked "Which of these did you mean". A bare status word after a warranty
  // list narrows that list.
  const warrantyStatus = priorOperationId === 'WARRANTY_LOOKUP' ? WARRANTY_STATUS_REPLY.exec(message)?.[1]?.toLowerCase() : null;
  if (warrantyStatus) return /^expired/.test(warrantyStatus) ? 'Show my expired warranties' : /^active/.test(warrantyStatus) ? 'Show my active warranties' : 'Show my warranties that are expiring soon';
  return null;
}
const WARRANTY_STATUS_REPLY = /^\s*(?:(?:and|what about|how about|just|only)\s+)?(?:the\s+)?(?:ones?\s+)?(expiring(?:\s+soon)?|expiring\s+(?:this|next)\s+(?:month|year)|expired|active|about to expire)(?:\s+ones?)?\s*[?.!]*\s*$/i;

/** The "Only show ..." form of a conversational narrowing, or null when the message is not one for this prior list. */
export function conversationalFilterAsOnlyShow(message: string, priorOperationId: string): string | null {
  const lead = CONVERSATIONAL_FILTER_LEAD.exec(message);
  if (!lead) return null;
  const rest = lead[1].trim();
  const wordsForList = STATUS_WORD_FOR_OPERATION[priorOperationId];
  if (wordsForList && STATUS_FILTER_WORDS.test(rest)) {
    const spoken = rest.toLowerCase().replace(/\s+(?:ones|items|tasks|things)$/, '');
    const word = wordsForList.find(([pattern]) => pattern.test(spoken))?.[1];
    return word ? `Only show the ${word} ones` : null;
  }
  const room = ROOM_FILTER_PHRASE.exec(rest);
  if (room && ROOM_CONVERSATIONAL_OPERATIONS.has(priorOperationId)) return `Only show tasks in the ${room[1].toLowerCase()}`;
  return null;
}

/** True when a declared filter chip's message will be resolved as a continuation of the prior result (used to keep chip wording honest). */
export const isFilterContinuationMessage = (message: string): boolean => FILTER_CONTINUATION_PATTERN.test(message);
// The deadline list's own chips, search and pages ("Show all deadlines · urgency Overdue") do not open with a filter word. Only Ask writes the " · " marker.
const DEADLINE_VIEW_PATTERN = / · (?:urgency|search) /;
// A page of a buyer list ("Show my remaining purchase tasks · results page 2", buyerPage) repeats the words that were asked, and those can route elsewhere on their own.
const BUYER_RESULTS_PAGE_PATTERN = / · results page \d+$/i;
const BUYER_PAGED_OPERATIONS: ReadonlySet<string> = new Set(['BUYER_PLAN_STATUS', 'BUYER_MOVE_STATUS', 'BUYER_COST_READINESS', 'BUYER_TASK_COMPLETE', 'BUYER_TASK_UPDATE', 'BUYER_FINDING_DISPOSITION']);
const FILTER_CONTINUATION_SENTENCE_PATTERN = new RegExp(`(?:^|[.!?]\\s+)${FILTER_CONTINUATION_PATTERN.source.replace(/^\^\\s\*/, '\\s*')}`, 'i');
/**
 * True when the message is, or (after a typed follow-up was joined to the prior question) ends in, a filter continuation. A handler that
 * continues a prior view checks this so an ordinary question is never mistaken for a refinement just because a source result exists.
 */
export const containsFilterContinuation = (message: string): boolean => FILTER_CONTINUATION_SENTENCE_PATTERN.test(message);

// External review, Phase 5: a proactive continuation card (any producer --
// `createAskNotificationContinuation` stamps this on every one) opens a
// dedicated Ask session built around exactly one triggering signal. Radar's
// own suggested chips ("What should I do about this?", "How urgent is
// this?") are vague-referent follow-ups that don't match ANY of the four
// patterns above -- entity/filter/pagination/specialist -- so they used to
// short-circuit the top-level gate below and never even read the prior
// execution, let alone its structured signal context.
const MONITOR_VAGUE_FOLLOWUP_PATTERN = /^\s*(?:what should i do(?: about (?:this|it))?|how (?:urgent|serious|bad) is (?:this|it)|what does (?:this|it) mean|should i (?:be )?worr(?:y|ied) about (?:this|it))\s*\??\s*$/i;

// Narrower than the general ENTITY_CONTINUATION_PATTERN verb set -- only
// gates the one monitor-continuation branch below (Maintenance's "Now
// complete it"), not the other five verbs, which have no equivalent
// suppliedInput-backed operation to force-route to yet.
const MAINTENANCE_COMPLETE_VERB_PATTERN = /\b(?:complete|finish)\b/i;
const MAINTENANCE_UPDATE_VERB_PATTERN = /\b(?:reschedule|update|cancel|archive|reopen|mark)\b/i;

// FRD ASK_COZY_CROSS_DOMAIN_INTERACTION_ROLLOUT_FRD.md Phase 4 exit
// criterion / G04 (docs/architecture/ASK_COZY_PHASE4_SELL_HOLD_RENT_UX_COMPLETION_VERIFICATION.md):
// sell/hold/rent had no vague-follow-up branch here at all -- a message
// like "what's the status on my plan?" after a SELL_HOLD_RENT_ANALYSIS or
// SELL_HOLD_RENT_GOAL_CAPTURE turn fell through to ordinary top-level
// intent classification with no pinning to the active goal thread, unlike
// HVAC_SPECIALIST_ENGAGE, Maintenance, and Envelope/Radar just below and
// above. Anchored to the whole message (like MONITOR_VAGUE_FOLLOWUP_PATTERN)
// rather than a broad word-boundary scan (like SPECIALIST_CONTINUATION_PATTERN)
// deliberately -- SELL_HOLD_RENT_ANALYSIS is a deterministic snapshot read
// with no message-driven branching of its own (confirmed by its own
// signature, which takes no `message` parameter), not an open-ended agent
// conversation, so a narrow, closed set of genuinely bare continuation
// phrasings is the right shape here, not a permissive keyword scan that
// could hijack an unrelated question.
const SELL_HOLD_RENT_VAGUE_FOLLOWUP_PATTERN = /^\s*(?:what(?:'s| is) (?:the )?(?:status|update|progress)(?: on| for| of)?(?: my| the| this)?(?: plan| decision)?|how(?:'s| is)(?: my| the)? plan (?:going|doing)|what(?:'s| is) next(?: (?:on|for|with)(?: it| that| this| the plan))?|(?:keep going|continue|move forward) with (?:it|that|this|the plan)|any (?:updates?|changes?)(?: on| to| for)?(?: my| the| this)?(?: plan| decision)|should i still (?:sell|hold|rent)|is (?:it|that|this) still (?:accurate|current|the same|up to date)|what about(?: my| the| this)?(?: plan| decision))\s*\??\s*$/i;

export interface AskFollowUpResolution {
  effectiveMessage: string;
  forcedOperationId: AskOperationId | null;
  sourceExecutionId: string | null;
  continuationCursor: string | null;
  // External review, Phase 5: the structured counterpart to
  // `effectiveMessage`'s text-only rewriting -- carries a prior proactive
  // continuation's own resolved ids (a Maintenance task, a Radar match)
  // forward into the next operation's `CapabilityInvocationEnvelope.suppliedInput`
  // (a field the contract already declared but nothing ever populated or
  // read, confirmed by grep before wiring this). `null` when no structured
  // context applies -- the overwhelming majority of turns.
  suppliedInput: Record<string, unknown> | null;
  // ASK_COZY_INTERACTION_MODEL_UI_FRD RES-003/MAINT-003: true only for the
  // isFilterContinuation branch below -- a bare filter refinement of the
  // active read result. Distinct from sourceExecutionId (set for every
  // continuation kind, including entity/pagination/specialist/monitor
  // turns, which are legitimately separate answers and must not collapse
  // into the prior card).
  isFilterRefinement: boolean;
  /** BICC-CTX-003: set when the conversation's latest result belongs to another home, so a follow-up did not continue; the person is told. */
  contextReset?: { disclosure: string; reasons: string[] } | null;
  /** BICC-CTX-002: the canonical entity a follow-up targets, carried as launch context so the operation resolves it by id, never by a title. */
  launchEntity?: { entityType: string; entityId: string } | null;
  /** A read about the one item the prior answer named ("What about its coverage?"): its operation was chosen by the conversation, so routing's clarification never overrides it. */
  continuesPriorEntity?: boolean;
}

interface PriorExecutionRow {
  id: string;
  operationId: string | null;
  message: string;
  resultJson: unknown;
  parametersJson: unknown;
  launchContextJson: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A proactive continuation card is marked the same way for every producer
// (`createAskNotificationContinuation`'s own `launchContextJson.surface`),
// regardless of which monitor created it -- Radar, Maintenance, Refinance.
function isMonitorNotificationCard(row: PriorExecutionRow): boolean {
  return isRecord(row.launchContextJson) && row.launchContextJson.surface === 'MONITOR_NOTIFICATION';
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  return typeof record[key] === 'string' && record[key] ? (record[key] as string) : null;
}

// A prior answer is reusable as an entity referent only when it named
// exactly one thing — resolving "it" against a list is exactly the
// ambiguity Ask must fail closed on, not guess through.
function extractSingularEntityTitle(resultJson: unknown): string | null {
  if (!isRecord(resultJson) || !Array.isArray(resultJson.blocks)) return null;
  const blocks = resultJson.blocks as Array<Record<string, unknown>>;

  for (const block of blocks) {
    if (block.type !== 'WORKFLOW_PROGRESS' || !Array.isArray(block.details)) continue;
    const taskDetail = (block.details as Array<Record<string, unknown>>).find(
      (detail) => typeof detail.label === 'string' && detail.label.toLowerCase() === 'task',
    );
    if (typeof taskDetail?.value === 'string' && taskDetail.value.trim()) return taskDetail.value.trim();
  }

  const groupedListTitles: string[] = [];
  for (const block of blocks) {
    if (block.type !== 'GROUPED_LIST' || !Array.isArray(block.sections)) continue;
    for (const section of block.sections as Array<Record<string, unknown>>) {
      if (!Array.isArray(section.items)) continue;
      for (const item of section.items as Array<Record<string, unknown>>) {
        if (typeof item.title === 'string' && item.title.trim()) groupedListTitles.push(item.title.trim());
      }
    }
  }
  if (groupedListTitles.length === 1) return groupedListTitles[0];
  if (groupedListTitles.length > 1) return null;

  for (const block of blocks) {
    if (block.type !== 'TABLE' || !Array.isArray(block.rows) || !Array.isArray(block.columns)) continue;
    const rows = block.rows as Array<Record<string, unknown>>;
    const columns = block.columns as Array<Record<string, unknown>>;
    if (rows.length !== 1 || !columns.length) continue;
    const firstKey = columns[0]?.key;
    const values = rows[0]?.values;
    if (typeof firstKey === 'string' && isRecord(values) && typeof values[firstKey] === 'string') {
      return (values[firstKey] as string).trim() || null;
    }
  }
  return null;
}

// External review finding (RES-003/ACT-001): a declared control (a filter
// chip, an item action) renders on one specific execution's card, but this
// previously always resolved against "the most recent execution in the
// session" regardless. After any later, unrelated turn, that heuristic
// would silently target the wrong prior result -- filtering a maintenance
// list the homeowner scrolled back to, after asking an intervening
// question about something else, could resolve against that intervening
// turn instead. `pinnedExecutionId`, when provided, resolves against that
// exact row (still scoped to this session/property and to reusable
// statuses) instead of the recency heuristic; a pin that doesn't resolve
// returns null rather than falling back to "most recent," so a stale or
// cross-session id fails closed instead of silently matching the wrong turn.
// A reply, not a new request: a few words with no question mark that do not open with a question or command word.
const CLARIFICATION_REPLY_MAX_WORDS = 5;
const NEW_REQUEST_LEAD = /^(?:show|what|what's|which|how|when|where|who|why|is|are|was|were|do|does|did|can|could|would|will|should|add|create|delete|remove|change|update|edit|set|list|find|compare|rename|move|mark|tell|help|give|open|start|cancel|never ?mind|thanks|thank|hi|hello|hey|i|i'm|my|please)\b/i;
export function isBareClarificationReply(message: string): boolean {
  const text = message.trim();
  if (!text || text.includes('?') || text.includes('\n')) return false;
  if (text.split(/\s+/).length > CLARIFICATION_REPLY_MAX_WORDS) return false;
  return !NEW_REQUEST_LEAD.test(text);
}

const IN_FLIGHT_STATUSES: AskExecutionStatus[] = ['RECEIVED', 'ROUTING', 'RUNNING'];

/** The latest turn of this session and home, when it is a still-open free-text question (no buttons) for exactly one operation; otherwise null. */
async function findOpenFreeTextClarification(sessionId: string, propertyId: string | null | undefined): Promise<{ id: string; message: string; operationId: AskOperationId } | null> {
  const latest = await prisma.askExecution.findFirst({
    // The current turn's own row already exists (createAskExecution creates it before this runs) and is still in flight; it is never "the latest turn"
    // (prod re-run 2026-12-28 after 1.626: without this the reply always found itself and RI-36.2 still failed).
    where: { sessionId, propertyId: propertyId ?? null, status: { notIn: IN_FLIGHT_STATUSES } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, message: true, operationId: true, parametersJson: true, resultJson: true },
  });
  if (!latest || latest.status !== 'NEEDS_CLARIFICATION' || !latest.operationId) return null;
  const stored = (latest.parametersJson as { clarification?: { expiresAt?: unknown; candidateOperationIds?: unknown } } | null)?.clarification;
  const card = (latest.resultJson as { clarification?: { allowFreeText?: unknown; options?: unknown } } | null)?.clarification;
  const candidates = Array.isArray(stored?.candidateOperationIds) ? stored.candidateOperationIds : [];
  const expiresAt = typeof stored?.expiresAt === 'string' ? new Date(stored.expiresAt) : null;
  if (!card || card.allowFreeText !== true || (Array.isArray(card.options) && card.options.length > 0)) return null;
  if (candidates.length !== 1 || candidates[0] !== latest.operationId || !expiresAt || !(expiresAt > new Date())) return null;
  return { id: latest.id, message: latest.message, operationId: latest.operationId as AskOperationId };
}

async function findRecentPriorExecution(sessionId: string, propertyId: string | null | undefined, pinnedExecutionId?: string | null): Promise<PriorExecutionRow | null> {
  const row = await prisma.askExecution.findFirst({
    where: {
      sessionId,
      // `undefined` makes Prisma omit this filter entirely rather than
      // matching NULL, so before the current turn's property is resolved
      // (first message of a session, a NEEDS_PROPERTY turn, a no-property
      // launch) this must not silently widen to "any property in this
      // session" -- a session can legitimately carry executions for more
      // than one property over its lifetime (NEEDS_PROPERTY resumption
      // mutates session.propertyId in place). Explicit null scopes a
      // property-less turn to only reuse other property-less prior turns.
      propertyId: propertyId ?? null,
      operationId: { not: null },
      status: { in: REUSABLE_PRIOR_STATUSES },
      ...(pinnedExecutionId ? { id: pinnedExecutionId } : { createdAt: { gte: new Date(Date.now() - FOLLOW_UP_LOOKBACK_MS) } }),
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, operationId: true, message: true, resultJson: true, parametersJson: true, launchContextJson: true },
  });
  return row;
}

/**
 * Whether a follow-up's (or declared action's) operation replaces what routing chose. A filter refinement ("Only show claims") always stays on the list it
 * refines, even when the prior question prepended to it routes locally elsewhere or to a clarification; every other source keeps the earlier rule
 * (never over a clarification, and for follow-ups only when routing found nothing).
 */
export function shouldForceAskOperation(input: {
  forcedOperationId: string | null;
  routingStage: string;
  routingRequiresClarification: boolean;
  routedOperationId: string;
  isFilterRefinement: boolean;
  declaredItemAction: boolean;
  contextual: boolean;
  /** Browser re-run 2026-12-15 (FU-02): the rewritten "Review the coverage for this inventory item." routes to a clarification, which used to drop the item. */
  continuesPriorEntity?: boolean;
}): boolean {
  if (!input.forcedOperationId || input.routingStage === 'SAFETY' || input.routedOperationId === input.forcedOperationId) return false;
  if (input.isFilterRefinement || input.continuesPriorEntity) return true;
  return !input.routingRequiresClarification && (input.declaredItemAction || input.contextual || input.routingStage === 'REMOTE_FALLBACK');
}

// Rewrites a bare follow-up ("Now complete it.", "Only show the urgent
// ones.") into an effective message that carries enough of the prior turn's
// typed context for the existing deterministic routing/parsing regexes to
// resolve correctly — without ever touching the raw text shown to the
// homeowner or sent to a model. Returns the original message unchanged when
// no durable prior execution or recognizable continuation pattern applies.
/** The live checks behind the conversation summary's reconciliation (BICC-CTX-003): access, existence and expiry, each scoped to the user and the home. */
export function buildContinuationChecks(userId: string): ContinuationChecks {
  return {
    propertyAccessible: async (propertyId) => Boolean(await resolvePropertyAccess(userId, propertyId)),
    existingEntityIds: async (entityType, ids, propertyId) => {
      const idList = [...ids];
      if (entityType === 'MAINTENANCE_TASK') return new Set((await prisma.propertyMaintenanceTask.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'INVENTORY_ITEM') return new Set((await prisma.inventoryItem.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'WARRANTY') return new Set((await prisma.warranty.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'INVENTORY_ROOM' || entityType === 'ROOM') return new Set((await prisma.inventoryRoom.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'HOME_EVENT') return new Set((await prisma.homeEvent.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'CLAIM') return new Set((await prisma.claim.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'DOCUMENT') return new Set((await prisma.document.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      if (entityType === 'INSURANCE_POLICY') return new Set((await prisma.insurancePolicy.findMany({ where: { id: { in: idList }, propertyId }, select: { id: true } })).map((row) => row.id));
      return new Set<string>(); // BICC-CTX-003: fail closed when an entity type has no live existence check
    },
    expiredExecutionIds: async (ids) => new Set((await prisma.askExecution.findMany({ where: { id: { in: [...ids] }, userId, status: 'EXPIRED' }, select: { id: true } })).map((row) => row.id)),
  };
}

/**
 * BICC-CTX-002: a follow-up that targets one canonical entity carries it as launch context so the operation resolves it by id. A client-declared entity always
 * wins (a declared control is authoritative), and a missing launch context stays missing (a safety turn has none).
 */
export function withFollowUpEntity<T extends { entityId?: string | null | undefined }>(
  launchContext: T | undefined, launchEntity: { entityType: string; entityId: string } | null | undefined,
): T | undefined {
  if (!launchContext || !launchEntity || launchContext.entityId) return launchContext;
  return { ...launchContext, entityType: launchEntity.entityType, entityId: launchEntity.entityId };
}

export async function resolveAskFollowUpMessage(input: {
  sessionId: string;
  /** The caller's user, so the conversation summary read is scoped to their own turns. Omitted: the summary gate is skipped. */
  userId?: string | null;
  /** Test seam: the live access, existence and expiry checks. Defaults to the real ones for the user. */
  continuationChecks?: ContinuationChecks;
  propertyId: string | null | undefined;
  message: string;
  // ASK_COZY_INTERACTION_MODEL_UI_FRD RES-003/ACT-001: set only when the
  // client dispatched this message from a declared control rendered on a
  // specific prior execution (a filter chip, an item action) -- see
  // findRecentPriorExecution's pinnedExecutionId. Also used below to skip
  // concatenating with the prior turn's raw text: a declared filter chip's
  // message is a complete, self-sufficient specification of the desired
  // filter state, not an additive natural-language fragment.
  declaredSourceExecutionId?: string | null;
}): Promise<AskFollowUpResolution> {
  const fallback: AskFollowUpResolution = { effectiveMessage: input.message, forcedOperationId: null, sourceExecutionId: null, continuationCursor: null, suppliedInput: null, isFilterRefinement: false };
  const entityMatch = ENTITY_CONTINUATION_PATTERN.exec(input.message);
  const isBuyerPage = Boolean(input.declaredSourceExecutionId) && BUYER_RESULTS_PAGE_PATTERN.test(input.message);
  const isFilterContinuation = FILTER_CONTINUATION_PATTERN.test(input.message)
    || Boolean(input.declaredSourceExecutionId && (DEADLINE_VIEW_PATTERN.test(input.message) || isBuyerPage));
  const isEnvelopePagination = ENVELOPE_PAGINATION_PATTERN.test(input.message);
  const isSpecialistContinuation = SPECIALIST_CONTINUATION_PATTERN.test(input.message);
  const isMonitorVagueFollowup = MONITOR_VAGUE_FOLLOWUP_PATTERN.test(input.message);
  const isSellHoldRentVagueFollowup = SELL_HOLD_RENT_VAGUE_FOLLOWUP_PATTERN.test(input.message);
  const isAboutPriorAnswer = isQuestionAboutPriorAnswer(input.message);
  const isConversationalFilterLead = CONVERSATIONAL_FILTER_LEAD.test(input.message);
  const isItemCoverageFollowUp = ITEM_COVERAGE_FOLLOW_UP_PATTERN.test(input.message);
  if (!entityMatch && !isItemCoverageFollowUp && !isFilterContinuation && !isConversationalFilterLead && !isEnvelopePagination && !isSpecialistContinuation && !isMonitorVagueFollowup && !isSellHoldRentVagueFollowup && !isAboutPriorAnswer) {
    // A short reply typed in the message box while Ask's own free-text question is still open answers that question, exactly as the card's field does
    // (askClarification.ts joins it as "<original>\nClarification: <reply>"). Prod re-run 2026-12-28 (RI-36.2): "Kitchen" typed after "What different name would you
    // like for Nursery?" was routed on its own and got "I'm not sure that answers your question".
    if (!input.declaredSourceExecutionId && isBareClarificationReply(input.message)) {
      const open = await findOpenFreeTextClarification(input.sessionId, input.propertyId);
      if (open) return { ...fallback, effectiveMessage: `${open.message}\nClarification: ${input.message.trim()}`, forcedOperationId: open.operationId, sourceExecutionId: open.id };
    }
    return fallback;
  }

  // BICC-CTX-001/003: the structured conversation summary gates continuation. A declared control is pinned to one specific execution and bypasses it; an
  // ordinary follow-up does not continue from a result that belongs to a home the person has since left.
  let continuation: ContinuationContext | null = null;
  if (input.userId && !input.declaredSourceExecutionId) {
    const context = continuation = await evaluateContinuationContext({ userId: input.userId, sessionId: input.sessionId, propertyId: input.propertyId ?? null }, prisma as never, input.continuationChecks ?? buildContinuationChecks(input.userId));
    if (context.blocked) return { ...fallback, contextReset: { disclosure: context.disclosure ?? '', reasons: context.reasons } };
  }
  const prior = await findRecentPriorExecution(input.sessionId, input.propertyId, input.declaredSourceExecutionId);
  if (!prior || !prior.operationId) return fallback;
  const restated = restateFollowUpAboutPriorAnswer(input.message, prior.operationId) ?? restateDateFollowUp(input.message, prior.message);
  if (restated) return { effectiveMessage: restated, forcedOperationId: null, sourceExecutionId: prior.id, continuationCursor: null, suppliedInput: null, isFilterRefinement: false };

  if (isItemCoverageFollowUp) {
    // The prior answer named exactly one inventory item and the conversation summary agrees: the coverage review for that exact item, by id.
    // Anything else (a list, a disagreeing summary) falls back to the normal route, which asks which item is meant.
    // A read, so the conversation summary need only still hold that item: an item answer that also asked for optional details (NEEDS_CONTEXT) is
    // not a "settled" turn and so never the summary's referenced result (browser re-run 2026-12-15: "what do you know about my basement furnace").
    const canonical = singularEntityOf(prior.resultJson);
    const agreed = canonical !== null && canonical.entityType === 'INVENTORY_ITEM' && continuation !== null
      && continuation.summary.activeEntities.some((entity) => entity.entityType === canonical.entityType && entity.entityId === canonical.entityId);
    if (agreed && canonical) return { effectiveMessage: 'Review the coverage for this inventory item.', forcedOperationId: 'COVERAGE_GAPS', sourceExecutionId: prior.id, continuationCursor: null, suppliedInput: null, isFilterRefinement: false, continuesPriorEntity: true, launchEntity: { entityType: canonical.entityType, entityId: canonical.entityId } };
    return fallback;
  }

  if (entityMatch) {
    // BICC-CTX-002: "complete it" resolves by the entity's CANONICAL id when the prior answer named exactly one maintenance task and the conversation summary
    // agrees (same result, same id). The id goes to the same id-lookup a proactive card uses, so no title is matched and nothing can retarget by wording.
    const canonical = singularEntityOf(prior.resultJson);
    // The prior answer named one entity and the conversation summary agrees (same result, same id, still existing): its canonical id is usable.
    const agreed = canonical !== null && continuation?.summary.referencedResult?.executionId === prior.id
      && continuation.summary.activeEntities.some((entity) => entity.entityType === canonical.entityType && entity.entityId === canonical.entityId);
    // The single entity that answer named was deleted: never act on a title that now matches nothing, or something else.
    if (canonical && continuation && !agreed && continuation.resets.some((reset) => reset.reason === 'ENTITY_DELETED')
      && !continuation.summary.activeEntities.some((entity) => entity.entityId === canonical.entityId)) {
      return { ...fallback, contextReset: { disclosure: 'The item we were looking at is no longer on this home, so I did not change anything. Tell me which one you mean.', reasons: ['ENTITY_DELETED'] } };
    }
    const canonicalTask = agreed && canonical?.entityType === 'MAINTENANCE_TASK' && prior.operationId === 'MAINTENANCE_STATUS' ? canonical : null;
    if (canonicalTask && MAINTENANCE_COMPLETE_VERB_PATTERN.test(input.message)) {
      return { effectiveMessage: input.message, forcedOperationId: 'MAINTENANCE_TASK_COMPLETE', sourceExecutionId: prior.id, continuationCursor: null, suppliedInput: { taskId: canonicalTask.entityId }, isFilterRefinement: false };
    }
    // Reschedule, update, cancel, archive, reopen or mark: the same canonical id goes in as the launch entity, which the update operation resolves directly
    // (it is the path a row button already uses). The message stays the person's own words, so a date or priority in it ("to Friday", "urgent") is still read.
    if (canonicalTask && MAINTENANCE_UPDATE_VERB_PATTERN.test(input.message)) {
      return { effectiveMessage: input.message, forcedOperationId: 'MAINTENANCE_TASK_UPDATE', sourceExecutionId: prior.id, continuationCursor: null, suppliedInput: null, isFilterRefinement: false, launchEntity: { entityType: canonicalTask.entityType, entityId: canonicalTask.entityId } };
    }
    // An inventory item listed alone: "update it" opens the correction review for that exact item (a preview; the write still needs confirmation).
    if (agreed && canonical?.entityType === 'INVENTORY_ITEM' && prior.operationId === 'INVENTORY_LOOKUP' && /\bupdate\b/i.test(input.message)) {
      return { effectiveMessage: input.message, forcedOperationId: 'INVENTORY_ITEM_CORRECT', sourceExecutionId: prior.id, continuationCursor: null, suppliedInput: null, isFilterRefinement: false, launchEntity: { entityType: canonical.entityType, entityId: canonical.entityId } };
    }
    const entityTitle = extractSingularEntityTitle(prior.resultJson);
    if (entityTitle) {
      const pronounSpan = entityMatch[1];
      // String.replace(pronounSpan, ...) would rewrite the *first* occurrence
      // of that substring anywhere in the message, not necessarily the one
      // the regex matched -- e.g. "I know it's overdue, mark it complete"
      // would garble the "it" inside "it's" instead. The capture group is
      // always the tail of the whole match (the pattern's trailing \b is
      // zero-width, nothing follows the group), so its exact position can be
      // computed from the match length instead of searched for.
      const groupStart = entityMatch.index + entityMatch[0].length - pronounSpan.length;
      const groupEnd = groupStart + pronounSpan.length;
      const rewritten = `${input.message.slice(0, groupStart)}${entityTitle}${input.message.slice(groupEnd)}`;
      return { effectiveMessage: rewritten, forcedOperationId: null, sourceExecutionId: prior.id, continuationCursor: null, suppliedInput: null, isFilterRefinement: false };
    }

    // External review [P1]: a proactive Maintenance continuation card
    // (MAINTENANCE_STATUS operationId, MONITOR_NOTIFICATION launchContext)
    // has no extractable task TITLE in its resultJson -- its WORKFLOW_PROGRESS
    // `details` use generic labels ("What changed", "Why it matters"), never
    // `label: 'Task'` -- so `extractSingularEntityTitle` above always returns
    // null for it and "Now complete it" fell through to the fallback,
    // unresolved, for every maintenance-deadline notification. The exact
    // task id was sitting in the card's own `parametersJson.taskId` the
    // whole time (`maintenanceReminder.service.ts`'s own `parameters:
    // { taskId: task.id, ... }`). Resolved via `suppliedInput.taskId`
    // instead of title-rewriting -- the same deterministic id-lookup
    // `maintenanceTaskCompleteResult` already uses for submitAskCapture's
    // own capture-edit path (askOrchestrator.service.ts:1078-1079), and
    // genuinely more precise than a title match would be.
    if (MAINTENANCE_COMPLETE_VERB_PATTERN.test(input.message) && prior.operationId === 'MAINTENANCE_STATUS' && isMonitorNotificationCard(prior)) {
      const parameters = isRecord(prior.parametersJson) ? prior.parametersJson : {};
      const taskId = stringField(parameters, 'taskId');
      if (taskId) {
        return {
          effectiveMessage: input.message,
          forcedOperationId: 'MAINTENANCE_TASK_COMPLETE',
          sourceExecutionId: prior.id,
          continuationCursor: null,
          suppliedInput: { taskId },
          isFilterRefinement: false,
        };
      }
    }
    return fallback;
  }

  if (isEnvelopePagination && prior.operationId === 'INTELLIGENCE_ENVELOPE_QUERY') {
    const parameters = isRecord(prior.parametersJson) ? prior.parametersJson : {};
    const cursor = typeof parameters.nextCursor === 'string' ? parameters.nextCursor : null;
    if (cursor) {
      return {
        effectiveMessage: `${prior.message}. ${input.message}`,
        forcedOperationId: 'INTELLIGENCE_ENVELOPE_QUERY',
        sourceExecutionId: prior.id,
        continuationCursor: cursor,
        suppliedInput: null,
        isFilterRefinement: false,
      };
    }
  }

  // Capability-card audit (FRD Appendix D), second reference journey. Same
  // cursor-forwarding shape as INTELLIGENCE_ENVELOPE_QUERY's own pagination
  // branch above -- homeEventRadarFeedResult's suggestion ("Show more
  // monitored events") matches ENVELOPE_PAGINATION_PATTERN's generic
  // show/more phrasing.
  if (isEnvelopePagination && prior.operationId === 'HOME_EVENT_RADAR_FEED') {
    const parameters = isRecord(prior.parametersJson) ? prior.parametersJson : {};
    const cursor = typeof parameters.nextCursor === 'string' ? parameters.nextCursor : null;
    if (cursor) {
      return {
        effectiveMessage: `${prior.message}. ${input.message}`,
        forcedOperationId: 'HOME_EVENT_RADAR_FEED',
        sourceExecutionId: prior.id,
        continuationCursor: cursor,
        suppliedInput: null,
        isFilterRefinement: false,
      };
    }
  }

  // Maintenance collection paging updates the same stable result rather
  // than adding a second live list. The exact section and direction remain
  // structured launch context owned by the declared UI control; this
  // resolver only pins the read operation and source execution.
  if (isEnvelopePagination && prior.operationId === 'MAINTENANCE_STATUS') {
    return {
      effectiveMessage: input.message,
      forcedOperationId: 'MAINTENANCE_STATUS',
      sourceExecutionId: prior.id,
      continuationCursor: null,
      suppliedInput: null,
      isFilterRefinement: true,
    };
  }

  if (isSpecialistContinuation && prior.operationId === 'HVAC_SPECIALIST_ENGAGE') {
    return {
      effectiveMessage: `${prior.message}. Homeowner follow-up: ${input.message}`,
      forcedOperationId: 'HVAC_SPECIALIST_ENGAGE',
      sourceExecutionId: prior.id,
      continuationCursor: null,
      suppliedInput: null,
      isFilterRefinement: false,
    };
  }

  // G04 fix (see SELL_HOLD_RENT_VAGUE_FOLLOWUP_PATTERN above): always routes
  // to SELL_HOLD_RENT_ANALYSIS, never SELL_HOLD_RENT_GOAL_CAPTURE, even when
  // the prior turn was the goal-capture attachment -- GOAL_CAPTURE is not
  // directly message-routable at all (goalCaptureNotDirectlyRoutableResult
  // in askOrchestrator.service.ts), while ANALYSIS already reads and
  // surfaces the same active thread's current progress (FRD §22 Option B),
  // giving the homeowner the exact thread's current, bounded, structured
  // state rather than re-deriving anything from the raw follow-up text.
  if (isSellHoldRentVagueFollowup
    && (prior.operationId === 'SELL_HOLD_RENT_ANALYSIS' || prior.operationId === 'SELL_HOLD_RENT_GOAL_CAPTURE')) {
    return {
      effectiveMessage: input.message,
      forcedOperationId: 'SELL_HOLD_RENT_ANALYSIS',
      sourceExecutionId: prior.id,
      continuationCursor: null,
      suppliedInput: null,
      isFilterRefinement: false,
    };
  }

  const conversationalFilter = isConversationalFilterLead ? conversationalFilterAsOnlyShow(input.message, prior.operationId) : null;
  if (conversationalFilter && FILTER_CONTINUABLE_OPERATIONS.has(prior.operationId as AskOperationId)) {
    return {
      // See filterEffectiveMessage: these lists take the filter on its own, like a declared chip.
      effectiveMessage: filterEffectiveMessage(prior, conversationalFilter, Boolean(input.declaredSourceExecutionId)),
      forcedOperationId: prior.operationId as AskOperationId,
      sourceExecutionId: prior.id,
      continuationCursor: null,
      suppliedInput: null,
      isFilterRefinement: true,
    };
  }

  if (isFilterContinuation && (FILTER_CONTINUABLE_OPERATIONS.has(prior.operationId as AskOperationId) || (isBuyerPage && BUYER_PAGED_OPERATIONS.has(prior.operationId ?? '')))) {
    return {
      // External review finding: concatenating with the prior turn's raw
      // text meant a status/priority filter could never actually be
      // CLEARED or SWITCHED by a declared chip -- "Show overdue
      // maintenance" + "Now show all open maintenance tasks" still
      // contains "overdue", so the parser kept applying it even though the
      // homeowner picked "All open" specifically to clear it. A declared
      // chip's message is a complete specification on its own; only an
      // organic typed follow-up ("only show urgent," with no declared
      // source) still needs concatenation, since free text like that
      // relies on the prior turn for context the new message doesn't
      // repeat (e.g. an earlier scope/room word).
      effectiveMessage: filterEffectiveMessage(prior, input.message, Boolean(input.declaredSourceExecutionId)),
      forcedOperationId: prior.operationId as AskOperationId,
      sourceExecutionId: prior.id,
      continuationCursor: null,
      suppliedInput: null,
      isFilterRefinement: true,
    };
  }

  // External review [P1]: Radar's own suggested follow-ups ("What should I
  // do about this?", "How urgent is this?") carry no entity/filter/
  // pagination/specialist pattern at all -- they used to never even reach
  // this function's DB read (the top-level gate above returned fallback
  // immediately). Once the prior execution is confirmed to be a Radar
  // proactive continuation card, its own `radarMatchId`/`radarEventId`
  // (`radarNotificationDelivery.service.ts`'s own `parameters:
  // { radarEventId, radarMatchId, ... }`) are threaded forward as
  // `suppliedInput` so the next INTELLIGENCE_ENVELOPE_QUERY turn can scope
  // its answer to the exact match that triggered this session, not a
  // property-wide dump with zero memory of what "this" refers to.
  if (isMonitorVagueFollowup && prior.operationId === 'INTELLIGENCE_ENVELOPE_QUERY' && isMonitorNotificationCard(prior)) {
    const parameters = isRecord(prior.parametersJson) ? prior.parametersJson : {};
    const radarMatchId = stringField(parameters, 'radarMatchId');
    const radarEventId = stringField(parameters, 'radarEventId');
    return {
      effectiveMessage: `${prior.message}. ${input.message}`,
      forcedOperationId: 'INTELLIGENCE_ENVELOPE_QUERY',
      sourceExecutionId: prior.id,
      continuationCursor: null,
      suppliedInput: (radarMatchId || radarEventId) ? { radarMatchId, radarEventId } : null,
      isFilterRefinement: false,
    };
  }

  return fallback;
}
