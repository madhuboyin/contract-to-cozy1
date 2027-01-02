import { activeFields } from './capture';
import type { CaptureField, EditorField, RecordEditorSpec, Values } from './capture';

/** How a longer form is laid out in its own sheet. What is asked, and what is sent, stay the server's. */

/** With fewer optional fields than this, one more thing to press costs more than it saves. */
const WORTH_TUCKING = 3;
/** This many questions in a row with the same few answers read better as a list. */
const WORTH_LISTING = 4;

const isEmpty = (field: CaptureField, value: unknown) => {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return true;
  // "None", already chosen for them, is nothing to look at.
  return field.inputSchema.type === 'SINGLE_SELECT' && /^(?:none|unknown|not sure(?: yet)?)$/i.test(field.inputSchema.options.find(o => o.value === value)?.label ?? '');
};

/** A question already answered "Not sure yet" can wait even when it needs an answer: it has one. */
const notSureYet = (field: CaptureField, value: unknown) => field.inputSchema.type === 'SINGLE_SELECT' && /^not sure(?: yet)?$/i.test(field.inputSchema.options.find(o => o.value === value)?.label ?? '');

/** A form that needs nothing still asks this many things at once. */
const ASKED_AT_ONCE = 3;

/** The optional fields that wait behind "Additional details": never one that already says something, and a follow-up stays with its question. */
export function tucked(all: CaptureField[], initial: Values, inView: readonly string[] = []): Set<string> {
  const asked = new Set(activeFields(all, initial).map(f => f.key));
  // Many questions with the same answers are one short list, which is read as a whole.
  const listed = new Set(runs(all, () => false, answers).flatMap(run => (run.kind === 'list' ? run.fields.map(f => f.key) : [])));
  let waiting = all.filter(f => (!f.required || notSureYet(f, initial[f.key])) && !f.when && !inView.includes(f.key) && !listed.has(f.key) && isEmpty(f, initial[f.key]));
  if (!all.some(f => f.required)) waiting = waiting.slice(Math.max(0, ASKED_AT_ONCE - all.filter(f => !f.when && !waiting.includes(f)).length));
  const away = new Set(waiting.map(f => f.key));
  const parked = new Set(waiting.filter(f => notSureYet(f, initial[f.key])).map(f => f.key));
  for (const f of all) if (f.when && (!f.required || (!asked.has(f.key) && parked.has(f.when.fieldKey))) && away.has(f.when.fieldKey) && isEmpty(f, initial[f.key])) away.add(f.key);
  // A question whose follow-up has to stay in view stays with it.
  for (const f of all) if (f.when && !away.has(f.key)) away.delete(f.when.fieldKey);
  return away.size >= WORTH_TUCKING ? away : new Set();
}

/** What a thing being added is known by, so these stay in view though none has to be filled in. The rest waits. */
export const IN_VIEW: Record<string, string[]> = {
  /** A budget and a first step are what a plan is for, though neither has to be known yet. */
  PROJECT_TRACKER_CREATE_INPUTS: ['contractorName', 'contractAmountDollars', 'expectedEndDate', 'initialMilestoneName', 'initialMilestoneDate'],
  /** Dues are most of why an association is set up. */
  HOA_ASSOCIATION: ['duesAmount', 'duesFrequency', 'nextDueDate'],
  MATERIAL_SPEC_INPUTS: ['roomId', 'manufacturer', 'productName', 'colorCode', 'finish', 'surface'],
  /** When it is due says as much about a repeating task as how often. */
  MAINTENANCE_TASK_INPUTS: ['nextDueDate'],
  /** A percentage deductible is a share of the first, and a coverage review asks for both. */
  INSURANCE_POLICY_INPUTS: ['dwellingLimit', 'liabilityLimit'],
  /** What the review is about: the amounts, and who they are from. */
  NEGOTIATION_SHIELD_START_INPUTS: ['contractorName', 'insurerName', 'quoteAmount', 'serviceCategory', 'recommendedWork', 'priorPremium', 'newPremium', 'premiumPeriod', 'settlementAmount', 'estimateAmount'],
  PRICE_FINALIZATION_START: ['quotePrice', 'acceptedPrice', 'scopeSummary'],
  PRICE_FINALIZATION_EDIT: ['quotePrice', 'acceptedPrice', 'scopeSummary'],
  SERVICE_PRICE_CHECK_INPUTS: ['serviceSubcategory', 'linkedEntity'],
  CAPTURE_EVENT_ADD: ['summary', 'amount', 'providerName', 'inventoryItemId', 'roomId', 'visibility'],
  PROPERTY_TAX_ACTION_DECISION: ['totalAssessedValue', 'taxRatePercent', 'billAmount'],
  PROPERTY_TAX_DOCUMENT_FACTS: ['totalAssessedValue', 'taxRatePercent', 'billAmount'],
  /** Core loan terms stay visible up front when adding or editing a lender offer. */
  BUYER_LE_OFFER_ADD: ['loanAmount', 'termYears', 'noteRate', 'issuedDate', 'loanType'],
  BUYER_LE_DRAFT_EDIT: ['loanAmount', 'termYears', 'noteRate', 'issuedDate', 'loanType'],
};

