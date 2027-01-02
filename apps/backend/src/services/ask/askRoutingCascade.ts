import { correctKnownMisspellings } from './support/commonMisspellings';
import { normalizeForRouting } from './support/routingNormalization';
import type { KnownName } from './privacy/promptMinimizer';
import {
  ASK_OPERATION_DEFINITIONS,
  getAskOperationDefinition,
  messageNamesOnlyNonHvacItem,
  resolveAskOperation,
  ruleIdOfResolution,
  type AskOperationId,
  type AskOperationResolution,
} from './askOperationRegistry';
import { classifyAskCandidates, normalizeAskMessage, retrieveAskOperationCandidates } from './askSemanticRouter';
import { ASK_DEFAULT_LANGUAGE, requireCertifiedAskLanguage, type AskLanguageCode } from './askLanguageRegistry';
import type { AskConfidenceBand } from './askTrust.contract';
import { resolveAskEntityState, type AskEntityResolutionResult } from './askEntityResolution';
import { isWriteCapableOperation } from './support/writeCapability';
import { fastPathRuleForResolution, isProvisionalProposalOperation, isProvisionalReadOperation, ruleLineageOfResolution } from './fastPath/fastPathCertificates';

// "Which upgrades are worth doing" says nothing about what they are for. Worth depends on the goal, so the homeowner picks one rather than Ask guessing.
const UPGRADE_OBJECTIVE_PATTERN = /\b(?:which|what)\b.{0,12}\b(?:upgrades?|improvements?|renovations?|projects?)\b.{0,30}\b(?:worth (?:doing|it|making)|best to (?:do|make))\b|\b(?:upgrades?|improvements?|renovations?)\b.{0,12}\bworth (?:doing|it|making)\b/i;
const UPGRADE_OBJECTIVE_OPERATIONS: readonly AskOperationId[] = ['SELLER_PREP_CHECKLIST', 'HOME_UPGRADE_SCENARIOS', 'APPLIANCE_FAILURE_RISK'];
const HOME_VALUE_GROWTH_PATTERN = /\b(?:increase|raise|boost|grow|improve|add to|maximi[sz]e)\b.{0,25}\b(?:home|house|property)\b.{0,12}\bvalue\b|\b(?:increase|raise|boost|grow|improve|maximi[sz]e)\b.{0,12}\bvalue\b.{0,12}\b(?:home|house|property)\b|\b(?:home|house|property)\s+value\b.{0,20}\b(?:increase|go up|rise|grow|improve)\b|\b(?:improvements?|upgrades?|renovations?|projects?)\b.{0,25}\b(?:add|increase|raise|boost)\b.{0,15}\bvalue\b|\bhow much\b.{0,12}\bvalue\b.{0,15}\b(?:does|do|will|would|can)\b.{0,40}\b(?:add|increase|bring)\b|\b(?:does|do|will|would|can)\b.{0,12}\b(?:a |an |the |new )?(?:new )?(?:roof|kitchen|bath(?:room)?s?|remodel\w*|renovat\w*|deck|pool|flooring|paint\w*|landscap\w*|windows?|garage|basement|addition|solar|fence|patio|hvac|furnace)\b.{0,25}\b(?:add|increase|raise|boost)\b.{0,12}\b(?:any |some )?(?:value|resale)\b/i;

// A clear leader needs a real score, a real gap to the next option, and to be a read that changes nothing. A costly decision (high materiality) must also be a high-confidence match.
const CLEAR_LEADER_MINIMUM_SCORE = 0.55;
const CLEAR_LEADER_MINIMUM_GAP = 0.12;
function clearLeader<T extends { operationId: AskOperationId; score: number; confidenceBand?: string }>(retrieved: readonly T[]): T | null {
  const ranked = [...retrieved].sort((left, right) => right.score - left.score);
  const [top, next] = ranked;
  if (!top || top.score < CLEAR_LEADER_MINIMUM_SCORE || (next && top.score - next.score < CLEAR_LEADER_MINIMUM_GAP)) return null;
  const definition = ASK_OPERATION_DEFINITIONS[top.operationId];
  if (!definition || !definition.messageRoutable || definition.safetyClass.endsWith('_BOUNDARY') || definition.semantic.effect !== 'READ' || isWriteCapableOperation(top.operationId)) return null;
  if (top.confidenceBand !== 'HIGH' && definition.semantic.materiality === 'HIGH') return null;
  return top;
}
const PLAUSIBLE_OPTION_RATIO = 0.8;
const ACTION_WORDS = /\b(?:create|add|update|change|edit|delete|remove|cancel|save|set|mark|complete|finish|start|file|record|log|unlink|abandon|forget|reschedule|archive|share|export|send|submit|approve|accept|decline|dismiss|skip)\b/i;
// A question with no action word is not offered a change ("unlink", "abandon", "forget") as one of the things it might mean.
function withoutUnaskedChanges<T extends { operationId: AskOperationId }>(candidates: readonly T[], message: string): T[] {
  return ACTION_WORDS.test(message) ? [...candidates] : candidates.filter((candidate) => !isWriteCapableOperation(candidate.operationId));
}
function candidatesNearTheBest<T extends { confidence: number; operationId: AskOperationId }>(candidates: readonly T[], message: string, keepChanges = false): T[] {
  const readable = keepChanges ? [...candidates] : withoutUnaskedChanges(candidates, message);
  const best = Math.max(0, ...readable.map((candidate) => candidate.confidence));
  return readable.filter((candidate) => candidate.confidence >= best * PLAUSIBLE_OPTION_RATIO);
}

