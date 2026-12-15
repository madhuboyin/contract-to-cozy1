// FR-GATE (provisional reads): an uncertified deterministic rule may START a harmless read, so the READ's result must earn delivery on its own evidence. This is the grounded relevance check for the data-point read: it compares what the
// answer says it read with what the question asked for, deterministically, from the reviewed catalogue. It replaces the text-similarity relevance guess for these reads and grants NOTHING else: no canonical bypass, no skipped validation.
// An answer is delivered when (1) it states the value of exactly the data point(s) the question names, from a recorded source, or (2) it is an honest limitation that states no value (not recorded, which one, restricted, a simpler
// question needed). Anything else, a value for a different point or a value with no source, is not grounded and is withheld.
import type { AskOperationId, AskOperationResult } from '../askOperationRegistry';
import { matchesOperationAnswerContract } from '../answerContract/operationAnswerContract';
import { ALTERNATE_POINT, isSingleWarrantyFact, resolveDataPoint, resolveDataPointsMulti } from '../dataPoint/dataPointCatalogue';
import { planDataPointQuery } from '../dataPoint/dataPointQueryPlan';
import { parseDeterministicSemanticRequest } from '../semantic/deterministicSemanticParser';
import { parseCrossDomainSemanticRequest } from '../semantic/crossDomain/crossDomainPlanBuilder';
import { SemanticReadReceiptSchema } from '../semantic/semanticExecutionReceipt';
import { APPLIANCE_FILTER_PHRASES } from './applianceFilterPhrases';
import { INVENTORY_ROOM_COUNT_TEMPLATE, roomNamedByCountQuestion } from './inventoryRoomCount';
import { verifyReceiptPopulation, verifySemanticReadReceiptEntailment } from '../semantic/semanticReceiptEntailment';

export interface GroundedReadVerdict { readonly outcome: 'PASS' | 'FAIL'; readonly reasonCodes: readonly string[] }

/** Results of the data-point read that state no value: the honest limitations and the questions it asks back. */
export const DATA_POINT_LIMITATION_REASONS: ReadonlySet<string> = new Set([
  'DATA_POINT_NOT_RECORDED', 'DATA_POINT_ITEM_NOT_FOUND', 'DATA_POINT_NO_INVENTORY', 'DATA_POINT_AMBIGUOUS', 'DATA_POINT_NOT_IDENTIFIED', 'DATA_POINT_RESTRICTED',
  'DATA_POINT_PARAMETERS_UNSUPPORTED', 'DATA_POINT_REQUIRED_SLOT_MISSING', 'DATA_POINT_QUERY_AMBIGUOUS_KIND', 'DATA_POINT_QUERY_MEASURE_REQUIRED', 'DATA_POINT_QUERY_TOO_MANY_FILTERS',
  'DATA_POINT_SEMANTIC_AGREEMENT_REQUIRED', 'ASK_RECOVERY_IN_DOMAIN_NOT_UNDERSTOOD',
  // Browser re-run 2026-12-13 (after deploy): "are my property taxes overdue" was withheld; the tax record holds no paid status, and saying so is the answer.
  'DATA_POINT_TAX_PAYMENT_STATUS_NOT_RECORDED',
]);

/** The data points a question names: the single resolved point, every point of a multi-part question, and the alternate a point may fall back to. */
export function pointsNamedBy(question: string): Set<string> {
  const named = new Set<string>();
  const single = resolveDataPoint(question); if (single) named.add(single.id);
  for (const point of resolveDataPointsMulti(question)) named.add(point.id);
  for (const id of [...named]) { const alternate = ALTERNATE_POINT[id]; if (alternate) named.add(alternate); }
  return named;
}

/**
 * A compound typed answer ("open claims or pending permits") has one receipt per facet, but the result carries only the first as `semanticExecutionReceipt`.
 * It is grounded only when every part of the question was planned and answered: an independently parsed plan has the same facets, in order, each with a
 * complete grammar, each facet's own receipt agrees with its planned facet (id, projection, subject, predicate) and passes the receipt's structural checks,
 * and nothing was left unanswered. A partly answered or overflowing compound answer stays ungrounded: it names its own gap instead.
 */
function groundedMultiFacetVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const notGrounded = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  const execution = (result.parameters as { crossDomainExecution?: { status?: string; overflowFacets?: unknown[]; facetResults?: Array<{ facetId?: string; receipt?: unknown }> } } | undefined)?.crossDomainExecution;
  const facetResults = execution?.facetResults ?? [];
  if (!execution || execution.status !== 'ANSWERED' || (execution.overflowFacets ?? []).length > 0) return notGrounded('COMPOUND_NOT_FULLY_ANSWERED');
  const plan = parseCrossDomainSemanticRequest(question).plan;
  if (plan.outcome !== 'MATCH' || plan.unresolvedSpans.length > 0 || plan.facets.length !== facetResults.length) return notGrounded('SEMANTIC_RECEIPT_PLAN_MISMATCH');
  for (let index = 0; index < plan.facets.length; index += 1) {
    const facet = plan.facets[index];
    const receipt = SemanticReadReceiptSchema.safeParse(facetResults[index].receipt);
    if (!facet.confidenceSignals.grammarComplete) return notGrounded('TYPED_GRAMMAR_DISAGREES');
    if (!receipt.success) return notGrounded('RECEIPT_SCHEMA_INVALID');
    const expectedPredicate = facet.relations[0]?.predicateId;
    const agrees = receipt.data.facetId === facet.id
      && receipt.data.projection === (facet.projection === 'ANALYSIS' ? 'DETAIL' : facet.projection)
      && (!facet.subject || receipt.data.target.entityId === facet.subject.entityId)
      && (expectedPredicate === undefined || receipt.data.predicateIds.includes(expectedPredicate));
    if (!agrees) return notGrounded('SEMANTIC_RECEIPT_PLAN_MISMATCH');
    const populationFailure = verifyReceiptPopulation(receipt.data);
    if (populationFailure) return { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'SEMANTIC_RECEIPT_NOT_ENTAILED', populationFailure] };
  }
  const primary = verifySemanticReadReceiptEntailment(result);
  return primary.outcome === 'PASS'
    ? { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] }
    : { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', ...primary.reasonCodes] };
}

