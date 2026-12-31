import { plainCoverage } from './coverageAnswer';
import { decodeCaptureRequest, type CaptureForm } from './capture';
import type { AskClarification, AskConfirmation, AskExecutionResponse, AskPresentationBlock, SuggestedNextAction } from './contracts';

/** Blocks this build renders natively: the Phase 1 set plus Waves 2A-2D. Everything else gets the update notice. */
export const SUPPORTED_BLOCK_TYPES = [
  'SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'ERROR_STATE', 'BOUNDARY',
  'METRIC_ROW', 'ASSUMPTIONS', 'LIMITATION', 'CAPABILITY_LIST', 'RELATED_RECORDS', 'OUTPUT_ARTIFACTS',
  'TABLE', 'TIMELINE', 'TASK_GUIDE', 'WORKFLOW_PROGRESS', 'PROGRESS', 'PRIORITY_LIST', 'ENVIRONMENT_REPORT',
  'COMPARISON', 'SCENARIO_COMPARISON', 'LIFESPAN', 'TREND_CHART', 'INSIGHT_BOARD',
  'PROACTIVE_INSIGHT', 'MONITOR', 'CHANGE_SUMMARY', 'DECISION_PROGRESS', 'DECISION_TRACE', 'OUTCOME_SUMMARY',
  'PREFERENCE_REFERENCE', 'RECOMMENDATION_CHANGE', 'WHY_NOW',
] as const;
export type SupportedBlockType = (typeof SUPPORTED_BLOCK_TYPES)[number];
export type SupportedBlock = Extract<AskPresentationBlock, { type: SupportedBlockType }>;
export type AskAction = Extract<AskPresentationBlock, { type: 'SUMMARY' }>['actions'][number];
export type GroupedListItem = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['sections'][number]['items'][number];
export type ItemAction = NonNullable<GroupedListItem['actions']>[number];

/** Where a follow-up came from, sent as `launchContext` so the server routes it directly (it re-checks everything). */
export interface LaunchContext {
  surface: 'MOBILE_ASK';
  sourceExecutionId?: string;
  operationId?: string;
  capabilityId?: string;
  entityType?: string;
  entityId?: string;
  actionId?: string;
  guidanceStepId?: string;
  /** A file already uploaded for the record named here. The server looks it up again in this home. */
  documentId?: string;
  /** The idea in Explore this came from. The server checks it against its own list. */
  discovery?: { entryId: string; surface: 'TOPIC' | 'EXPLORER'; topicId?: string };
}

/** One new Ask message, from the composer, a suggestion, a workflow button or a row action. */
export interface AskRequest {
  message: string;
  launchContext?: LaunchContext;
  /** A selected server-offered Suggested Next Action: the server resolves everything else from its own record. */
  suggestedActionSelection?: { suggestedActionId: string; suggestedActionFromExecutionId: string; message: string };
}

/** A follow-up chip: a typed server action when the answer offers them, otherwise a historical text suggestion. */
export type FollowUp = { key: string; label: string; request: AskRequest };