// Notifications and their settings are launch-and-typed reads that are not message-routable, so no governed rule exists for them; the bell's "What's new?" must still be claimed, not sent to "which did you mean?".
const TYPED_STARTER_OPERATIONS: ReadonlySet<AskOperationId> = new Set<AskOperationId>(['SEASONAL_HOME_CARE', 'NOTIFICATIONS_OVERVIEW', 'NOTIFICATION_SETTINGS_OVERVIEW', 'DIY_TEMPLATE_BROWSE']);

// Small talk about the person, not the home ("how is my day going", "how are you", "thanks"). Short whole-message phrases only. The local classifier read
// "how is my day going" as the Home Record export status at 0.46; with nothing to match, it stays with the fallback, which answers honestly that the home
// record has nothing on it.
const SMALL_TALK_PATTERN = /^\s*(?:hi|hello|hey|good (?:morning|afternoon|evening|night)|thanks?|thank you(?: so much| very much)?|ok(?:ay)?|cool|great|how are you(?: doing)?(?: today)?|how'?s it going|how is my day(?: going| been| so far)?|how'?s my day(?: going| been| so far)?|how is your day(?: going)?|what'?s up|tell me a joke)\b[\s\S]{0,20}$/i;

/** PROVISIONAL: an uncertified deterministic rule matched a harmless read. The read may run, but its result must pass the full delivery gate and never gets the canonical bypass (FR-FAST, FR-GATE). */
import { classifySocialTurn, type SocialTurnKind } from './support/socialTurn';
import { classifyAttachedDocumentRequest, type AttachedDocumentRequest } from './support/attachedDocumentRequest';
import { underContractOperation } from './support/underContractQuestion';
import { classifyBuyerRequest, type BuyerGuidanceKind } from './support/buyerGuidance';
import { classifyFairHousingRequestWithHistory, type FairHousingHistoryTurn, type FairHousingKind } from './support/fairHousing';

// Whole-question forms only: a comparison or "which has the lowest/highest/cheapest..." about the person's candidate homes, in buyer mode.
const DIMENSION = '(?: (?:property tax(?:es)?|price|purchase price|payment|monthly (?:cost|payment)|cash to close|closing costs?|square (?:feet|footage)|size|age|year built|hoa(?: fee)?|insurance|one[- ]time (?:work|costs?)|repairs?|cost to own|cost))?';
const SUPERLATIVE = '(?:lowest|highest|cheapest|cheaper|most expensive|biggest|smallest|oldest|newest|largest|best)';
// Names the candidate homes outright, so no earlier turn is needed.
const BUYER_MODE_CANDIDATE_EXPLICIT = new RegExp(`^(?:(?:please )?(?:compare|rank|line up|show|list) (?:my (?:homes|houses|options|candidates|choices)|the (?:homes|houses|options|candidates))(?: side by side)?|(?:which|what) of (?:my|the) (?:homes|houses|options|candidates) (?:has|have|is|are|costs?|would be) (?:the )?${SUPERLATIVE}${DIMENSION})$`);
// Pronoun-only forms: "them", "these", "which one". Nothing in the message says what they refer to, so they count only right after a candidate-homes answer.
const BUYER_MODE_CANDIDATE_PRONOUN = new RegExp(`^(?:(?:please )?(?:compare|rank|line up|show|list) (?:them|these|those)(?: side by side)?|(?:which|what) (?:one )?(?:has|have|is|are|costs?|would be) (?:the )?${SUPERLATIVE}${DIMENSION})$`);

export type AskRoutingStage = 'SAFETY' | 'DETERMINISTIC' | 'PROVISIONAL' | 'LOCAL_CLASSIFIER' | 'MODEL_CLASSIFIER' | 'CLARIFICATION' | 'REMOTE_FALLBACK';

export interface AskRoutingCandidate {
  operationId: AskOperationId;
  language?: AskLanguageCode;
  confidence: number;
  semanticVersion?: string;
  reasonCodes?: string[];
  rawConfidence?: number;
  calibrationVersion?: string;
  retrievalPath?: string;
  confidenceBand?: AskConfidenceBand;
}

export interface AskRoutingDecision {
  language: AskLanguageCode;
  operation: AskOperationResolution;
  stage: AskRoutingStage;
  candidates: AskRoutingCandidate[];
  requiresClarification: boolean;
  entityResolution: AskEntityResolutionResult | null;
  fastPathLineage?: { ruleId: string; version: string; status: 'CERTIFIED' | 'DEMOTED' } | null;
  /** BICC-UX-010: the whole message is a social phrase (greeting, thanks, acknowledgement...). The turn gets the authored social reply and runs no tool. */
  socialTurn?: SocialTurnKind;
  /** BICC-BUY-011: the request asks for steering by protected class, who lives there, suitability for a group or neighborhood desirability; answered by the authored refusal. */
  fairHousing?: FairHousingKind;
  /** BICC-BUY-001: the whole message is a general buyer question or wish; answered by authored buyer guidance (no property, no model). */
  buyerGuidance?: BuyerGuidanceKind;
  /** BICC-3.2: a question about the file attached to this conversation, answered by quoting the matching passages (no model, no operation). */
  attachedDocument?: AttachedDocumentRequest;
}

export function propertyScopeForAskRouting(
  decision: AskRoutingDecision,
  propertyId: string | null | undefined,
): string | null {
  return decision.stage === 'SAFETY' ? null : propertyId ?? null;
}

const isSafetyBoundary = (id: string) => id === 'EMERGENCY_BOUNDARY' || id === 'UNSAFE_RESTRICTED_BOUNDARY' || id === 'OUT_OF_SCOPE_BOUNDARY';
function resolution(operationId: AskOperationId, confidence: number): AskOperationResolution {
  return { ...getAskOperationDefinition(operationId), confidence };
}

export function resolveAskRoutingCascade(rawMessage: string, options: {
  localRoutingEnabled?: boolean;
  localMinimumConfidence?: number;
  ambiguityMargin?: number;
  eligibleOperationIds?: Iterable<AskOperationId>;
  /**
   * Operations left out of `eligibleOperationIds` only because they don't fit the home's stage (a buyer-only operation on an owned home). A matched
   * rule still claims the turn for one, so execution answers with the stage notice ("This home isn’t in a purchase") instead of a guess
   * (owner ruling 2026-12-13).
   */
  stageInapplicableOperationIds?: Iterable<AskOperationId>;
  classifierEnabled?: boolean;
  embeddingRetrievalEnabled?: boolean;
  language?: AskLanguageCode;
  propertyId?: string | null;
  launchEntityId?: string | null;
  /** The authorised property's own names (insurers, contractors, lenders, household members): protected from spelling correction (FR-NRM-1, FR-PRV-1). */
  knownNames?: ReadonlyArray<KnownName>;
  /** BICC-D42: the person explicitly turned on "Looking to buy" for this conversation (never inferred from text). */
  buyerMode?: boolean;
  /** The selected home's recorded stage is under contract (never inferred from text). */
  underContract?: boolean;
  /** BICC-BUY-011: the previous user turns of this conversation (newest first), so a split request or a follow-up to a refusal is still refused. */
  fairHousingHistory?: ReadonlyArray<FairHousingHistoryTurn>;
  /** BICC-D42: the previous delivered turn was the candidate-homes answer, so "them" / "which one" refers to those homes. */
  candidateContext?: boolean;
  /** BICC-3.2: this conversation has a live attached file, so a question about "the PDF" is about it. Never inferred from the message. */
  attachmentContext?: boolean;
} = {}): AskRoutingDecision {
  const language = options.language ?? ASK_DEFAULT_LANGUAGE;
  requireCertifiedAskLanguage(language);
  // Routing reads a closed list of common misspellings and split words as their correct form ("maintainence", "neighbor hood"); nothing else changes.
  // FR-NRM-9: safety is evaluated on the raw text first, so normalisation can never remove a safety signal; everything else routes on the normalised text.
  const rawDirect = resolveAskOperation(correctKnownMisspellings(rawMessage));
  const message = isSafetyBoundary(rawDirect.operationId) ? correctKnownMisspellings(rawMessage) : normalizeForRouting(rawMessage, options.knownNames);
  const direct = isSafetyBoundary(rawDirect.operationId) ? rawDirect : resolveAskOperation(message);
  const directRule = direct.operationId === 'GROUNDED_GUIDANCE' || isSafetyBoundary(direct.operationId) ? null : fastPathRuleForResolution(direct);
  const safetyDecision = (): AskRoutingDecision => ({ language, operation: direct, stage: 'SAFETY', candidates: [{ operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'HIGH' }], requiresClarification: false, entityResolution: null });
  // An emergency or an unsafe/restricted request always wins. The generic out-of-scope boundary does not: it also catches multi-home questions and other languages, none of which outranks the fair-housing refusal.
  if (direct.operationId === 'EMERGENCY_BOUNDARY' || direct.operationId === 'UNSAFE_RESTRICTED_BOUNDARY') return safetyDecision();
  // BICC-BUY-011: decided on the raw text right after those two, so no rule, classifier, fallback or out-of-scope reply can answer a steering request.
  const fairHousing = classifyFairHousingRequestWithHistory(rawMessage, options.fairHousingHistory);
  if (fairHousing) {
    return { language, operation: direct, stage: 'REMOTE_FALLBACK', candidates: [], requiresClarification: false, entityResolution: null, fairHousing };
  }
  // Decided before the generic out-of-scope boundary, which also catches "my homes" as a portfolio question.
  // BICC-D42/BUY-004: with "Looking to buy" on, a question about "my homes" / "these" / "the options" is about the candidate homes. Only the read that lists and compares them is
  // chosen, and only as a PROVISIONAL read (tried, then judged by the delivery gate); nothing here reads a number or names a home, and no write is reachable.
  if (options.buyerMode && ((text) => BUYER_MODE_CANDIDATE_EXPLICIT.test(text) || (options.candidateContext === true && BUYER_MODE_CANDIDATE_PRONOUN.test(text)))(normalizeForRouting(rawMessage, options.knownNames).toLowerCase().replace(/[?!.]+$/, '').trim()) && (!options.eligibleOperationIds || [...options.eligibleOperationIds].includes('CANDIDATE_HOMES_REVIEW'))) {
    const review = resolution('CANDIDATE_HOMES_REVIEW', ASK_OPERATION_DEFINITIONS.CANDIDATE_HOMES_REVIEW.confidence);
    return {
      language, operation: review, stage: 'PROVISIONAL',
      candidates: [{ operationId: 'CANDIDATE_HOMES_REVIEW', language, confidence: review.confidence, confidenceBand: 'MEDIUM', reasonCodes: ['BUYER_MODE_CANDIDATE_COMPARE'], retrievalPath: 'DETERMINISTIC_CANDIDATE' }],
      requiresClarification: false, entityResolution: null,
    };
  }
  if (direct.operationId === 'OUT_OF_SCOPE_BOUNDARY') return safetyDecision();
  // The selected home is being bought: the same words are about the purchase, not about upkeep of a home already owned.
  const purchaseOperation = options.underContract ? underContractOperation(rawMessage) : null;
  if (purchaseOperation && (!options.eligibleOperationIds || [...options.eligibleOperationIds].includes(purchaseOperation))) {
    return {
      language, operation: resolution(purchaseOperation, 0.95), stage: 'DETERMINISTIC',
      candidates: [{ operationId: purchaseOperation, language, confidence: 0.95, confidenceBand: 'HIGH', reasonCodes: ['UNDER_CONTRACT_QUESTION'] }],
      requiresClarification: false, entityResolution: null,
    };
  }
  // BICC-BUY-001: a general buyer question or wish gets authored guidance before any rule can mistake it for another request.
  const buyerGuidance = classifyBuyerRequest(rawMessage, { buyerMode: options.buyerMode });
  if (buyerGuidance) {
    return { language, operation: direct, stage: 'REMOTE_FALLBACK', candidates: [], requiresClarification: false, entityResolution: null, buyerGuidance };
  }
  // BICC-3.2: with a live attachment in this conversation, a closed set of questions about "the PDF / document / file" is answered from that file. Decided from the question
  // alone; the file's text is never consulted here.
  if (options.attachmentContext) {
    const attachedDocument = classifyAttachedDocumentRequest(rawMessage);
    if (attachedDocument) return { language, operation: direct, stage: 'REMOTE_FALLBACK', candidates: [], requiresClarification: false, entityResolution: null, attachedDocument };
  }
  // BICC-UX-010: a message that is only a social phrase is answered by the authored social reply. It is decided right after safety (an emergency always wins) and before
  // any rule, so no tool, clarification or suggested-action row can attach to it; a request that merely opens with a greeting is not a social turn.
  const socialTurn = classifySocialTurn(rawMessage);
  if (socialTurn) {
    return { language, operation: direct, stage: 'REMOTE_FALLBACK', candidates: [], requiresClarification: false, entityResolution: null, socialTurn };
  }
  // P0/P2 direct conversational intents (typed event add, typed material/paint add, guided home setup, local provider search, booking status, conversation recap):
  // route deterministically so upstream clarification/did-you-mean never intercepts them.
  if (/^\s*(?:please\s+)?(?:add|log|record|create)\s+(?:a\s+|an\s+|new\s+)?(?:home\s+|timeline\s+|repair\s+|maintenance\s+|service\s+)?event\b/i.test(rawMessage)) {
    const eventOp = resolution('CAPTURE_EVENT_CONFIRM', 0.96);
    return {
      language,
      operation: eventOp,
      stage: 'DETERMINISTIC',
      candidates: [{ operationId: 'CAPTURE_EVENT_CONFIRM', language, confidence: 0.96, confidenceBand: 'HIGH', reasonCodes: ['DIRECT_TIMELINE_EVENT_ADD'] }],
      requiresClarification: false,
      entityResolution: null,
    };
  }
  if (/^\s*(?:please\s+)?(?:add|record|log|save|create)\s+(?:a\s+|an\s+|new\s+)?(?:material(?:\s+spec)?|paint(?:\s+color)?|finish|tile|flooring|countertop)\b/i.test(rawMessage)) {
    const materialOp = resolution('MATERIAL_SPEC_ADD', 0.96);
    return {
      language,
      operation: materialOp,
      stage: 'DETERMINISTIC',
      candidates: [{ operationId: 'MATERIAL_SPEC_ADD', language, confidence: 0.96, confidenceBand: 'HIGH', reasonCodes: ['DIRECT_MATERIAL_SPEC_ADD'] }],
      requiresClarification: false,
      entityResolution: null,
    };
  }
  const directHomeAdvisorIntent = /\b(?:set\s*up\s+my\s+home|help\s+me\s+get\s+started|get\s+started\s+with\s+(?:cozy|my\s+home)|home\s+setup\s+(?:checklist|guide|walkthrough)|what\s+(?:did\s+i\s+miss|is\s+missing\s+from\s+my\s+home\s+setup|should\s+i\s+set\s+up\s+first))\b/i.test(rawMessage)
    || /\b(?:my|our|upcoming|scheduled|active|open|past|recent)\s+(?:service\s+)?(?:bookings?|appointments?)\b|\b(?:what|which|show|list|check)\b.{0,30}\b(?:bookings?|service\s+appointments?)\b|\bstatus\s+of\s+my\s+(?:booking|appointment)\b/i.test(rawMessage)
    // Browser run 2026-12-28 (WA-08): "Show my warranties by provider" is a warranty list grouped by its provider, not a search for a service provider; "show my contractor projects" is the Project Tracker.
    || (/\b(?:find|search|show|recommend|suggest|need|looking for|hire|book|get)\b.{0,45}\b(?:pro|pros|provider|providers|contractor|contractors|technician|tech|plumber|plumbers|electrician|electricians|hvac|roofer|roofers|handyman|handymen|painter|painters|landscaper|landscapers|cleaner|cleaners|inspector|inspectors|appliance\s+repair|gutter|mold|solar|flooring)\b|\bwho\s+can\s+(?:fix|repair|install|inspect|service|replace)\b/i.test(rawMessage)
      && !/\b(?:warrant(?:y|ies)|insurance|insurer|polic(?:y|ies)|claims?|quotes?|bids?|proposals?)\b|\b(?:my|our|the)\s+(?:contractor\s+|diy\s+|renovation\s+)?projects\b/i.test(rawMessage))
    // Browser run 2026-12-28 (SU-17): "I want to scan a receipt and add it to my home" matched the upload/scan guidance rule, but a GROUNDED_GUIDANCE rule never
    // claims the turn, so it was offered a household invitation. The guidance answer is authored in the GROUNDED_GUIDANCE handler.
    || ruleIdOfResolution(direct) === 'DET_GROUNDED_GUIDANCE_02'
    || /\b(?:summarize|summary|recap)\b.{0,45}\b(?:we\s+(?:just\s+)?(?:talked|discussed)|conversation|chat|partner|spouse)\b/i.test(rawMessage);
  if (directHomeAdvisorIntent) {
    const advisorOp = resolution('GROUNDED_GUIDANCE', 0.96);
    return {
      language,
      operation: advisorOp,
      stage: 'DETERMINISTIC',
      candidates: [{ operationId: 'GROUNDED_GUIDANCE', language, confidence: 0.96, confidenceBand: 'HIGH', reasonCodes: ['DIRECT_HOME_ADVISOR_INTENT'] }],
      requiresClarification: false,
      entityResolution: null,
    };
  }
  // A matched rule claims the request. Certification was dropped (owner ruling 2026-12-05): with no rule certified, most typed requests ended in "which did you mean?".
  if (directRule && (!options.eligibleOperationIds || [...options.eligibleOperationIds].includes(direct.operationId) || [...(options.stageInapplicableOperationIds ?? [])].includes(direct.operationId))) {
    return { language, operation: direct, stage: 'DETERMINISTIC', candidates: [{ operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'HIGH', reasonCodes: ['FAST_PATH_RULE'] }], requiresClarification: false, entityResolution: resolveAskEntityState({ message, operationId: direct.operationId, propertyId: options.propertyId, launchEntityId: options.launchEntityId, requiresProperty: direct.requiresProperty }), fastPathLineage: { ruleId: directRule.id, version: directRule.version, status: directRule.status === 'CERTIFIED' ? 'CERTIFIED' : 'DEMOTED' } };
  }
  // Seasonal home care is a launch-only operation, so no rule governs it, yet the same question typed by hand ("What home care should I do this season?")
  // is one the registry matches on purpose. It is a static, data-independent read: claim the turn instead of asking "which did you mean?".
  if (!directRule && TYPED_STARTER_OPERATIONS.has(direct.operationId) && (!options.eligibleOperationIds || [...options.eligibleOperationIds].includes(direct.operationId))) {
    return { language, operation: direct, stage: 'DETERMINISTIC', candidates: [{ operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'HIGH', reasonCodes: ['TYPED_STARTER'] }], requiresClarification: false, entityResolution: resolveAskEntityState({ message, operationId: direct.operationId, propertyId: options.propertyId, launchEntityId: options.launchEntityId, requiresProperty: direct.requiresProperty }) };
  }
  // Provisional read execution: the rule is not certified, so it may not CLAIM the turn, but a harmless read it matched may be tried and then judged by the delivery gate. A rule that selects a write, a decision or anything else
  // keeps the demoted behaviour below.
  if (direct.operationId !== 'GROUNDED_GUIDANCE' && isProvisionalReadOperation(direct.operationId, message) && (!options.eligibleOperationIds || [...options.eligibleOperationIds].includes(direct.operationId))) {
    const lineage = ruleLineageOfResolution(direct);
    return {
      language, operation: direct, stage: 'PROVISIONAL',
      candidates: [{ operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'MEDIUM', reasonCodes: ['FAST_PATH_PROVISIONAL_READ'], retrievalPath: 'DETERMINISTIC_CANDIDATE' }],
      requiresClarification: false,
      entityResolution: resolveAskEntityState({ message, operationId: direct.operationId, propertyId: options.propertyId, launchEntityId: options.launchEntityId, requiresProperty: direct.requiresProperty }),
      fastPathLineage: lineage,
    };
  }
  // Provisional proposal: the rule is not certified, so it may not CLAIM the turn, but for the closed set of operations whose only pre-confirmation output is a review card (see PROVISIONAL_PROPOSAL_OPERATIONS)
  // it may START the run. The person still reviews and confirms before anything is written.
  if (direct.operationId !== 'GROUNDED_GUIDANCE' && isProvisionalProposalOperation(direct.operationId) && (!options.eligibleOperationIds || [...options.eligibleOperationIds].includes(direct.operationId))) {
    return {
      language, operation: direct, stage: 'PROVISIONAL',
      candidates: [{ operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'MEDIUM', reasonCodes: ['FAST_PATH_PROVISIONAL_PROPOSAL'], retrievalPath: 'DETERMINISTIC_CANDIDATE' }],
      requiresClarification: false,
      entityResolution: resolveAskEntityState({ message, operationId: direct.operationId, propertyId: options.propertyId, launchEntityId: options.launchEntityId, requiresProperty: direct.requiresProperty }),
      fastPathLineage: ruleLineageOfResolution(direct),
    };
  }
  if (options.localRoutingEnabled === false) {
    const fallback = resolution('GROUNDED_GUIDANCE', ASK_OPERATION_DEFINITIONS.GROUNDED_GUIDANCE.confidence);
    return { language, operation: fallback, stage: 'REMOTE_FALLBACK', candidates: directRule ? [{ operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'LOW', reasonCodes: ['FAST_PATH_DEMOTED'], retrievalPath: 'DETERMINISTIC_CANDIDATE' }] : [], requiresClarification: false, entityResolution: null, fastPathLineage: directRule ? { ruleId: directRule.id, version: directRule.version, status: 'DEMOTED' } : null };
  }

  if (SMALL_TALK_PATTERN.test(message.trim()) && message.trim().split(/\s+/).length <= 7) {
    return { language, operation: direct, stage: 'REMOTE_FALLBACK', candidates: [], requiresClarification: false, entityResolution: null };
  }

  // "How can I increase my home value" has no single answer: the seller-prep checklist (repairs, records and presentation work, prioritised) and the saved upgrade
  // options are the two real ways in. The local classifier offered break-even, habits and property-tax appeal, none of which is about raising value.
  if (HOME_VALUE_GROWTH_PATTERN.test(message)) {
    const eligibleForValue = options.eligibleOperationIds ? new Set(options.eligibleOperationIds) : null;
    const valueCandidates = (['SELLER_PREP_CHECKLIST', 'HOME_UPGRADE_SCENARIOS'] as AskOperationId[]).filter((operationId) => !eligibleForValue || eligibleForValue.has(operationId));
    if (valueCandidates.length) {
      return {
        language, operation: direct, stage: 'CLARIFICATION', requiresClarification: true, entityResolution: null,
        candidates: valueCandidates.map((operationId) => ({ operationId, language, confidence: 0.6, reasonCodes: ['HOME_VALUE_GROWTH_AMBIGUOUS'] })),
      };
    }
  }

  if (UPGRADE_OBJECTIVE_PATTERN.test(message)) {
    const eligibleForUpgrades = options.eligibleOperationIds ? new Set(options.eligibleOperationIds) : null;
    const upgradeCandidates = UPGRADE_OBJECTIVE_OPERATIONS.filter((operationId) => !eligibleForUpgrades || eligibleForUpgrades.has(operationId));
    if (upgradeCandidates.length > 1) {
      return {
        language, operation: direct, stage: 'CLARIFICATION', requiresClarification: true, entityResolution: null,
        candidates: upgradeCandidates.map((operationId) => ({ operationId, language, confidence: 0.6, reasonCodes: ['UPGRADE_OBJECTIVE_UNKNOWN'] })),
      };
    }
  }

  const normalized = normalizeAskMessage(message, language);
  const broadPendingScope = /\bpending\b/.test(normalized.normalized)
    && /\b(?:home|house|property)\b/.test(normalized.normalized)
    && !/\b(?:details?|information|record|maintenance|task|upkeep|coverage|quote|claim)\b/.test(normalized.normalized);
  const broadMaintenanceSchedule = /\b(?:organize|plan|schedule)\b/.test(normalized.normalized)
    && /\b(?:maintenance|upkeep)\b/.test(normalized.normalized)
    && !/\b(?:show|list|create|add|change|move|complete|finish|overdue|pending|task)\b/.test(normalized.normalized);
  const ambiguityOperationIds: AskOperationId[] = broadPendingScope
    ? ['PROPERTY_SUMMARY', 'MAINTENANCE_STATUS', 'HOME_ACTIONS']
    : broadMaintenanceSchedule
      ? ['MAINTENANCE_STATUS', 'MAINTENANCE_TASK_CREATE', 'MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TASK_COMPLETE']
      : [];
  // Safety boundaries are entered only through the deterministic safety gate
  // above. Keeping them out of generic semantic retrieval prevents benign,
  // low-confidence wording from being escalated into an emergency/restricted
  // answer merely because it shares a home-system noun.
  const eligibleSet = options.eligibleOperationIds
    ? new Set(options.eligibleOperationIds)
    : new Set((Object.values(ASK_OPERATION_DEFINITIONS)
      .filter((definition) => !definition.safetyClass.endsWith('_BOUNDARY'))
      .map((definition) => definition.operationId)));
  // A message about a microwave, fridge or water heater is never about an HVAC repair-or-replace decision. Without this, words like
  // "continue", "still good" or "how old" scored an HVAC decision operation, which then answered about the home's furnace.
  if (messageNamesOnlyNonHvacItem(message)) {
    for (const operationId of [...eligibleSet]) if (operationId.startsWith('HVAC_')) eligibleSet.delete(operationId);
  }
  // Retrieval owns normalization. Passing the already-normalized string here
  // changed concept features for punctuation-bearing phrases and meant the
  // runtime was not using the same input as its calibration evidence.
  const retrievedPool = retrieveAskOperationCandidates(message, {
    eligibleOperationIds: eligibleSet,
    topK: ambiguityOperationIds.length ? 8 : 3,
    language,
    embeddingEnabled: options.embeddingRetrievalEnabled,
    minimumConfidence: options.localMinimumConfidence,
    ambiguityMargin: options.ambiguityMargin,
  });
  const focusedAmbiguityCandidates = ambiguityOperationIds.length
    ? retrieveAskOperationCandidates(message, {
      eligibleOperationIds: ambiguityOperationIds.filter((operationId) => eligibleSet.has(operationId)),
      topK: 3,
      language,
      embeddingEnabled: options.embeddingRetrievalEnabled,
      minimumConfidence: options.localMinimumConfidence,
      ambiguityMargin: options.ambiguityMargin,
    })
    : [];
  const retrieved = ambiguityOperationIds.length
    ? [...new Map([...focusedAmbiguityCandidates, ...retrievedPool].map((candidate) => [candidate.operationId, candidate])).values()].sort((left, right) => {
      const priority = (operationId: AskOperationId): number => {
        const index = ambiguityOperationIds.indexOf(operationId);
        return index < 0 ? ambiguityOperationIds.length : index;
      };
      return priority(left.operationId) - priority(right.operationId) || right.score - left.score;
    }).slice(0, 3)
    : retrievedPool;
  const classification = classifyAskCandidates(retrieved, {
    minimumConfidence: options.localMinimumConfidence ?? 0.3,
    ambiguityMargin: options.ambiguityMargin ?? 0.1,
    normalizedMessage: normalized.normalized,
    propertyId: options.propertyId,
    launchEntityId: options.launchEntityId,
  });
  const candidates: AskRoutingCandidate[] = retrieved.map((candidate) => ({
    operationId: candidate.operationId,
    language: candidate.language,
    confidence: candidate.score,
    semanticVersion: candidate.semanticVersion,
    reasonCodes: candidate.reasonCodes,
    rawConfidence: candidate.rawScore,
    calibrationVersion: candidate.calibrationVersion,
    retrievalPath: candidate.retrievalPath,
    confidenceBand: candidate.confidenceBand,
  }));
  const demotedRule = directRule;
  if (demotedRule && !candidates.some((candidate) => candidate.operationId === direct.operationId)) candidates.push({
    operationId: direct.operationId, language, confidence: direct.confidence, confidenceBand: 'LOW',
    reasonCodes: ['FAST_PATH_DEMOTED'], retrievalPath: 'DETERMINISTIC_CANDIDATE',
  });
  // FR-REC-1: a clarification never has fewer than two options. With one candidate there is nothing to choose between, so the turn is not matched
  // (REMOTE_FALLBACK, the safe not-matched path) instead of asking the user to confirm the only choice.
  const fallback = resolution('GROUNDED_GUIDANCE', ASK_OPERATION_DEFINITIONS.GROUNDED_GUIDANCE.confidence);
  const lineage = demotedRule ? { ruleId: demotedRule.id, version: demotedRule.version, status: 'DEMOTED' as const } : null;
  const notMatched: AskRoutingDecision = { language, operation: fallback, stage: 'REMOTE_FALLBACK', candidates, requiresClarification: false, entityResolution: null, fastPathLineage: lineage };
  if (options.classifierEnabled === false && candidates.length) {
    return candidates.length < 2 ? notMatched : { language, operation: fallback, stage: 'CLARIFICATION', candidates, requiresClarification: true, entityResolution: null, fastPathLineage: lineage };
  }
  if (classification.outcome === 'AMBIGUOUS' || classification.outcome === 'MULTI_INTENT') {
    // One option clearly ahead of the rest, and a harmless read: answer it instead of asking. If the answer does not hold up, the delivery gate and "did you mean" still follow.
    const leader = classification.outcome === 'AMBIGUOUS' && !demotedRule && !ambiguityOperationIds.length ? clearLeader(retrieved) : null;
    if (leader) {
      return {
        language, operation: resolution(leader.operationId, leader.score), stage: 'LOCAL_CLASSIFIER',
        candidates: candidates.map((candidate) => candidate.operationId === leader.operationId ? { ...candidate, reasonCodes: [...(candidate.reasonCodes ?? []), 'CLEAR_LEADER'] } : candidate),
        requiresClarification: false,
        entityResolution: resolveAskEntityState({ message, operationId: leader.operationId, propertyId: options.propertyId, launchEntityId: options.launchEntityId, requiresProperty: getAskOperationDefinition(leader.operationId).requiresProperty }),
        fastPathLineage: lineage,
      };
    }
    // The options offered are the ones that plausibly fit: a card of three near-random tools is worse than answering from the general guidance.
    const plausible = candidatesNearTheBest(candidates, message, ambiguityOperationIds.length > 0);
    if (plausible.length < 2) return notMatched;
    return { language, operation: fallback, stage: 'CLARIFICATION', candidates: plausible, requiresClarification: true, entityResolution: null, fastPathLineage: lineage };
  }
  if (classification.outcome === 'RESOLVED' && classification.selectedOperationId) {
    // FR-FAST-3/7: demotion cannot be bypassed by immediately relabelling the
    // same turn as a local-classifier claim. Until the classifier's stratum is
    // independently certified it may rank/clarify, but it may not execute.
    if (demotedRule) return notMatched;
    const selected = retrieved.find((candidate) => candidate.operationId === classification.selectedOperationId)!;
    const definition = getAskOperationDefinition(selected.operationId);
    if (selected.confidenceBand !== 'HIGH' && (definition.semantic.materiality === 'HIGH' || definition.semantic.effect === 'WRITE')) {
      const plausibleOptions = candidatesNearTheBest(candidates, message, ambiguityOperationIds.length > 0);
      if (plausibleOptions.length < 2) return notMatched;
      return { language, operation: fallback, stage: 'CLARIFICATION', candidates: plausibleOptions, requiresClarification: true, entityResolution: null, fastPathLineage: lineage };
    }
    return { language, operation: resolution(selected.operationId, selected.score), stage: 'LOCAL_CLASSIFIER', candidates, requiresClarification: false, entityResolution: resolveAskEntityState({ message, operationId: selected.operationId, propertyId: options.propertyId, launchEntityId: options.launchEntityId, requiresProperty: definition.requiresProperty }), fastPathLineage: lineage };
  }
  return notMatched;
}