export function groundedReadVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const parameters = (result.parameters ?? {}) as { dataPointRead?: { pointIds?: string[] }; dataPointQuery?: { template?: string }; sources?: unknown[] };
  const pointIds = parameters.dataPointRead?.pointIds ?? [];
  // 1. a value: it must be the value of a point the question names, and it must come from a recorded source
  if (pointIds.length) {
    const named = pointsNamedBy(question);
    // an age question with no install date recorded is answered from the purchase date, said as such by the handler
    if (named.has('item.installedOn') && /\bhow old\b|\bage\b/i.test(question)) named.add('item.purchasedOn');
    const strays = pointIds.filter((id) => !named.has(id));
    if (strays.length) return { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'ANSWERED_A_DIFFERENT_DATA_POINT'] };
    if (!Array.isArray(parameters.sources) || parameters.sources.length === 0) return { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'NO_SOURCE_RECORD'] };
    return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
  }
  // A unified semantic read carries a typed receipt instead of the legacy dataPointQuery.template marker. The receipt is
  // grounding evidence only if an independently built typed-grammar plan for the question agrees with it (facet, projection,
  // relation predicate) and its structural entailment passes. No legacy recognizer participates (FR-ONT-8).
  const receipt = SemanticReadReceiptSchema.safeParse((result.parameters as { semanticExecutionReceipt?: unknown } | undefined)?.semanticExecutionReceipt);
  if (receipt.success && !parameters.dataPointQuery?.template) {
    if (((result.parameters as { crossDomainExecution?: { facetResults?: unknown[] } } | undefined)?.crossDomainExecution?.facetResults?.length ?? 0) > 1) return groundedMultiFacetVerdict(question, result);
    // Either typed-grammar producer may have built the plan the executor ran (the single-facet Phase 1 parser for relation reads,
    // the cross-domain grammar for jobs such as field absence). The receipt is grounded when an independently parsed single-facet
    // plan of either kind agrees with it; both failing is a disagreement.
    const candidates = [parseDeterministicSemanticRequest(question), parseCrossDomainSemanticRequest(question).plan];
    let sawCompleteFacet = false;
    let planMismatch = false;
    for (const plan of candidates) {
      const facet = plan.outcome === 'MATCH' && plan.facets.length === 1 ? plan.facets[0] : null;
      if (!facet || !facet.confidenceSignals.grammarComplete) continue;
      sawCompleteFacet = true;
      const expectedPredicate = facet.relations[0]?.predicateId;
      const agrees = receipt.data.facetId === facet.id
        // The receipt vocabulary has no ANALYSIS; a capability analysis (own-vs-rent, replacement guidance) is recorded as a DETAIL read.
        && receipt.data.projection === (facet.projection === 'ANALYSIS' ? 'DETAIL' : facet.projection)
        // The receipt must be about the same subject entity the question names (a tax-bill receipt never grounds an assessed-value question).
        && (!facet.subject || receipt.data.target.entityId === facet.subject.entityId)
        && (expectedPredicate === undefined || receipt.data.predicateIds.includes(expectedPredicate));
      if (!agrees) { planMismatch = true; continue; }
      const entailment = verifySemanticReadReceiptEntailment(result);
      return entailment.outcome === 'PASS'
        ? { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] }
        : { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', ...entailment.reasonCodes] };
    }
    return { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', sawCompleteFacet && planMismatch ? 'SEMANTIC_RECEIPT_PLAN_MISMATCH' : 'TYPED_GRAMMAR_DISAGREES'] };
  }
  // 2. a computed answer (list, count, total, ranking, absence, change over time): the question must itself plan to the same template
  // The room count is answered by the handler directly, not through the planner: grounded when the question is a room-count question about the same room.
  if (parameters.dataPointQuery?.template === INVENTORY_ROOM_COUNT_TEMPLATE) {
    const asked = roomNamedByCountQuestion(question);
    const answered = (parameters.dataPointQuery as { roomName?: string }).roomName;
    return asked && asked === answered && Array.isArray(parameters.sources) && parameters.sources.length > 0
      ? { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] }
      : { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'QUESTION_DOES_NOT_PLAN_TO_THIS_QUERY'] };
  }
  if (parameters.dataPointQuery?.template) {
    const template = parameters.dataPointQuery.template;
    const plan = planDataPointQuery(question);
    const planned = plan.kind === 'PLAN' && plan.plan.template.id === template;
    return planned ? { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] } : { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'QUESTION_DOES_NOT_PLAN_TO_THIS_QUERY'] };
  }
  // 3. an honest limitation: it states no value, so it can only be a reason, a question back, or a boundary
  if (result.reasonCode && DATA_POINT_LIMITATION_REASONS.has(result.reasonCode)) return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_HONEST_LIMITATION'] };
  return { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'NO_GROUNDING_EVIDENCE'] };
}

// ---- MAINTENANCE_STATUS (slice 2) ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const MAINTENANCE_TOPIC = /\b(?:maintenance|maintain|tasks?|chores?|upkeep|to-?dos?|checklist|inspect(?:ion)?s?|service[sd]?|seasonal|winterize|filters?)\b/i;
// Another operation owns the question when it is about one of these: a misrouted match is withheld instead of answered with a maintenance list.
const OTHER_OWNER = /\b(?:warrant(?:y|ies)|polic(?:y|ies)|insurance|claims?|tax(?:es)?|assess(?:ed|ment)|mortgage|refinanc\w*|closing|buyer|seller|sell(?:ing)?|quotes?|bids?|permits?|inspection report|reserve|appraisal|hoa|recalls?)\b/i;
const ASKS_OVERDUE = /\b(?:overdue|past due|late|behind)\b/i;
const ASKS_DUE_SOON = /\b(?:due soon|coming up|upcoming|next 30 days)\b/i;
const ASKS_COMPLETED = /\b(?:completed|done|finished|did i (?:complete|do|finish)|history)\b/i;

/** The sections the answer really shows, from its own grouped list: the view the handler applied, observed rather than re-derived. */
function appliedSections(result: AskOperationResult): string[] {
  const list = result.blocks.find((block) => (block as { id?: string }).id === 'maintenance-groups') as { sections?: Array<{ id?: string }> } | undefined;
  return (list?.sections ?? []).map((section) => String(section.id ?? ''));
}

/**
 * Grounded delivery check for the maintenance status read: (1) the question is about maintenance and no other operation owns it, (2) the answer is a variant a real-path execution produced (the runtime contract is built from
 * that evidence), and (3) a view the homeowner named (overdue, due soon, completed) is the view that was applied, so a filtered question is never answered with an unfiltered list or the other way round.
 */