export interface DecodedAnswer {
  executionId: string;
  sessionId: string;
  question: string;
  status: string;
  property: { id: string; label: string } | null;
  blocks: SupportedBlock[];
  followUps: FollowUp[];
  clarification: AskClarification | null;
  confirmation: AskConfirmation | null;
  /** Inline forms the answer is waiting on. Empty while a confirmation is open (web: ExecutionCard). */
  captures: CaptureForm[];
  /** Server content this build cannot show or act on yet. */
  unsupported: { blockTypes: string[]; pendingKinds: string[] };
  raw: AskExecutionResponse;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const arr = (v: unknown): v is unknown[] => Array.isArray(v);
const strings = (v: unknown) => arr(v) && v.every(str);

// Minimal structural checks: a block that claims a supported type but is malformed is treated as unknown.
const VALID: Record<SupportedBlockType, (b: Record<string, unknown>) => boolean> = {
  SUMMARY: b => str(b.title) && str(b.body) && arr(b.actions),
  GROUPED_LIST: b => str(b.title) && arr(b.sections) && b.sections.every(s => isObject(s) && str(s.title) && arr(s.items)),
  EVIDENCE: b => str(b.title) && arr(b.items),
  EMPTY_STATE: b => str(b.title) && str(b.body) && arr(b.actions),
  ERROR_STATE: b => str(b.title) && str(b.body) && arr(b.actions),
  BOUNDARY: b => str(b.title) && str(b.body) && arr(b.suggestions),
  METRIC_ROW: b => str(b.title) && arr(b.metrics) && b.metrics.every(m => isObject(m) && str(m.label) && str(m.value)),
  ASSUMPTIONS: b => str(b.title) && strings(b.items),
  LIMITATION: b => str(b.title) && str(b.body),
  CAPABILITY_LIST: b => str(b.title) && arr(b.capabilities) && b.capabilities.every(c => isObject(c) && str(c.id) && str(c.label) && str(c.description)),
  RELATED_RECORDS: b => str(b.title) && arr(b.relationships)
    && b.relationships.every(r => isObject(r) && isObject(r.source) && str(r.source.label) && isObject(r.target) && str(r.target.label)),
  OUTPUT_ARTIFACTS: b => str(b.title) && arr(b.items) && b.items.every(i => isObject(i) && str(i.label) && str(i.artifactType)),
  TABLE: b => str(b.title) && arr(b.columns) && b.columns.length > 0 && b.columns.every(c => isObject(c) && str(c.key) && str(c.label))
    && arr(b.rows) && b.rows.every(r => isObject(r) && str(r.id) && isObject(r.values)),
  TIMELINE: b => str(b.title) && arr(b.items) && b.items.every(i => isObject(i) && str(i.id) && str(i.label)),
  TASK_GUIDE: b => str(b.title) && str(b.summary),
  WORKFLOW_PROGRESS: b => str(b.title) && str(b.status) && str(b.description) && arr(b.details) && arr(b.actions),
  PROGRESS: b => str(b.title) && num(b.percent) && str(b.basis),
  PRIORITY_LIST: b => str(b.title) && arr(b.items) && b.items.every(i => isObject(i) && str(i.homeActionId) && str(i.title) && str(i.consumerPriority)),
  ENVIRONMENT_REPORT: b => str(b.title) && str(b.summary),
  COMPARISON: b => str(b.title) && arr(b.options)
    && b.options.every(o => isObject(o) && str(o.id) && str(o.label) && arr(o.attributes) && o.attributes.every(a => isObject(a) && str(a.label) && str(a.value))),
  SCENARIO_COMPARISON: b => str(b.title) && str(b.comparisonDirection) && isObject(b.baseline) && str(b.baseline.verdict) && arr(b.baseline.reasonCodes)
    && isObject(b.scenario) && str(b.scenario.label) && str(b.scenario.verdict) && arr(b.scenario.reasonCodes) && arr(b.scenario.assumptions),
  LIFESPAN: b => str(b.title) && str(b.basis) && arr(b.items)
    && b.items.every(i => isObject(i) && str(i.id) && str(i.label) && num(i.ageYears) && isObject(i.typicalLifeYears)
      && num(i.typicalLifeYears.min) && num(i.typicalLifeYears.max) && str(i.statusLabel)),
  // Every series must have one value per category, or the chart would draw points that are not there.
  TREND_CHART: b => str(b.title) && str(b.basis) && strings(b.categories) && arr(b.series) && b.series.length > 0
    && b.series.every(s => isObject(s) && str(s.id) && str(s.label) && arr(s.values) && s.values.every(num) && s.values.length === (b.categories as unknown[]).length),
  INSIGHT_BOARD: b => str(b.title) && arr(b.sections)
    && b.sections.every(s => isObject(s) && str(s.id) && str(s.title) && str(s.layout) && arr(s.items) && s.items.every(i => isObject(i) && str(i.id) && str(i.title))),
  PROACTIVE_INSIGHT: b => str(b.title) && str(b.body) && arr(b.actions),
  MONITOR: b => str(b.title) && str(b.monitorId) && str(b.status) && str(b.threshold) && str(b.product) && str(b.channel) && str(b.cadence)
    && str(b.sourceBoundary) && arr(b.actions),
  CHANGE_SUMMARY: b => str(b.title) && str(b.summary) && str(b.whyItMatters) && str(b.detectedAt) && str(b.dateLabel) && str(b.materiality)
    && str(b.source) && arr(b.actions),
  DECISION_PROGRESS: b => str(b.title) && str(b.lifecycleStatus) && str(b.contextStatus) && arr(b.reasonCodes) && arr(b.limitationCodes) && arr(b.actions),
  DECISION_TRACE: b => str(b.title) && arr(b.steps) && b.steps.every(s => isObject(s) && str(s.label) && str(s.detail)),
  OUTCOME_SUMMARY: b => str(b.title) && str(b.limitation) && arr(b.entries)
    && b.entries.every(e => isObject(e) && str(e.outcomeObservationId) && str(e.verificationStatus) && str(e.relationshipType) && str(e.sourceLabel) && str(e.occurredAt)),
  PREFERENCE_REFERENCE: b => str(b.title) && str(b.summary) && str(b.visibility),
  RECOMMENDATION_CHANGE: b => str(b.title) && str(b.previousVerdict) && str(b.currentVerdict) && str(b.category) && strings(b.changedFactors),
  WHY_NOW: b => str(b.title) && strings(b.triggerCodes),
};

const validClarification = (c: unknown): c is AskClarification =>
  isObject(c) && num(c.version) && str(c.question) && str(c.expiresAt) && typeof c.allowFreeText === 'boolean'
  && arr(c.options) && c.options.every(o => isObject(o) && str(o.label) && str(o.operationId));

const EDITABLE_TYPES = new Set(['DATE', 'TEXT', 'TEXTAREA', 'SELECT', 'MONEY']);
const validConfirmation = (c: unknown): c is AskConfirmation =>
  isObject(c) && str(c.confirmationId) && num(c.version) && str(c.title) && str(c.description) && str(c.confirmLabel)
  && str(c.consentText) && str(c.expiresAt)
  && arr(c.fields) && c.fields.every(f => isObject(f) && str(f.label) && str(f.value))
  && (c.editableFields === undefined || (arr(c.editableFields)
    && c.editableFields.every(f => isObject(f) && str(f.key) && str(f.label) && str(f.value) && str(f.type) && EDITABLE_TYPES.has(f.type))));

const validSuggested = (a: unknown): a is SuggestedNextAction =>
  isObject(a) && str(a.id) && str(a.label) && str(a.message);

const FOLLOW_UP_LIMIT = 4;

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The label and question of every button already in the answer, on a block or on one of its rows. */
function shownTexts(node: unknown, found = new Set<string>()): Set<string> {
  if (arr(node)) node.forEach(entry => shownTexts(entry, found));
  else if (isObject(node)) {
    for (const action of [...(arr(node.actions) ? node.actions : []), node.cta]) {
      if (isObject(action)) for (const text of [action.label, action.message]) if (str(text)) found.add(words(text));
    }
    Object.values(node).forEach(value => shownTexts(value, found));
  }
  return found;
}

/** "Ask next" never repeats a button in the answer, or itself; it is shorter instead. */
function withoutRepeats(items: FollowUp[], blocks: unknown, aboutRecords = new Set<string>()): FollowUp[] {
  const seen = shownTexts(blocks);
  return items.filter(item => {
    // A question about one record can share its words with another record's ("Start this project."), so only its label counts.
    const texts = [...new Set(aboutRecords.has(item.key) ? [words(item.label)] : [words(item.label), words(item.request.message)])];
    if (texts.some(text => seen.has(text))) return false;
    texts.forEach(text => seen.add(text));
    return true;
  }).slice(0, FOLLOW_UP_LIMIT);
}

/** Matches the web shell (features/ask/followUps.ts): typed actions win; a governed answer with none shows none. */
function followUpsOf(raw: Record<string, unknown>, executionId: string, now: number): FollowUp[] {
  const typed = arr(raw.suggestedNextActions) ? raw.suggestedNextActions.filter(validSuggested) : [];
  if (typed.length) {
    const seen = new Set<string>();
    const items: FollowUp[] = [];
    const aboutRecords = new Set<string>();
    for (const action of typed) {
      const expires = str(action.expiresAt) ? Date.parse(action.expiresAt) : NaN;
      if (seen.has(action.id) || (Number.isFinite(expires) && expires <= now)) continue;
      seen.add(action.id);
      if (isObject(action.entityContext) && str(action.entityContext.entityId)) aboutRecords.add('action:' + action.id);
      items.push({
        key: 'action:' + action.id,
        label: action.label,
        request: {
          message: action.message,
          launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: executionId },
          suggestedActionSelection: { suggestedActionId: action.id, suggestedActionFromExecutionId: executionId, message: action.message },
        },
      });
    }
    return withoutRepeats(items, raw.blocks, aboutRecords);
  }
  if (raw.suggestedNextActionsGoverned === true) return [];
  const texts = arr(raw.suggestions) ? raw.suggestions.filter(str).map(s => s.trim()).filter(Boolean) : [];
  return withoutRepeats(texts.map(text => ({
    key: 'text:' + text,
    label: text,
    request: { message: text, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: executionId } },
  })), raw.blocks);
}