/** The same for a record being added or edited. A section the server keeps closed waits as a whole, defaults included. */
export function editorTucked(editor: RecordEditorSpec, initial: Record<string, string>, captureKey = ''): Set<string> {
  const adding = (editor.mode ?? (captureKey === 'HOA_ASSOCIATION' && !initial.name ? 'add' : 'edit')) === 'add';
  const inView = adding ? IN_VIEW[captureKey] ?? [] : [];
  const closed = new Set(editor.sections.filter(s => s.collapsed).map(s => s.id));
  const says = (f: EditorField) => {
    const value = initial[f.key] ?? '';
    return !!value && !(f.kind === 'APPROX_DATE' && !value.split('|')[1]) && !(f.kind === 'SELECT' && /^(?:none|unknown)$/i.test(f.options?.find(o => o.value === value)?.label ?? ''));
  };
  const waits = editor.fields.filter(f => !editor.errors?.[f.key] && !inView.includes(f.key) && (f.required ? closed.has(f.section) && says(f) : closed.has(f.section) || !says(f)));
  const quiet = waits.filter(f => !closed.has(f.section));
  return new Set((waits.length >= WORTH_TUCKING ? waits : waits.filter(f => !quiet.includes(f))).map(f => f.key));
}

/** "Brand, Model, Condition and 6 more". */
export function named(fields: Array<{ label: string }>): string {
  const rest = fields.length - 3;
  return fields.slice(0, 3).map(f => f.label).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

/** A question the title and the fields already ask. One that names something, or gives an amount or an instruction, is kept. */
export const saysNothingNew = (question: string) => /^(?:what|which)\b[^A-Z\d$"“]*\?$/.test(question.trim().replace(/^W/, 'w'));

const answers = (f: CaptureField) => (f.inputSchema.type === 'SINGLE_SELECT' && f.inputSchema.options.length <= 5 && !f.helpText ? JSON.stringify(f.inputSchema.options) : null);

export type Run<F> = { kind: 'one'; field: F } | { kind: 'pair'; fields: [F, F] } | { kind: 'list'; fields: F[] };

/** Two dates next to each other share a line, and a long run of the same choice becomes a list. */
export function runs<F>(fields: F[], isDay: (field: F) => boolean, sameChoice: (field: F) => string | null = () => null): Run<F>[] {
  const out: Run<F>[] = [];
  for (let i = 0; i < fields.length;) {
    const choice = sameChoice(fields[i]);
    let end = i + 1;
    while (choice && end < fields.length && sameChoice(fields[end]) === choice) end++;
    if (choice && end - i >= WORTH_LISTING) { out.push({ kind: 'list', fields: fields.slice(i, end) }); i = end; continue; }
    if (i + 1 < fields.length && isDay(fields[i]) && isDay(fields[i + 1])) { out.push({ kind: 'pair', fields: [fields[i], fields[i + 1]] }); i += 2; continue; }
    out.push({ kind: 'one', field: fields[i] }); i++;
  }
  return out;
}
export const choiceRuns = (fields: CaptureField[], isDay: (field: CaptureField) => boolean, notSure: boolean) => runs(fields, isDay, notSure ? undefined : answers);