export function groundedMaintenanceVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!MAINTENANCE_TOPIC.test(question) && !(ASKS_OVERDUE.test(question) || ASKS_DUE_SOON.test(question))) return fail('QUESTION_NOT_ABOUT_MAINTENANCE');
  if (OTHER_OWNER.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (MAINTENANCE_COMMAND.test(question) && !ASKS_COMPLETED.test(question)) return fail('QUESTION_IS_A_COMMAND');
  if (MAINTENANCE_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (!matchesOperationAnswerContract('MAINTENANCE_STATUS', result)) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const sections = appliedSections(result); const only = (allowed: string[]) => sections.every((id) => allowed.includes(id));
  const overdue = ASKS_OVERDUE.test(question); const soon = ASKS_DUE_SOON.test(question); const completed = ASKS_COMPLETED.test(question);
  if (overdue && !soon && !completed && !only(['overdue', 'open'])) return fail('VIEW_DOES_NOT_MATCH_OVERDUE_QUESTION');
  if (soon && !overdue && !completed && !only(['due', 'due-soon', 'open'])) return fail('VIEW_DOES_NOT_MATCH_DUE_SOON_QUESTION');
  if (completed && !overdue && !soon && !(sections.includes('completed') || only(['open']))) return fail('VIEW_DOES_NOT_MATCH_COMPLETED_QUESTION');
  if (!overdue && !soon && !completed && sections.length === 1 && ['overdue', 'due', 'due-soon', 'completed'].includes(sections[0])) return fail('FILTERED_VIEW_FOR_AN_UNFILTERED_QUESTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}

// A rule that matched a COMMAND ("snooze that task"), a cost or forecast question or a snoozed-items question is not asking for the maintenance list, whatever word it shares with it. These are checked BEFORE the read runs (the
// cascade does not start it) and again at delivery, so a broad rule never turns a different request into a maintenance answer.
const MAINTENANCE_COMMAND = /\b(?:snooze|snoozed|defer|postpone|reschedule|move|push back|mark|complete|finish|add|create|remind|schedule|delete|remove|cancel|resolve|dismiss|reopen|accept)\b/i;
const MAINTENANCE_OTHER_JOB = /\b(?:cost|costs|estimate|estimates|budget|forecast|predict|spend|price|how much|expect)\b/i;
function maintenanceRouteGuard(message: string): boolean {
  if (MAINTENANCE_COMMAND.test(message) && !ASKS_COMPLETED.test(message)) return false;
  return !MAINTENANCE_OTHER_JOB.test(message) && !OTHER_OWNER.test(message);
}

// ---- warranty lookup --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// The warranty list is a record read. It may be delivered when (1) the question is about warranties and is not a command, claim, coverage-gap or cost request (another operation owns those), (2) the answer has the shape the real
// handler produces (a summary block with a known id plus the "recorded information only" boundary), and (3) a status the homeowner named (expiring, expired) is the view that was applied, so a filtered question is never answered
// with the unfiltered list or the other way round. The boundary block keeps the answer from deciding what is covered.
const WARRANTY_TOPIC = /\bwarrant(?:y|ies)\b/i;
const WARRANTY_OTHER_JOB = /\b(?:claims?|(?:file|filing) (?:a|an|my|our)|add|new|create|record a|save|buy|purchase|renew|cancel|extend|extended|register|transfer|correct|fix|change|update|edit|rename|delete|remove|missing|without|uncovered|gaps?|lack(?:s|ing)?|exposure|insurance|policy|premium|repair|replace|worth|should i|remind|notify|alert|warn|monitor|price|cost|quote|compare|coverage (?:analysis|review)|covered|cover|covers)\b/i;
const WARRANTY_SUMMARY_IDS = new Set(['warranty-summary', 'warranty-empty', 'warranty-no-match']);
const WARRANTY_ASKS_EXPIRED = /\b(?:already )?(?:expired|lapsed|ran out|run out)\b/i;
const WARRANTY_ASKS_EXPIRING = /\b(?:expir(?:e|es|ing)|runs? out|running out|ends?|ending)\b/i;
const warrantyBlockId = (block: unknown): string => String((block as { id?: string }).id ?? '');
export function groundedWarrantyVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!WARRANTY_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_WARRANTIES');
  if (WARRANTY_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (isSingleWarrantyFact(question)) return fail('A_SINGLE_WARRANTY_FACT_IS_THE_DATA_POINTS');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map(warrantyBlockId);
  if (!ids.some((id) => WARRANTY_SUMMARY_IDS.has(id))) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  if (!ids.includes('warranty-boundary')) return fail('ANSWER_LACKS_THE_RECORDED_INFORMATION_BOUNDARY');
  const expired = WARRANTY_ASKS_EXPIRED.test(question); const expiring = !expired && WARRANTY_ASKS_EXPIRING.test(question);
  const applied = (result.parameters as { viewState?: { statusFilter?: string } } | undefined)?.viewState?.statusFilter ?? null;
  const noMatch = ids.includes('warranty-no-match') || ids.includes('warranty-empty');
  if (expiring && !noMatch && applied !== 'EXPIRING') return fail('VIEW_DOES_NOT_MATCH_EXPIRING_QUESTION');
  if (expired && !noMatch && applied !== 'EXPIRED') return fail('VIEW_DOES_NOT_MATCH_EXPIRED_QUESTION');
  if (!expired && !expiring && applied && applied !== 'ALL') return fail('FILTERED_VIEW_FOR_AN_UNFILTERED_QUESTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const warrantyRouteGuard = (message: string): boolean => WARRANTY_TOPIC.test(message) && !WARRANTY_OTHER_JOB.test(message) && !isSingleWarrantyFact(message);

// ---- home status board ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// The board is a read of recorded appliances and systems with estimated condition. It is delivered when (1) the question is about the board or the condition of appliances and systems and is not a command (hide, pin, refresh,
// add, fix, replace, cost) or another operation's job, (2) the answer is a variant the real handler produced (runtime contract from real-path evidence), and (3) the hidden-items list is only given to a question that asks about
// hidden items, and the board is never replaced by it.
const BOARD_TOPIC = /\b(?:status board|appliances?|systems?|equipment|home items?)\b/i;
const BOARD_OTHER_JOB = /\b(?:add|create|hide|unhide|show again|pin|unpin|refresh|sync|update|edit|correct|change|delete|remove|fix|repair|replace|replacement|buy|cost|costs|price|quote|budget|warrant(?:y|ies)|insurance|claims?|recall|maintenance|tasks?|remind|schedule|book|hire)\b/i;
const BOARD_ASKS_HIDDEN = /\bhidden\b/i;
export function groundedStatusBoardVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!BOARD_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_THE_STATUS_BOARD');
  if (BOARD_OTHER_JOB.test(question) && !BOARD_ASKS_HIDDEN.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (!matchesOperationAnswerContract('HOME_STATUS_BOARD', result)) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const summary = result.blocks.find((block) => (block as { id?: string }).id === 'status-board-summary') as { title?: string } | undefined;
  if (!summary) return fail('ANSWER_HAS_NO_BOARD_SUMMARY');
  const hiddenOnly = /^(?:\d+ hidden |No items are hidden)/i.test(String(summary.title ?? ''));
  if (hiddenOnly && !BOARD_ASKS_HIDDEN.test(question)) return fail('HIDDEN_LIST_FOR_A_QUESTION_THAT_DID_NOT_ASK_FOR_IT');
  if (!hiddenOnly && BOARD_ASKS_HIDDEN.test(question)) return fail('BOARD_FOR_A_HIDDEN_ITEMS_QUESTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const statusBoardRouteGuard = (message: string): boolean => BOARD_TOPIC.test(message) && !BOARD_OTHER_JOB.test(message);

// ---- home basics guide --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Authored, evergreen guidance that reads no recorded data ("what should I check each month"). It is delivered when (1) the question asks for home safety basics or a monthly routine and is not asking to schedule, remind or
// record anything, and (2) the guide shown is the one the question asked for: the monthly checklist for a monthly question, the safety basics for a safety question, never the other way round.
const BASICS_TOPIC = /\b(?:safety basics|(?:each|every) month|monthly|this month|month['\u2019]s)\b/i;
const BASICS_OTHER_JOB = /\b(?:remind|reminder|schedule|recurring|repeat|automatic|automate|add|create|save|record|log|track|cost|price|quote|hire|book|overdue|due|history|completed|did i)\b/i;
const BASICS_ASKS_SAFETY = /\bsafety\b/i;
export function groundedHomeBasicsVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!BASICS_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_HOME_BASICS');
  if (BASICS_OTHER_JOB.test(question) && !/\b(?:start|begin|do|run)\b/i.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  if (!ids.includes('home-basics-summary') || !ids.includes('home-basics-items') || !ids.includes('home-basics-boundary')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const list = result.blocks.find((block) => (block as { id?: string }).id === 'home-basics-items') as { sections?: Array<{ id?: string }> } | undefined;
  const shown = String(list?.sections?.[0]?.id ?? '');
  const wanted = BASICS_ASKS_SAFETY.test(question) ? 'home-basics-safety_basics' : 'home-basics-monthly_routine';
  if (shown !== wanted) return fail('GUIDE_SHOWN_IS_NOT_THE_ONE_ASKED_FOR');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const homeBasicsRouteGuard = (message: string): boolean => BASICS_TOPIC.test(message) && !(BASICS_OTHER_JOB.test(message) && !/\b(?:start|begin|do|run)\b/i.test(message));

// ---- property summary ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// "Tell me about my home" reads the recorded property facts. It is delivered when (1) the question is about the home, property or home record and is not a change, export, sale, value or cost request, (2) the answer is a variant the
// real-path evidence produced, and (3) the variant is the one asked for: the completeness view only for a completeness question, the record index only for a browse question, the short overview otherwise.
const SUMMARY_TOPIC = /\b(?:home|house|property|home record|living home record|profile)\b/i;
const SUMMARY_OTHER_JOB = /\b(?:add|create|update|edit|change|correct|fix|delete|remove|set|export|download|share|invite|sell|selling|sale|list|worth|value|valuation|appraisal|cost|costs|price|budget|insur\w*|warrant\w*|maintenance|tasks?|inspect\w*|repair|replace|rooms?|inventory|items?)\b/i;
const SUMMARY_ASKS_COMPLETE = /\bcomplete(?:ness)?\b|\bwhat(?:'s| is) missing\b/i;
const SUMMARY_ASKS_BROWSE = /\bbrowse\b|\brecord index\b/i;
/** A plain overview is only given to a question that reads like a request for one; any other question that merely mentions the property (signals, alerts, news) is not this read. */
const SUMMARY_ASKS_OVERVIEW = /\b(?:tell me about|summar\w+|overview|what do you know about|short version|show me (?:my|the|this|our) (?:home|house|property)(?: record)?|(?:home|property|living home) (?:record )?(?:summary|overview|profile))\b/i;
const summaryWantsKnownView = (m: string): boolean => SUMMARY_ASKS_COMPLETE.test(m) || SUMMARY_ASKS_BROWSE.test(m) || SUMMARY_ASKS_OVERVIEW.test(m);
export function groundedPropertySummaryVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!SUMMARY_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_THE_HOME');
  if (SUMMARY_OTHER_JOB.test(question) || !summaryWantsKnownView(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (!matchesOperationAnswerContract('PROPERTY_SUMMARY', result)) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const ids = new Set(result.blocks.map((block) => String((block as { id?: string }).id ?? '')));
  const complete = SUMMARY_ASKS_COMPLETE.test(question); const browse = SUMMARY_ASKS_BROWSE.test(question);
  if (complete && !ids.has('property-completeness')) return fail('VIEW_DOES_NOT_MATCH_COMPLETENESS_QUESTION');
  if (browse && !ids.has('property-record-index')) return fail('VIEW_DOES_NOT_MATCH_BROWSE_QUESTION');
  if (!complete && ids.has('property-completeness')) return fail('COMPLETENESS_VIEW_FOR_A_QUESTION_THAT_DID_NOT_ASK_FOR_IT');
  if (!browse && ids.has('property-record-index')) return fail('RECORD_INDEX_FOR_A_QUESTION_THAT_DID_NOT_ASK_FOR_IT');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const propertySummaryRouteGuard = (message: string): boolean => SUMMARY_TOPIC.test(message) && !SUMMARY_OTHER_JOB.test(message) && summaryWantsKnownView(message);

// ---- incident and claim status ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// A read of the recorded incidents and claims. It is delivered when (1) the question is about claims or incidents and is not a command (file, start, submit, mark, close, approve), a cost/amount question or a coverage
// decision, (2) the answer is a known variant of the handler (summary or empty state, the list or a restriction notice, and the "recorded information only" boundary), and (3) the scope and state the question named are the
// ones shown: a claims question is never answered with incidents (nor the reverse), an "open" question shows no closed records and a "closed" question no open ones. A viewer's restriction notice states no value and passes.
const CLAIM_TOPIC = /\b(?:claims?|incidents?)\b/i;
const CLAIM_OTHER_JOB = /\b(?:file|start|submit|mark|move|close|reopen|approve|deny|add|create|delete|withdraw|cancel|update|edit|change|how much|amount|payout|pay|cost|worth|deductible|covered|cover|covers|coverage|should i|deadline|due|remind|checklist|document|upload|call|email|phone)\b/i;
const CLAIM_ASKS_OPEN = /\b(?:open|active|pending|current|ongoing|in progress)\b/i;
const CLAIM_ASKS_CLOSED = /\b(?:closed|resolved|past|old|previous|historical|history|settled)\b/i;
export function groundedClaimStatusVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!CLAIM_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_CLAIMS_OR_INCIDENTS');
  if (CLAIM_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  if (ids.includes('claim-details-restricted')) return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
  if (!ids.includes('claim-status-boundary')) return fail('ANSWER_LACKS_THE_RECORDED_INFORMATION_BOUNDARY');
  if (!ids.some((id) => id === 'incident-claim-summary' || id === 'incident-claim-empty')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const list = result.blocks.find((block) => (block as { id?: string }).id === 'incident-claim-list') as { sections?: Array<{ id?: string }> } | undefined;
  const sections = (list?.sections ?? []).map((section) => String(section.id ?? ''));
  const claims = /\bclaims?\b/i.test(question); const incidents = /\bincidents?\b/i.test(question);
  if (claims && !incidents && sections.some((id) => id.includes('incidents'))) return fail('INCIDENTS_SHOWN_FOR_A_CLAIMS_QUESTION');
  if (incidents && !claims && sections.some((id) => id.includes('claims'))) return fail('CLAIMS_SHOWN_FOR_AN_INCIDENTS_QUESTION');
  // The state asked for must be present when the other state is: the handler lists open records first and may add closed ones for context, but an answer that shows only the other state does not answer the question.
  const open = CLAIM_ASKS_OPEN.test(question); const closed = CLAIM_ASKS_CLOSED.test(question);
  const openShown = sections.some((id) => id.startsWith('active-') || id.startsWith('open-')); const closedShown = sections.some((id) => id.startsWith('resolved-') || id.startsWith('closed-'));
  if (open && !closed && closedShown && !openShown) return fail('ONLY_CLOSED_RECORDS_SHOWN_FOR_AN_OPEN_QUESTION');
  if (closed && !open && openShown && !closedShown) return fail('ONLY_OPEN_RECORDS_SHOWN_FOR_A_CLOSED_QUESTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const claimStatusRouteGuard = (message: string): boolean => CLAIM_TOPIC.test(message) && !CLAIM_OTHER_JOB.test(message);

// ---- saved results ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// "Show my saved results" lists what the homeowner saved. It is delivered when (1) the question is about saved items, (2) the answer is a known variant (the summary, the list or the restriction notice, and the "saved only
// finds and reopens" boundary), (3) an archived question gets the archived view and any other question the active one, and (4) a find/search question is answered with a search actually applied (never with the whole list
// presented as though it had been searched). A restriction notice states no value and passes.
const SAVED_TOPIC = /\bsaved\b|\bwhere did i save\b/i;
const SAVED_OTHER_JOB = /\b(?:archive|restore|delete|remove|rename|save (?:this|that|it)|add|create|export|share|send|compare)\b/i;
const SAVED_ASKS_ARCHIVED = /\barchived\b/i;
const SAVED_ASKS_FIND = /\b(?:find|search(?: for)?|look(?:ing)? for|locate|where did i save)\b/i;
export function groundedSavedResultsVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!SAVED_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_SAVED_RESULTS');
  if (SAVED_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  if (ids.includes('saved-results-restricted')) return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
  if (!ids.includes('saved-results-summary') || !ids.includes('saved-results-list')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const view = (result.parameters as { viewState?: { statusFilter?: string; roomScopePhrase?: string | null } } | undefined)?.viewState;
  if (!view) return fail('ANSWER_CARRIES_NO_VIEW');
  const archived = String(view.statusFilter ?? '').startsWith('ARCHIVED');
  if (SAVED_ASKS_ARCHIVED.test(question) !== archived) return fail(archived ? 'ARCHIVED_VIEW_FOR_A_QUESTION_THAT_DID_NOT_ASK_FOR_IT' : 'VIEW_DOES_NOT_MATCH_ARCHIVED_QUESTION');
  if (SAVED_ASKS_FIND.test(question) && !view.roomScopePhrase) return fail('SEARCH_WAS_NOT_APPLIED');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const savedResultsRouteGuard = (message: string): boolean => SAVED_TOPIC.test(message) && !SAVED_OTHER_JOB.test(message);

// ---- work overview ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// "What needs me" lists the home's open work by lifecycle view. It is delivered when (1) the question is about work or what needs the homeowner and is not a command (start, continue, cancel, retry, approve), (2) the answer is a
// known variant (summary and list, or the restriction notice, which states no value) and (3) the lifecycle view applied is the one the question named (needs you by default). The view words are the handler's own, in the same
// most-specific-first order; a drift between the two can only withhold an answer, never deliver a wrong one.
const WORK_TOPIC = /\b(?:work|things?|items?|tasks?|projects?)\b.{0,40}\b(?:needs?|waiting|open|active|scheduled|completed|finished|archived)\b|\b(?:needs?|waiting on) me\b|\bsummari[sz]e\b.{0,20}\b(?:work|tasks)\b|\bmy (?:open |active |scheduled |completed )?work\b/i;
const WORK_OTHER_JOB = /\b(?:start|begin|continue|resume|cancel|retry|approve|deny|add|create|delete|remove|schedule|reschedule|book|hire|remind|snooze|mark|assign|cost|price|how much)\b/i;
const WORK_VIEW_WORDS: ReadonlyArray<[string, RegExp]> = [
  ['NEEDS_YOU', /\b(?:needs? (?:me|my|you)|waiting on me|for me to (?:do|decide|answer)|needs? (?:my )?attention|awaiting me)\b/i], ['COMPLETED', /\b(?:completed|finished|done|closed)\b/i], ['ARCHIVED', /\b(?:archived|set aside|lapsed)\b/i],
  ['SCHEDULED', /\b(?:scheduled|upcoming|coming up|ahead)\b/i], ['WAITING', /\b(?:waiting|on hold|blocked|waiting on (?:someone|others?))\b/i], ['ACTIVE', /\b(?:active|under ?way|in progress|in flight|ongoing)\b/i],
];
export function groundedWorkOverviewVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!WORK_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_WORK');
  if (WORK_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  if (ids.includes('work-overview-restricted')) return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
  if (!ids.includes('work-overview-summary') || !ids.includes('work-overview-results')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const applied = (result.parameters as { viewState?: { statusFilter?: string } } | undefined)?.viewState?.statusFilter;
  if (!applied) return fail('ANSWER_CARRIES_NO_VIEW');
  const wanted = WORK_VIEW_WORDS.find(([, pattern]) => pattern.test(question))?.[0] ?? 'NEEDS_YOU';
  if (applied !== wanted) return fail('VIEW_DOES_NOT_MATCH_THE_QUESTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const workOverviewRouteGuard = (message: string): boolean => WORK_TOPIC.test(message) && !WORK_OTHER_JOB.test(message);

// ---- replacement cost of a named item ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// "How much would a new furnace cost?" is a planning figure from the home's capital timeline. It is delivered when (1) the question asks what a new or replacement item costs and is not a funding, saving, financing, repair,
// quote or coverage question, (2) the answer is a figure with the planning-figure boundary, or an honest notice that states no figure (no timeline, item not on it), and (3) a question that names a date gets the figure grown
// to that date. The handler picks the item from the question's own words; this check only refuses a shape or a date it did not honour.
const COST_TOPIC = /\b(?:cost|costs|price|priced|how much)\b/i;
const COST_NEW = /\b(?:new|replacement|replace|replacing|replaced)\b/i;
const COST_OTHER_JOB = /\b(?:save|saving|savings|fund|funding|set aside|afford|finance|financing|loan|repair|repairing|should i|worth|quote|quotes|compare|reserve|per month|monthly|budget|insurance|cover|covered|warranty|paid|pay|spent|spend|did i)\b/i;
const COST_DATED = /\b(?:in \d+ years?|in (?:a|one|two|three|four|five|ten) years?|next year|by (?:20\d\d)|in 20\d\d)\b/i;
export function groundedItemCostVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!COST_TOPIC.test(question) || !COST_NEW.test(question)) return fail('QUESTION_NOT_ABOUT_THE_COST_OF_A_NEW_ITEM');
  if (COST_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  if (ids.includes('item-cost-no-timeline') || ids.includes('item-cost-no-item')) return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
  if (!ids.includes('item-cost-summary') || !ids.includes('item-cost-boundary')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const summary = result.blocks.find((block) => (block as { id?: string }).id === 'item-cost-summary') as { body?: string } | undefined;
  if (COST_DATED.test(question) && !/Grown to/.test(String(summary?.body ?? ''))) return fail('NAMED_DATE_WAS_NOT_APPLIED');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const itemCostRouteGuard = (message: string): boolean => COST_TOPIC.test(message) && COST_NEW.test(message) && !COST_OTHER_JOB.test(message);

// ---- seller-prep checklist --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// The checklist is a read of the sale case's readiness items. It may be delivered when (1) the question is a checklist read: not a decision on an item (waive, pursue, reopen), not another operation's job (value, proceeds, hold or rent,
// a different record), (2) the answer has the shape the real handler produces (its summary and a checklist reason code; the delivery gate itself removes the boundary block, so it is not required here), and (3) a narrowing the homeowner named (appliances, high priority, a cost
// ceiling) is the narrowing the handler applied, so a filtered question is never answered with the whole checklist. A cost ceiling a non-owner cannot have applied (cost detail is owner-only) is therefore withheld, not answered unfiltered.
const SELLER_PREP_COMMAND = /\b(?:waive|waived|pursue|unpursue|reopen|dismiss|add|create|start|begin|mark|confirm|update|change|edit|delete|remove|set|reset|schedule|hire|book|list my home|put (?:my|the) home)\b/i;
const SELLER_PREP_OTHER_JOB = /\b(?:net proceeds|proceeds|commission|capital gains?|sell,? hold|hold or rent|rent(?:ing)? (?:it |my home |the home )?out|market value|home value|worth|list(?:ing)? price|sale price|how much (?:will|can|could) i (?:sell|get)|warrant(?:y|ies)|claims?|permits?|projects?|recalls?|insurance|tax(?:es)?|mortgage|refinanc\w*|quotes?|bids?|inspection report|documents?)\b/i;
const SELLER_PREP_ASKS_COST_CEILING = /\b(?:less than|under|below)\s*\$\s?\d/i;
const SELLER_PREP_ASKS_HIGH_PRIORITY = /\bhigh priority\b/i;
const SELLER_PREP_ASKS_APPLIANCES = /\bappliances?\b/i;
const SELLER_PREP_REASONS = new Set(['SELLER_PREP_ITEMS_OPEN', 'SELLER_PREP_NO_OPEN_ITEMS']);
export function groundedSellerPrepVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (SELLER_PREP_COMMAND.test(question)) return fail('QUESTION_IS_A_COMMAND');
  if (SELLER_PREP_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map(warrantyBlockId);
  if (!ids.includes('seller-prep-summary') || !SELLER_PREP_REASONS.has(result.reasonCode ?? '')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const summary = result.blocks.find((block) => warrantyBlockId(block) === 'seller-prep-summary') as { title?: string; body?: string } | undefined;
  const filtered = summary?.title !== undefined && summary.title !== 'Your seller-prep checklist';
  const askedNarrowing = SELLER_PREP_ASKS_COST_CEILING.test(question) || SELLER_PREP_ASKS_HIGH_PRIORITY.test(question) || SELLER_PREP_ASKS_APPLIANCES.test(question);
  if (askedNarrowing && !filtered) return fail('NARROWING_WAS_NOT_APPLIED');
  if (!askedNarrowing && filtered) return fail('FILTERED_VIEW_FOR_AN_UNFILTERED_QUESTION');
  if (SELLER_PREP_ASKS_APPLIANCES.test(question) && !/appliance/i.test(summary?.body ?? '')) return fail('APPLIANCE_NARROWING_NOT_STATED');
  // A cost ceiling is stated as applied, or as not applied for a non-owner (cost detail is owner-only); an answer that says neither is not delivered.
  if (SELLER_PREP_ASKS_COST_CEILING.test(question) && !/maximum estimate is below|was not applied/i.test(summary?.body ?? '')) return fail('COST_CEILING_NOT_STATED');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const sellerPrepRouteGuard = (message: string): boolean => !SELLER_PREP_COMMAND.test(message) && !SELLER_PREP_OTHER_JOB.test(message);

// ---- appliance failure risk --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// The Appliance Oracle reads each appliance's age against a typical lifespan ("failure risk by age"). It may be delivered when (1) the question is a read of that risk, not a purchase, brand, repair or record request, (2) the answer is the
// handler's own summary with an Oracle reason code, and (3) every narrowing the homeowner named (high or critical risk, a replacement-cost ceiling, missing documents) is stated by the summary as applied, and an unnarrowed question is
// never answered with a "match" list. The summary's words come from support/applianceFilterPhrases, which the handler writes.
const APPLIANCE_RISK_OTHER_INTENT = /\b(?:buy|recommend\w*|brand|model|should|repair|fix|add|record|log)\b/i;
const APPLIANCE_ASKS_RISK = /\b(?:high|critical)\s+(?:failure\s+)?risk\b/i;
const APPLIANCE_ASKS_MISSING_DOCUMENTS = /\b(?:missing|without|no|lacking|lack)\b.{0,25}\b(?:documents?|documentation|paperwork)\b|\b(?:documents?|paperwork)\b.{0,15}\bmissing\b/i;
const APPLIANCE_ASKS_COST_CEILING = /\b(?:over|above|more than|greater than|exceed\w*)\s*\$\s?\d|\$\s?\d[\d,]*\s*(?:or more|\+)/i;
const APPLIANCE_ORACLE_REASONS = new Set(['APPLIANCE_ORACLE_READY', 'APPLIANCE_ORACLE_EMPTY']);
export function groundedApplianceRiskVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (APPLIANCE_RISK_OTHER_INTENT.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const summary = result.blocks.find((block) => warrantyBlockId(block) === 'appliance-oracle-summary') as { title?: string; body?: string } | undefined;
  if (!summary || !APPLIANCE_ORACLE_REASONS.has(result.reasonCode ?? '')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  const said = `${summary.title ?? ''} ${summary.body ?? ''}`;
  const askedRisk = APPLIANCE_ASKS_RISK.test(question);
  const askedDocuments = APPLIANCE_ASKS_MISSING_DOCUMENTS.test(question);
  const askedCost = askedRisk && APPLIANCE_ASKS_COST_CEILING.test(question);
  if (askedRisk && !/\bhigh\b.{0,6}\bcritical\b.{0,12}\brisk/i.test(said)) return fail('RISK_NARROWING_NOT_STATED');
  if (askedDocuments && !new RegExp(APPLIANCE_FILTER_PHRASES.documents, 'i').test(said)) return fail('DOCUMENT_NARROWING_NOT_STATED');
  if (askedCost && !new RegExp(APPLIANCE_FILTER_PHRASES.cost, 'i').test(said)) return fail('COST_NARROWING_NOT_STATED');
  if (!askedRisk && !askedDocuments && /\bmatch\b|\bthose filters\b/i.test(summary.title ?? '')) return fail('FILTERED_VIEW_FOR_AN_UNFILTERED_QUESTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const applianceRiskRouteGuard = (message: string): boolean => !APPLIANCE_RISK_OTHER_INTENT.test(message);

// ---- quote comparison review --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// A read of the latest recorded quote comparison. It is delivered when (1) the question is about contractor quotes and is not a command (create, add, import, select, reject, accept, hire, book, close, negotiate), another
// kind of quote (insurance, mortgage, solar) or a request to choose, (2) the answer is a known variant of the handler (its summary or the empty state), (3) a contractor licence the question asked for is shown by the
// comparison it was asked of, and (4) a scope the question named ("kitchen quotes", "unapproved quotes") appears in what the answer says; the answer says which comparison it shows, so a roofing comparison is never
// delivered for a kitchen question.
const QUOTE_TOPIC = /\b(?:quotes?|bids?|proposals?|estimates?)\b/i;
const QUOTE_OTHER_JOB = /\b(?:create|start|set up|add|import|upload|select|choose|pick|reject|restore|accept|approve|hire|book|schedule|close|delete|remove|record|negotiat\w*|counter|haggle|insurance|mortgage|loan|refinanc\w*|solar|how much|should i|best|cheapest|recommend\w*)\b/i;
const QUOTE_ASKS_LICENSE = /\blicen[cs]es?\b/i;
const QUOTE_QUALIFIER_IGNORED = new Set(['compare', 'comparing', 'review', 'show', 'list', 'see', 'view', 'me', 'can', 'you', 'please', 'do', 'does', 'did', 'i', 'have', 'what', 'are', 'is', 'how', 'which', 'and', 'of', 'for', 'about', 'between', 'on', 'my', 'our', 'the', 'all', 'these', 'those', 'two', 'three', 'four', 'five', 'few', 'several', 'both', 'multiple', 'recent', 'latest', 'current', 'recorded', 'service', 'contractor', 'contractors', 'vendor', 'vendors', 'home', 'written', 'new', 'any', 'open', 'to', 'a', 'an', 'side', 'by', 'with', 'from', 'that', 'in', 'their', 'your', 'license', 'licence', 'numbers', 'number', 'also', 'then', 'plus', 'get', 'give']);
export function quoteQualifierWords(question: string): string[] {
  const match = /((?:\b[a-z][a-z'-]*\s+){1,4})(?:quotes?|bids?|proposals?|estimates?)\b/i.exec(question);
  if (!match) return [];
  return match[1].toLowerCase().split(/\s+/).filter((word) => word && !QUOTE_QUALIFIER_IGNORED.has(word));
}
export function groundedQuoteReviewVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!QUOTE_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_QUOTES');
  if (QUOTE_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  if (!ids.includes('quote-review-summary') && !ids.includes('quote-review-empty')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  if (ids.includes('quote-review-empty')) return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
  const said = JSON.stringify(result.blocks).toLowerCase();
  if (quoteQualifierWords(question).some((word) => !said.includes(word))) return fail('SCOPE_QUALIFIER_NOT_CONFIRMED_BY_THE_ANSWER');
  if (QUOTE_ASKS_LICENSE.test(question)) {
    const table = result.blocks.find((block) => (block as { id?: string }).id === 'quote-review-table') as { type?: string; columns?: Array<{ key?: string }>; options?: Array<{ attributes?: Array<{ label?: string }> }> } | undefined;
    const shows = table && (table.type === 'COMPARISON' ? (table.options ?? []).every((option) => (option.attributes ?? []).some((attribute) => attribute.label === 'Licence')) : (table.columns ?? []).some((column) => column.key === 'license'));
    if (table && !shows) return fail('LICENCE_ASKED_BUT_NOT_SHOWN');
  }
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const quoteReviewRouteGuard = (message: string): boolean => QUOTE_TOPIC.test(message) && !QUOTE_OTHER_JOB.test(message);

// ---- break-even analysis ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// A read of the ownership break-even projection (it persists only an analysis snapshot, declared DERIVED). It is delivered when (1) the question is about break-even or owning against renting and is not a command (save,
// update, change, record, set, add), (2) the answer is the projection or the what-if comparison, and (3) a hypothetical the question stated ("what if", "if maintenance costs increase by 10%") is shown as a changed
// assumption: a standard projection is never delivered for a question that changed an assumption (an out-of-bound or unreadable value would otherwise be dropped without saying so).
const BREAK_EVEN_TOPIC = /\b(?:break[- ]?even|breaks even|broken even)\b|\b(?:owning|ownership|buying)\b.{0,40}\b(?:beats?|overtakes?|outperforms?|pays? off|pays? for itself|(?:becomes?|gets?|is) (?:cheaper|better) than)\b/i;
const BREAK_EVEN_OTHER_JOB = /\b(?:save|update|change|record|set|add|create|start|refinanc\w*|solar|upgrade|renovat\w*|remodel\w*|appliance|replace\w*|quote)\b/i;
const BREAK_EVEN_HYPOTHETICAL = /\b(?:what if|what would happen if|suppose|assum\w+|hypothetically)\b|\bif\b.{0,50}\d\s*(?:%|percent)/i;
export function groundedBreakEvenVerdict(question: string, result: AskOperationResult): GroundedReadVerdict {
  const fail = (code: string): GroundedReadVerdict => ({ outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', code] });
  if (!BREAK_EVEN_TOPIC.test(question)) return fail('QUESTION_NOT_ABOUT_BREAK_EVEN');
  if (BREAK_EVEN_OTHER_JOB.test(question)) return fail('ANOTHER_OPERATION_OWNS_THE_QUESTION');
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') return fail('ANSWER_IS_NOT_A_DELIVERABLE_STATUS');
  const ids = result.blocks.map((block) => String((block as { id?: string }).id ?? ''));
  const whatIf = ids.includes('break-even-what-if-comparison');
  if (!whatIf && !ids.includes('break-even-summary')) return fail('ANSWER_IS_NOT_A_VERIFIED_VARIANT');
  if (BREAK_EVEN_HYPOTHETICAL.test(question) && !whatIf) return fail('HYPOTHETICAL_NOT_SHOWN_AS_A_CHANGED_ASSUMPTION');
  return { outcome: 'PASS', reasonCodes: ['PROVISIONAL_READ_GROUNDED'] };
}
const breakEvenRouteGuard = (message: string): boolean => BREAK_EVEN_TOPIC.test(message) && !BREAK_EVEN_OTHER_JOB.test(message);

// ---- which operations may be tried provisionally --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export type GroundedReadCheck = (question: string, result: AskOperationResult) => GroundedReadVerdict;
/** FR-GATE-8: an operation may be tried provisionally only together with a grounded delivery check. This table IS the allowlist (fastPathCertificates derives PROVISIONAL_READ_OPERATIONS from it). */
export const GROUNDED_READ_CHECKS: Readonly<Partial<Record<AskOperationId, GroundedReadCheck>>> = Object.freeze({ DATA_POINT_READ: groundedReadVerdict, MAINTENANCE_STATUS: groundedMaintenanceVerdict, WARRANTY_LOOKUP: groundedWarrantyVerdict, HOME_STATUS_BOARD: groundedStatusBoardVerdict, HOME_BASICS_GUIDE: groundedHomeBasicsVerdict, PROPERTY_SUMMARY: groundedPropertySummaryVerdict, INCIDENT_CLAIM_STATUS: groundedClaimStatusVerdict, SAVED_RESULTS: groundedSavedResultsVerdict, WORK_OVERVIEW: groundedWorkOverviewVerdict, ITEM_REPLACEMENT_COST: groundedItemCostVerdict, SELLER_PREP_CHECKLIST: groundedSellerPrepVerdict, APPLIANCE_FAILURE_RISK: groundedApplianceRiskVerdict, QUOTE_COMPARISON_REVIEW: groundedQuoteReviewVerdict, BREAK_EVEN_ANALYSIS: groundedBreakEvenVerdict });

/**
 * FR-CAP-3 Phase 1 disposition for every provisional family. FAST_PATH_RULES
 * remains the authoritative rule-level DEMOTED/CERTIFIED state; this manifest
 * makes the family-level evidence combination explicit instead of silently
 * grandfathering entries merely because they have a READ label.
 */
export const PROVISIONAL_READ_FAMILY_DISPOSITIONS: Readonly<Record<string, {
  readonly disposition: 'TYPED_GRAMMAR_AGREEMENT' | 'DEMOTED_GROUNDED_ONLY';
  readonly admissionEvidence: readonly string[];
}>> = Object.freeze({
  DATA_POINT_READ: { disposition: 'TYPED_GRAMMAR_AGREEMENT', admissionEvidence: ['deterministicSemanticParser', 'dataPointReadGrammarAgreement', 'semanticExecutionReceipt'] },
  WARRANTY_LOOKUP: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'warrantyRouteGuard', 'groundedWarrantyVerdict', 'operationAnswerContract'] },
  SAVED_RESULTS: { disposition: 'TYPED_GRAMMAR_AGREEMENT', admissionEvidence: ['deterministicSemanticParser', 'savedResultsGrammarAgreement', 'semanticExecutionReceipt'] },
  MAINTENANCE_STATUS: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'maintenanceRouteGuard', 'groundedMaintenanceVerdict', 'operationAnswerContract'] },
  HOME_STATUS_BOARD: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'statusBoardRouteGuard', 'groundedStatusBoardVerdict', 'operationAnswerContract'] },
  HOME_BASICS_GUIDE: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'homeBasicsRouteGuard', 'groundedHomeBasicsVerdict', 'operationAnswerContract'] },
  PROPERTY_SUMMARY: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'propertySummaryRouteGuard', 'groundedPropertySummaryVerdict', 'operationAnswerContract'] },
  INCIDENT_CLAIM_STATUS: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'claimStatusRouteGuard', 'groundedClaimStatusVerdict', 'operationAnswerContract'] },
  WORK_OVERVIEW: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'workOverviewRouteGuard', 'groundedWorkOverviewVerdict', 'operationAnswerContract'] },
  ITEM_REPLACEMENT_COST: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'itemCostRouteGuard', 'groundedItemCostVerdict', 'operationAnswerContract'] },
  SELLER_PREP_CHECKLIST: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'sellerPrepRouteGuard', 'groundedSellerPrepVerdict', 'sellerPrepHandlerBlockContract'] },
  BREAK_EVEN_ANALYSIS: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'breakEvenRouteGuard', 'groundedBreakEvenVerdict', 'breakEvenHandlerBlockContract'] },
  QUOTE_COMPARISON_REVIEW: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'quoteReviewRouteGuard', 'groundedQuoteReviewVerdict', 'quoteReviewHandlerBlockContract'] },
  APPLIANCE_FAILURE_RISK: { disposition: 'DEMOTED_GROUNDED_ONLY', admissionEvidence: ['FAST_PATH_RULES:DEMOTED', 'applianceRiskRouteGuard', 'groundedApplianceRiskVerdict', 'applianceFilterPhrases'] },
});

export function verifyProvisionalReadFamilyDispositions(): readonly string[] {
  const operations = Object.keys(GROUNDED_READ_CHECKS).sort();
  const declared = Object.keys(PROVISIONAL_READ_FAMILY_DISPOSITIONS).sort();
  const issues: string[] = [];
  if (operations.join('|') !== declared.join('|')) issues.push('Provisional read disposition manifest does not exactly cover GROUNDED_READ_CHECKS.');
  for (const operation of operations) {
    const row = PROVISIONAL_READ_FAMILY_DISPOSITIONS[operation as keyof typeof PROVISIONAL_READ_FAMILY_DISPOSITIONS];
    if (!row || row.admissionEvidence.length < 3) issues.push(`${operation} lacks an explicit Phase 1 evidence lineage.`);
  }
  return issues;
}
export const hasGroundedReadCheck = (operationId: AskOperationId): boolean => operationId in GROUNDED_READ_CHECKS;
/** Checked before a provisional read is started: false means the rule's match is not the request this read answers, so the turn keeps the strict path. */
export const GROUNDED_READ_ROUTE_GUARDS: Readonly<Partial<Record<AskOperationId, (message: string) => boolean>>> = Object.freeze({ BREAK_EVEN_ANALYSIS: breakEvenRouteGuard, QUOTE_COMPARISON_REVIEW: quoteReviewRouteGuard, MAINTENANCE_STATUS: maintenanceRouteGuard, WARRANTY_LOOKUP: warrantyRouteGuard, HOME_STATUS_BOARD: statusBoardRouteGuard, HOME_BASICS_GUIDE: homeBasicsRouteGuard, PROPERTY_SUMMARY: propertySummaryRouteGuard, INCIDENT_CLAIM_STATUS: claimStatusRouteGuard, SAVED_RESULTS: savedResultsRouteGuard, WORK_OVERVIEW: workOverviewRouteGuard, ITEM_REPLACEMENT_COST: itemCostRouteGuard, SELLER_PREP_CHECKLIST: sellerPrepRouteGuard, APPLIANCE_FAILURE_RISK: applianceRiskRouteGuard });
export const provisionalRouteAllowed = (operationId: AskOperationId, message: string): boolean => (GROUNDED_READ_ROUTE_GUARDS[operationId]?.(message) ?? true);
export function groundedVerdictFor(operationId: AskOperationId, question: string, result: AskOperationResult): GroundedReadVerdict {
  const check = GROUNDED_READ_CHECKS[operationId];
  return check ? check(question, result) : { outcome: 'FAIL', reasonCodes: ['PROVISIONAL_READ_NOT_GROUNDED', 'NO_GROUNDED_CHECK_FOR_OPERATION'] };
}