/**
 * Runtime decode of an execution response (plan Phase 1, "Permanent fallback"). Never trusts the static
 * type: an older build receiving newer payloads renders what it recognizes and reports the rest.
 * Returns null only when the response is not an execution at all.
 */
export function decodeExecution(raw: unknown, now: number = Date.now()): DecodedAnswer | null {
  if (!isObject(raw) || !str(raw.executionId) || !str(raw.sessionId) || !str(raw.status)) return null;
  const blocks: SupportedBlock[] = [];
  const unsupportedBlocks: string[] = [];
  for (const block of arr(raw.blocks) ? raw.blocks : []) {
    const type = isObject(block) && str(block.type) ? block.type : 'UNKNOWN';
    const check = VALID[type as SupportedBlockType];
    if (check && isObject(block) && str(block.id) && check(block)) blocks.push(plainCoverage(block as unknown as SupportedBlock));
    else unsupportedBlocks.push(type);
  }
  // A pending step this build cannot show (a malformed shape, an unknown capture field type) is reported, and
  // nothing that depends on it can be completed from this build.
  const pendingKinds: string[] = [];
  const clarification = validClarification(raw.clarification) ? raw.clarification : null;
  if (raw.clarification != null && !clarification) pendingKinds.push('CLARIFICATION');
  const confirmation = validConfirmation(raw.confirmation)
    ? { ...raw.confirmation, editableFields: raw.confirmation.editableFields ?? [] } : null;
  if (raw.confirmation != null && !confirmation) pendingKinds.push('CONFIRMATION');
  // While a review is open its form is offered only when it comes back with what was entered, to change an answer before saving.
  const captures: CaptureForm[] = [];
  const reviewing = raw.status === 'NEEDS_CONFIRMATION' && !!confirmation;
  if (arr(raw.captureRequests)) {
    for (const request of raw.captureRequests) {
      if (reviewing && !(isObject(request) && isObject(request.currentAnswer))) continue;
      const form = decodeCaptureRequest(request);
      if (form) captures.push(form);
      else if (!reviewing && !pendingKinds.includes('CONTEXT_CAPTURE')) pendingKinds.push('CONTEXT_CAPTURE');
    }
  }
  const property = isObject(raw.property) && str(raw.property.id) && str(raw.property.label)
    ? { id: raw.property.id, label: raw.property.label } : null;
  return {
    executionId: raw.executionId,
    sessionId: raw.sessionId,
    question: str(raw.question) ? raw.question : '',
    status: raw.status,
    property,
    blocks,
    followUps: followUpsOf(raw, raw.executionId, now),
    clarification,
    confirmation,
    captures,
    unsupported: { blockTypes: unsupportedBlocks, pendingKinds },
    raw: raw as unknown as AskExecutionResponse,
  };
}

export type UnsupportedReason = 'LINK' | 'WORKFLOW' | 'PENDING' | 'INTAKE';
export type ActionSupport =
  | { kind: 'ask'; request: AskRequest }
  /** Opens the file intake sheet (web ExecutionCard OPEN_FILE_INTAKE), preset to the declared kind when there is one. */
  | { kind: 'intake'; intakeKind?: NonNullable<AskAction['intakeKind']> }
  | { kind: 'unsupported'; reason: UnsupportedReason };

/**
 * What an answer-level action does on this build. Ask never opens desktop pages, so a link is never
 * followed. A START_WORKFLOW action is sent as a new Ask message carrying its declared operation and
 * entity, exactly like the web (ExecutionCard.dispatchBlockAction); the server re-validates all of it.
 * An OPEN_FILE_INTAKE action opens the file intake sheet; nothing is sent until the person picks a file.
 */
export function actionSupport(action: AskAction, context: { executionId: string; hasUnsupportedPending: boolean }): ActionSupport {
  if (action.href) return { kind: 'unsupported', reason: 'LINK' };
  if (action.interactionType === 'OPEN_FILE_INTAKE') return action.intakeKind ? { kind: 'intake', intakeKind: action.intakeKind } : { kind: 'intake' };
  if (context.hasUnsupportedPending && action.operationId) return { kind: 'unsupported', reason: 'PENDING' };
  const message = action.message?.trim();
  if (action.interactionType === 'START_WORKFLOW' && message && action.operationId) {
    return {
      kind: 'ask',
      request: {
        message,
        launchContext: {
          surface: 'MOBILE_ASK', sourceExecutionId: context.executionId, operationId: action.operationId,
          entityType: action.entityType, entityId: action.entityId,
          actionId: action.actionId, guidanceStepId: action.guidanceStepId,
        },
      },
    };
  }
  if (!action.interactionType && message) {
    return { kind: 'ask', request: { message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: context.executionId } } };
  }
  return { kind: 'unsupported', reason: 'WORKFLOW' };
}

/**
 * A list row's declared action (web: interactionDispatch.resolveItemActionDispatch). Continue and record
 * changes are sent with the row as their entity and the operation forced; a filter re-asks in context.
 * Confirm/edit happen in the confirmation card; dismiss, remind-later and navigation are not offered yet.
 */
export function itemActionSupport(action: ItemAction, item: { id: string; entityType?: string | null }, context: { executionId: string; hasUnsupportedPending: boolean }): ActionSupport {
  if (context.hasUnsupportedPending) return { kind: 'unsupported', reason: 'PENDING' };
  switch (action.interactionType) {
    case 'CONVERSATION_CONTINUE':
    case 'MUTATE_RECORD':
      return {
        kind: 'ask',
        request: {
          message: action.message,
          launchContext: {
            surface: 'MOBILE_ASK', sourceExecutionId: context.executionId, operationId: action.operationId,
            entityType: action.entityType ?? item.entityType ?? undefined, entityId: action.entityId ?? item.id, actionId: action.actionId,
          },
        },
      };
    case 'FILTER_RESULT':
      return { kind: 'ask', request: { message: action.message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: context.executionId } } };
    case 'NAVIGATE':
      return { kind: 'unsupported', reason: 'LINK' };
    default:
      return { kind: 'unsupported', reason: 'WORKFLOW' };
  }
}

/** Short homeowner-facing text for statuses that carry no blocks of their own. */
export function statusFallback(status: string): string | null {
  switch (status) {
    case 'FAILED_RETRYABLE': return 'Something went wrong answering that. Try asking again.';
    case 'FAILED_TERMINAL': return 'Ask Cozy couldn’t answer that one.';
    case 'OUT_OF_SCOPE': case 'NOT_APPLICABLE': return 'That’s outside what Ask Cozy can help with.';
    case 'UNAVAILABLE': return 'That isn’t available right now.';
    case 'EXPIRED': return 'This answer is no longer active. Ask again to use current records.';
    case 'CANCELLED': return 'Cancelled. Nothing was changed.';
    case 'RECEIVED': case 'ROUTING': case 'RUNNING': return 'Still working on it…';
    default: return null;
  }
}
