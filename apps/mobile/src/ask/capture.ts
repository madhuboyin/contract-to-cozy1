import type { UploadRecordConfig } from './recordUpload';
import { dateWords } from '../ui/DateField';

/**
 * Inline capture forms (`captureRequests`): the details Ask needs before it can answer or act. This module
 * decodes a request, holds the rules for each field, and builds the answer exactly as the server validates it
 * (`captureFeatureContext.validateInputValue` and the web `InlineCaptureCard` / `RecordEditor`):
 *  - a scalar question answers `{ value }`; a group answers its field keys; an update of one record answers
 *    `{ mode: 'UPDATE', entityId, values }`; "add new" answers `{ mode: 'CREATE', values }` and picking an
 *    existing record answers `{ mode: 'SELECT', entityId }`;
 *  - only active fields are sent (a field whose `when` does not match is left out), and an empty optional
 *    field is left out entirely: the server rejects unknown keys and empty text;
 *  - numbers are sent as numbers, "I'm not sure" as `null`, and an approximate date as
 *    `{ precision, value?, rangeEnd? }`;
 *  - a record editor sends every field as a string, hidden ones as '' (web `RecordEditor`), and the server
 *    returns per-field problems in `editor.errors`.
 * A request this build cannot render (an unknown field type, a malformed shape) returns null, and the answer
 * keeps the update notice instead of a form it cannot complete.
 */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const arr = (v: unknown): v is unknown[] => Array.isArray(v);

export type DatePrecision = 'EXACT_DATE' | 'MONTH' | 'YEAR' | 'RANGE' | 'UNKNOWN';
export const DATE_PRECISIONS: Array<{ value: DatePrecision; label: string }> = [
  { value: 'EXACT_DATE', label: 'Exact date' },
  { value: 'MONTH', label: 'Month' },
  { value: 'YEAR', label: 'Year' },
  { value: 'RANGE', label: 'Date range' },
  { value: 'UNKNOWN', label: 'I’m not sure' },
];

/** Not a choice while another field holds one of `values`; `why` is said if it was already chosen. */
export interface NotFor { field: string; values: string[]; why: string }
export type Option = { label: string; value: string; notFor?: NotFor; /** Choosing it also fills this field, while that one is still empty. */ fills?: { field: string; value: string } };
/** Which choices fit which answer to another field. `older` are choices only a form that narrows can offer. */
export interface Narrowing { by: string; suits: Record<string, string[]>; older: Option[] }
export type FieldSchema =
  | { type: 'BOOLEAN'; trueLabel: string; falseLabel: string; unknownLabel?: string }
  | { type: 'SINGLE_SELECT'; options: Option[]; narrowing?: Narrowing }
  | { type: 'MULTI_SELECT'; options: Option[]; maxItems?: number }
  | { type: 'DOCUMENT_MULTI_SELECT'; options: Option[]; maxItems?: number; allowUpload?: boolean; uploadLabel?: string; uploadTarget?: 'HOME_RECORDS'; uploadRecord?: UploadRecordConfig }
  | { type: 'INTEGER' | 'DECIMAL' | 'NUMBER' | 'MONEY'; min?: number; max?: number; unit?: string; currency?: string }
  | { type: 'SHORT_TEXT' | 'LONG_TEXT'; maxLength: number; /** Common answers to choose instead of typing. */ suggestions?: string[]; /** What choosing one also fills in, where those fields are empty or still hold another one's. */ suggestionFills?: Record<string, Array<{ field: string; value: string }>>; /** The same, by the answer to another field. */ suggestionsBy?: { field: string; values: Record<string, string[]> } }
  | { type: 'TIME' }
  | { type: 'APPROXIMATE_DATE'; allowedPrecisions?: DatePrecision[]; allowFuture?: boolean };

export interface CaptureField {
  key: string;
  label: string;
  helpText?: string;
  required: boolean;
  inputSchema: FieldSchema;
  when?: { fieldKey: string; operator: 'EQUALS' | 'NOT_EQUALS'; value: string | number | boolean };
}

export interface EditorField {
  key: string;
  label: string;
  shortLabel?: string;
  kind: 'TEXT' | 'TEXTAREA' | 'SELECT' | 'DATE' | 'MONEY' | 'APPROX_DATE';
  section: string;
  required: boolean;
  maxLength?: number;
  options?: Option[];
  helpText?: string;
  placeholder?: string;
  inputType?: 'email' | 'tel';
  emptyLabel?: string;
  disabledReason?: string;
  visibleWhen?: { field: string; in: string[] };
  /** Needed once the other field is filled in, and what to say when it is not. */
  requiredWith?: { field: string; message: string };
}

export interface RecordEditorSpec {
  recordLabel: string;
  mode?: 'add' | 'edit';
  saveLabel?: string;
  sections: Array<{ id: string; title: string; collapsed?: boolean }>;
  fields: EditorField[];
  original: Record<string, string>;
  errors?: Record<string, string>;
}

export interface CaptureRequest {
  requirementId: string;
  captureKey: string;
  classification: string;
  title: string;
  question: string;
  helpText: string | null;
  allowNotSure: boolean;
  sensitivity: 'STANDARD' | 'FINANCIAL' | 'SECURITY';
  /** What sending the form does: `NOTHING` is kept (a what-if), a review comes first, or it is saved at once. An older server does not say. */
  saves?: 'NOTHING' | 'AFTER_REVIEW' | 'NOW';
  confirmationText: string | null;
  /** Where the answer goes, in the server's words. */
  destinationLabel: string | null;
  expectedContextVersion: string;
  /** The recorded thing the form is about. */
  about?: { name: string; detail?: string; /** The form has a live result for this item. */ itemId?: string } | null;
  skippable: boolean;
  currentAnswer: unknown;
}

export type CaptureForm =
  | { kind: 'fields'; request: CaptureRequest; shape: 'SCALAR' | 'GROUP' | 'UPDATE'; entityId?: string; fields: CaptureField[];
      groups: Array<{ id: string; title: string; description?: string; fieldKeys: string[] }>; initial: Values }
  | { kind: 'select-create'; request: CaptureRequest; selectLabel: string; createLabel: string;
      options: Array<{ id: string; label: string; description?: string }>; fields: CaptureField[]; initial: Values }
  | { kind: 'editor'; request: CaptureRequest; editor: RecordEditorSpec; shape: 'UPDATE' | 'PLAIN'; entityId?: string; initial: Record<string, string> };

/** Form state. Numbers are held as the text typed, and converted only when the answer is built. */
export type Values = Record<string, unknown>;
export type ApproximateDate = { precision: DatePrecision; value?: string; rangeEnd?: string };

const NUMERIC = new Set(['INTEGER', 'DECIMAL', 'NUMBER', 'MONEY']);
const SELECTS = new Set(['MULTI_SELECT', 'DOCUMENT_MULTI_SELECT']);
const options = (v: unknown): v is Option[] => arr(v) && v.every(o => isObject(o) && str(o.label) && str(o.value) && (o.notFor === undefined || (isObject(o.notFor) && str(o.notFor.field) && arr(o.notFor.values) && str(o.notFor.why)))
  && (o.fills === undefined || (isObject(o.fills) && str(o.fills.field) && str(o.fills.value))));

/** The choices that go with the rest of the form, and why the one it holds is not among them. */
export function offeredOptions(list: Option[], value: unknown, valueOf: (field: string) => unknown): { options: Option[]; problem: string | null } {
  const out = (o: Option) => !!o.notFor && o.notFor.values.includes(String(valueOf(o.notFor.field) ?? ''));
  if (!list.some(out)) return { options: list, problem: null };
  return { options: list.filter(o => !out(o)), problem: list.find(o => o.value === value && out(o))?.notFor!.why ?? null };
}
const optionalNum = (v: unknown) => v === undefined || num(v);

function validSchema(s: unknown): s is FieldSchema {
  if (!isObject(s) || !str(s.type)) return false;
  switch (s.type) {
    case 'BOOLEAN': return str(s.trueLabel) && str(s.falseLabel) && (s.unknownLabel === undefined || str(s.unknownLabel));
    case 'SINGLE_SELECT': return options(s.options);
    case 'MULTI_SELECT': case 'DOCUMENT_MULTI_SELECT': return options(s.options) && optionalNum(s.maxItems);
    case 'INTEGER': case 'DECIMAL': case 'NUMBER': case 'MONEY': return optionalNum(s.min) && optionalNum(s.max);
    case 'SHORT_TEXT': case 'LONG_TEXT': return num(s.maxLength);
    case 'TIME': return true;
    case 'APPROXIMATE_DATE': return s.allowedPrecisions === undefined || (arr(s.allowedPrecisions)
      && s.allowedPrecisions.every(p => DATE_PRECISIONS.some(d => d.value === p)));
    default: return false;
  }
}

function validField(f: unknown): f is CaptureField {
  return isObject(f) && str(f.key) && str(f.label) && typeof f.required === 'boolean' && validSchema(f.inputSchema)
    && (f.when === undefined || (isObject(f.when) && str(f.when.fieldKey) && (f.when.operator === 'EQUALS' || f.when.operator === 'NOT_EQUALS')));
}

const EDITOR_KINDS = new Set(['TEXT', 'TEXTAREA', 'SELECT', 'DATE', 'MONEY', 'APPROX_DATE']);
function validEditor(e: unknown): e is RecordEditorSpec {
  return isObject(e) && str(e.recordLabel) && arr(e.sections) && e.sections.every(s => isObject(s) && str(s.id) && str(s.title))
    && arr(e.fields) && e.fields.every(f => isObject(f) && str(f.key) && str(f.label) && str(f.kind) && EDITOR_KINDS.has(f.kind)
      && str(f.section) && typeof f.required === 'boolean' && (f.kind !== 'SELECT' || options(f.options))
      && (f.requiredWith === undefined || (isObject(f.requiredWith) && str(f.requiredWith.field) && str(f.requiredWith.message))))
    && isObject(e.original) && Object.values(e.original).every(str)
    && (e.errors === undefined || (isObject(e.errors) && Object.values(e.errors).every(str)));
}

/** A recorded day, month or year as the date field holds it. The server sends one back as plain text once it has been read from a form. */
function dateValue(value: unknown): unknown {
  if (!str(value)) return value;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(text)) return { precision: 'EXACT_DATE', value: text.slice(0, 10) };
  if (/^\d{4}-\d{2}$/.test(text)) return { precision: 'MONTH', value: text };
  return /^\d{4}$/.test(text) ? { precision: 'YEAR', value: text } : value;
}

/** Holds numbers as text and dates with their precision for the inputs, and leaves everything else as the server sent it. */
function toFormValues(fields: CaptureField[], source: Record<string, unknown>): Values {
  const out: Values = {};
  for (const field of fields) {
    if (!(field.key in source)) continue;
    const value = source[field.key];
    out[field.key] = NUMERIC.has(field.inputSchema.type) && num(value) ? String(value) : field.inputSchema.type === 'APPROXIMATE_DATE' ? dateValue(value) : value;
  }
  return out;
}

export function decodeCaptureRequest(raw: unknown): CaptureForm | null {
  if (!isObject(raw) || !str(raw.requirementId) || !str(raw.captureKey) || !str(raw.title) || !str(raw.question)
    || !str(raw.expectedContextVersion) || typeof raw.allowNotSure !== 'boolean' || !isObject(raw.inputSchema)) return null;
  const sensitivity = raw.sensitivity === 'FINANCIAL' || raw.sensitivity === 'SECURITY' ? raw.sensitivity : 'STANDARD';
  const request: CaptureRequest = {
    requirementId: raw.requirementId,
    captureKey: raw.captureKey,
    classification: str(raw.classification) ? raw.classification : '',
    title: raw.title,
    question: raw.question,
    helpText: str(raw.helpText) ? raw.helpText : null,
    about: isObject(raw.about) && str(raw.about.name) && raw.about.name.trim() ? { name: raw.about.name, ...(str(raw.about.detail) ? { detail: raw.about.detail } : {}), ...(str(raw.about.itemId) && raw.about.itemId ? { itemId: raw.about.itemId } : {}) } : null,
    allowNotSure: raw.allowNotSure,
    sensitivity,
    saves: raw.saves === 'NOTHING' || raw.saves === 'AFTER_REVIEW' || raw.saves === 'NOW' ? raw.saves : undefined,
    confirmationText: str(raw.confirmationText) ? raw.confirmationText : null,
    destinationLabel: str(raw.destinationLabel) ? raw.destinationLabel : null,
    expectedContextVersion: raw.expectedContextVersion,
    skippable: raw.skippable === true,
    currentAnswer: raw.currentAnswer,
  };
  const schema = raw.inputSchema;
  const answer = isObject(raw.currentAnswer) ? raw.currentAnswer : {};

  if (raw.editor !== undefined) {
    if (!validEditor(raw.editor)) return null;
    const editor = raw.editor;
    // The values entered before a submit that came back with problems, else the record as it stands (web).
    const initial = isObject(raw.currentAnswer)
      ? Object.fromEntries(Object.entries(raw.currentAnswer).map(([k, v]) => [k, str(v) ? v : '']))
      : { ...editor.original };
    const update = schema.type === 'RELATIONAL_UPDATE' && str(schema.entityId);
    return { kind: 'editor', request, editor, shape: update ? 'UPDATE' : 'PLAIN', entityId: update ? schema.entityId as string : undefined, initial };
  }

  if (schema.type === 'RELATIONAL_SELECT_CREATE') {
    if (!str(schema.selectLabel) || !str(schema.createLabel) || !arr(schema.createFields) || !schema.createFields.every(validField)
      || !arr(schema.options) || !schema.options.every(o => isObject(o) && str(o.id) && str(o.label))) return null;
    const fields = schema.createFields as CaptureField[];
    return {
      kind: 'select-create', request, selectLabel: schema.selectLabel, createLabel: schema.createLabel,
      options: schema.options as Array<{ id: string; label: string; description?: string }>, fields, initial: toFormValues(fields, answer),
    };
  }
  if (schema.type === 'RELATIONAL_UPDATE') {
    if (!str(schema.entityId) || !arr(schema.fields) || !schema.fields.every(validField) || !isObject(schema.currentValues)) return null;
    const fields = schema.fields as CaptureField[];
    return { kind: 'fields', request, shape: 'UPDATE', entityId: schema.entityId, fields, groups: [], initial: toFormValues(fields, schema.currentValues) };
  }
  if (schema.type === 'GROUP') {
    if (!arr(schema.fields) || !schema.fields.every(validField)) return null;
    const fields = schema.fields as CaptureField[];
    const groups = arr(schema.groups) && schema.groups.every(g => isObject(g) && str(g.id) && str(g.title) && arr(g.fieldKeys) && g.fieldKeys.every(str))
      ? schema.groups as Array<{ id: string; title: string; description?: string; fieldKeys: string[] }> : [];
    return { kind: 'fields', request, shape: 'GROUP', fields, groups, initial: toFormValues(fields, answer) };
  }
  if (!validSchema(schema)) return null;
  const field: CaptureField = { key: 'value', label: 'Answer', required: true, inputSchema: schema };
  // A scalar whose recorded answer is "not known" starts empty rather than pre-selecting "not sure" (web).
  const initial = answer.value === null ? {} : toFormValues([field], answer);
  return { kind: 'fields', request, shape: 'SCALAR', fields: [field], groups: [], initial };
}

// ---- Field rules ----

/** What was typed as a number. "2,400" is 2400; a comma anywhere else is not a number. */
const numberOf = (text: string) => Number(amountText(text));
/** An amount as people write it, "$1,199", without what a number does not have. */
const amountText = (raw: string) => {
  const text = raw.trim().replace(/^\$\s*/, '');
  return /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(text) ? text.replace(/,/g, '') : text;
};

/** A time the way people write one ("2:30 PM", "14:30"), as the server takes it. "2:30" alone could be either half of the day, so it isn't guessed. */
export function clockTime(raw: string): string | null {
  const text = raw.trim();
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) return text;
  const m = /^(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?m\.?$/i.exec(text);
  return m ? `${String((Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${m[2] ?? '00'}` : null;
}

/** The value as the server will receive it; `undefined` means "leave this field out". */
export function wireValue(field: CaptureField, raw: unknown): unknown {
  if (raw === null) return null;
  const type = field.inputSchema.type;
  if (NUMERIC.has(type)) {
    const text = str(raw) ? raw.trim() : num(raw) ? String(raw) : '';
    if (!text) return undefined;
    const n = numberOf(text);
    return Number.isFinite(n) ? n : undefined;
  }
  if (type === 'SHORT_TEXT' || type === 'LONG_TEXT' || type === 'TIME') {
    const text = str(raw) ? raw.trim() : '';
    return (type === 'TIME' && clockTime(text)) || text || undefined;
  }
  if (type === 'BOOLEAN') return typeof raw === 'boolean' ? raw : undefined;
  if (type === 'SINGLE_SELECT') return str(raw) && raw ? raw : undefined;
  if (SELECTS.has(type)) return arr(raw) ? raw.filter(str) : undefined;
  if (type === 'APPROXIMATE_DATE') {
    if (!isObject(raw) || !str(raw.precision)) return undefined;
    if (raw.precision === 'UNKNOWN') return { precision: 'UNKNOWN' };
    const value = str(raw.value) ? raw.value.trim() : '';
    const rangeEnd = str(raw.rangeEnd) ? raw.rangeEnd.trim() : '';
    if (!value || (raw.precision === 'RANGE' && !rangeEnd)) return undefined;
    return raw.precision === 'RANGE' ? { precision: 'RANGE', value, rangeEnd } : { precision: raw.precision, value };
  }
  return undefined;
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

/** Same shape checks as the web RecordEditor's approximate date. */
export function approxDateProblem(date: { precision?: string; value?: string; rangeEnd?: string }): string | null {
  const value = date.value?.trim() ?? '';
  const end = date.rangeEnd?.trim() ?? '';
  switch (date.precision) {
    case 'UNKNOWN': return null;
    case 'EXACT_DATE': return isDay(value) ? null : 'Enter a date as YYYY-MM-DD.';
    case 'MONTH': return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? null : 'Enter a month as YYYY-MM.';
    case 'YEAR': return /^\d{4}$/.test(value) ? null : 'Enter a four-digit year.';
    case 'RANGE': return !isDay(value) || !isDay(end) ? 'Enter both dates as YYYY-MM-DD.' : end < value ? 'The end date must be on or after the start date.' : null;
    default: return 'Choose how precise the date is.';
  }
}

/** A number of dollars: its unit says so, or its own name does ("Dues ($)"). */
export const inUSD = (field: Pick<CaptureField, 'label' | 'inputSchema'>): boolean => {
  const s = field.inputSchema;
  return NUMERIC.has(s.type) && (('currency' in s && s.currency === 'USD') || ('unit' in s && s.unit === 'USD') || (!('unit' in s && s.unit) && /\$/.test(field.label)));
};

/** What to do about a required field left empty: a list of "Required." does not say what each one wants. */
function missingAnswer(field: CaptureField): string {
  const s = field.inputSchema;
  if (s.type === 'APPROXIMATE_DATE') return 'Choose a date.';
  if (s.type === 'TIME') return 'Enter a time.';
  if (s.type === 'MONEY' || inUSD(field)) return 'Enter an amount.';
  if (NUMERIC.has(s.type)) return 'Enter a number.';
  if (s.type === 'SHORT_TEXT' || s.type === 'LONG_TEXT') return 'Fill this in.';
  return SELECTS.has(s.type) ? 'Choose at least one.' : 'Choose an answer.';
}

/** Whether a field is only waiting for its first answer, rather than holding one that is wrong. */
export const isMissing = (field: CaptureField, raw: unknown) => !!field.required && !(typeof raw === 'string' && raw.trim())
  && !(isObject(raw) && str(raw.value) && !!raw.value.trim()) && wireValue(field, raw) === undefined;

/** Why this field's value cannot be sent, or null. A missing required value says what to do. */
export function fieldProblem(field: CaptureField, raw: unknown, allowNotSure: boolean): string | null {
  const s = field.inputSchema;
  if (raw === null) {
    return allowNotSure || (s.type === 'BOOLEAN' && s.unknownLabel) ? null : field.required ? missingAnswer(field) : null;
  }
  if (NUMERIC.has(s.type) && str(raw) && raw.trim()) {
    const n = numberOf(raw);
    if (!Number.isFinite(n)) return 'Enter a number.';
    if (s.type === 'INTEGER' && !Number.isInteger(n)) return 'Enter a whole number.';
    const bounds = s as { min?: number; max?: number };
    if ((s as { unit?: string }).unit === 'year' && ((bounds.min !== undefined && n < bounds.min) || (bounds.max !== undefined && n > bounds.max))) return `Enter a year from ${bounds.min} to ${bounds.max}.`;
    if (bounds.min !== undefined && n < bounds.min) return `Enter ${bounds.min} or more.`;
    if (bounds.max !== undefined && n > bounds.max) return `Enter ${bounds.max} or less.`;
  }
  if ((s.type === 'SHORT_TEXT' || s.type === 'LONG_TEXT') && str(raw) && raw.trim().length > s.maxLength) return `Use at most ${s.maxLength} characters.`;
  if (s.type === 'TIME' && str(raw) && raw.trim() && !clockTime(raw)) return 'Enter a time with AM or PM, such as 2:30 PM.';
  if (s.type === 'APPROXIMATE_DATE' && isObject(raw)) {
    if (raw.precision === 'UNKNOWN') return allowNotSure ? null : field.required ? missingAnswer(field) : null;
    const touched = str(raw.value) && raw.value.trim();
    if (touched || field.required) {
      const problem = approxDateProblem(raw as ApproximateDate);
      if (problem) return touched ? problem : missingAnswer(field);
    }
  }
  if (SELECTS.has(s.type) && arr(raw)) {
    const max = (s as { maxItems?: number }).maxItems;
    if (max !== undefined && raw.length > max) return `Choose at most ${max}.`;
    if (field.required && raw.length === 0) return missingAnswer(field);
  }
  return field.required && wireValue(field, raw) === undefined ? missingAnswer(field) : null;
}

/** The fields whose `when` matches the current answers (compared as the server compares them). */
export function activeFields(fields: CaptureField[], values: Values): CaptureField[] {
  const byKey = new Map(fields.map(f => [f.key, f]));
  return fields.filter(field => {
    if (!field.when) return true;
    const other = byKey.get(field.when.fieldKey);
    const actual = other ? wireValue(other, values[field.when.fieldKey]) : values[field.when.fieldKey];
    return field.when.operator === 'EQUALS' ? actual === field.when.value : actual !== field.when.value;
  }).map(field => {
    const s = field.inputSchema;
    if (s.type !== 'SINGLE_SELECT') return field;
    const { options: list } = offeredOptions(s.options, undefined, key => values[key]);
    return list === s.options ? field : { ...field, inputSchema: { ...s, options: list } };
  });
}

/** Cover ends after it starts. The server refuses anything else in every form that asks for both. */
const ENDS_AFTER: Record<string, string> = { expectedEndDate: 'startDate', expiryDate: 'startDate', expiresDate: 'effectiveDate' };
const dayOf = (value: unknown): string | null => {
  const day = isObject(value) ? (value.precision === undefined || value.precision === 'EXACT_DATE' ? value.value : null) : value;
  return str(day) && isDay(day.trim()) ? day.trim() : null;
};
/** Work can start and finish on one day; cover can't. */
const SAME_DAY = new Set(['expectedEndDate']);
/** The first day an end date can be, when its form has a start. */
export function firstEndDay(key: string, valueOf: (field: string) => unknown): string | undefined {
  const start = ENDS_AFTER[key] ? dayOf(valueOf(ENDS_AFTER[key])) : null;
  return start ? new Date(Date.parse(start) + (SAME_DAY.has(key) ? 0 : 86_400_000)).toISOString().slice(0, 10) : undefined;
}
function endProblem(key: string, valueOf: (field: string) => unknown): string | null {
  const first = firstEndDay(key, valueOf);
  const end = dayOf(valueOf(key));
  if (!first || !end || end >= first) return null;
  const start = dateWords(dayOf(valueOf(ENDS_AFTER[key]))!);
  return SAME_DAY.has(key) ? `Choose ${start} or later.` : `Choose a date after ${start}.`;
}

export function formProblems(fields: CaptureField[], values: Values, allowNotSure: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of activeFields(fields, values)) {
    const s = fields.find(f => f.key === field.key)?.inputSchema;
    const problem = (s?.type === 'SINGLE_SELECT' ? offeredOptions(s.options, values[field.key], key => values[key]).problem : null) ?? fieldProblem(field, values[field.key], allowNotSure) ?? endProblem(field.key, key => values[key]);
    if (problem) out[field.key] = problem;
  }
  return out;
}

/** The details of one part of the home: any of them can be left blank. */
export const AREA_FORM = 'PROPERTY_AREA_BATCH';

/** The questions about who looks after what, when there are enough of them to answer at once. Every one offers the same people. */
export function sharedChoice(fields: CaptureField[]): { keys: string[]; options: Option[]; heading: string } | null {
  const who = fields.filter(f => f.inputSchema.type === 'SINGLE_SELECT' && ['OWNER', 'ASSOCIATION'].every(v => (f.inputSchema as { options: Option[] }).options.some(o => o.value === v)));
  if (who.length >= 4) {
    return { keys: who.map(f => f.key), options: (who[0].inputSchema as { options: Option[] }).options.filter(o => o.value !== 'UNKNOWN' && o.value !== 'NOT_APPLICABLE'), heading: 'Who handles most of it?' };
  }
  const selects = fields.filter(f => f.inputSchema.type === 'SINGLE_SELECT' && f.inputSchema.options.length >= 2 && f.inputSchema.options.length <= 5);
  if (selects.length < 5) return null;
  const sig = (f: CaptureField) => (f.inputSchema as { options: Option[] }).options.map(o => o.value).join('|');
  const firstSig = sig(selects[0]);
  const same = selects.filter(f => sig(f) === firstSig);
  if (same.length < 5) return null;
  return {
    keys: same.map(f => f.key),
    options: (same[0].inputSchema as { options: Option[] }).options.filter(o => o.value !== 'UNKNOWN' && o.value !== 'NOT_APPLICABLE'),
    heading: 'Set most areas to',
  };
}

/** The answer object the capture route takes, from the active fields only. */
export function buildAnswer(form: Extract<CaptureForm, { kind: 'fields' | 'select-create' }>, values: Values): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  for (const field of activeFields(form.fields, values)) {
    const value = wireValue(field, values[field.key]);
    if (value !== undefined) answers[field.key] = value;
  }
  if (form.kind === 'select-create') return { mode: 'CREATE', values: answers };
  if (form.shape === 'UPDATE') return { mode: 'UPDATE', entityId: form.entityId, values: answers };
  return answers;
}

/**
 * Financial and security details need an explicit tick before they are saved. A financial form that saves nothing itself asks for none: it is a
 * what-if, or a review with its own agreement comes next. The server says which (`saves`); if it doesn't, the tick is asked for.
 */
export function needsSensitiveConsent(request: CaptureRequest): boolean {
  if (request.sensitivity === 'SECURITY') return true;
  return request.sensitivity === 'FINANCIAL' && request.saves !== 'NOTHING' && request.saves !== 'AFTER_REVIEW';
}

export function saveLabelOf(request: CaptureRequest): string {
  if (request.captureKey === 'REFINANCE_SCENARIO_INPUTS') return 'Compare with my loan';
  // The form itself comes next, not the review.
  if (request.captureKey === 'CAPTURE_WARRANTY_TARGET') return 'Continue';
  if (request.captureKey === 'REPAIR_REPLACE_WHAT_IF_INPUTS') return 'See the difference';
  return request.classification === 'WORKFLOW_INPUT' ? 'Continue to review' : 'Save and update answer';
}

/** The choices of a narrowed list, with the ones that fit first; null when there is nothing to narrow by. */
export function narrowed(schema: FieldSchema, values: Values): { all: Option[]; fitting: Option[] } | null {
  if (schema.type !== 'SINGLE_SELECT') return null;
  const n: unknown = schema.narrowing;
  if (!isObject(n) || !str(n.by) || !isObject(n.suits)) return null;
  const suits = n.suits;
  const by = values[n.by];
  const all = [...schema.options, ...(options(n.older) ? n.older : [])];
  return { all, fitting: str(by) && by ? all.filter(o => { const list = suits[o.value]; return arr(list) && list.includes(by); }) : [] };
}

/** Common answers to a typed question, which may depend on another answer. */
export function suggested(schema: FieldSchema, values: Values): string[] {
  if (schema.type !== 'SHORT_TEXT') return [];
  const by: unknown = schema.suggestionsBy;
  const answer = isObject(by) && str(by.field) ? values[by.field] : undefined;
  const list = isObject(by) && isObject(by.values) && str(answer) ? by.values[answer] : schema.suggestions;
  return arr(list) ? list.filter(str) : [];
}

/** The form after one of a field's common answers is chosen: what goes with it comes too, over nothing but a blank or what another choice brought. */
export function withSuggestion(field: CaptureField, value: unknown, values: Values): Values {
  const next = { ...values, [field.key]: value } as Values;
  const s = field.inputSchema;
  const all: unknown = s.type === 'SHORT_TEXT' ? s.suggestionFills : undefined;
  // Typing is left alone; only choosing one of the answers brings or takes anything.
  if (!isObject(all) || !str(value) || !suggested(s, values).includes(value)) return next;
  const brought = (key: string, held: unknown) => Object.values(all).some(list => arr(list) && list.some(f => isObject(f) && f.field === key && f.value === held));
  // Another choice's figures go even when this one has none of its own.
  for (const list of Object.values(all)) for (const f of arr(list) ? list : []) if (isObject(f) && str(f.field) && brought(f.field, next[f.field])) next[f.field] = '';
  for (const f of arr(all[value]) ? all[value] : []) if (isObject(f) && str(f.field) && str(f.value) && !next[f.field]) next[f.field] = f.value;
  return next;
}

/** Which step of how many a longer form is, when it is known that a review follows it. */
export function stepOf(form: CaptureForm): { at: number; of: number } | null {
  const { request } = form;
  if (request.captureKey === 'CAPTURE_WARRANTY_TARGET') return { at: 1, of: 3 };
  if (form.kind === 'editor') {
    const label = form.editor.saveLabel ?? 'Continue to review';
    // A material's type is asked before the rest of it.
    if (request.captureKey === 'MATERIAL_SPEC_INPUTS') return { at: label === 'Continue' ? 1 : 2, of: 3 };
    return /\breview\b/i.test(label) ? { at: 1, of: 2 } : null;
  }
  return /\breview\b/i.test(form.kind === 'select-create' ? '' : saveLabelOf(request)) ? { at: 1, of: 2 } : null;
}

/** "Record warranty for Dishwasher" under a line that already says Dishwasher is "Record warranty". */
export function titleWithout(title: string, name: string): string {
  const at = title.indexOf(name);
  if (at < 0) return title;
  const before = title.slice(0, at).replace(/\s+(?:for|of|to|on)\s+$/i, ' ').trimEnd();
  const rest = `${before}${title.slice(at + name.length)}`.replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(rest)) return title;
  return /^\p{L}+$/u.test(rest) ? `${rest} details` : rest;
}

// ---- Record editor (web RecordEditor) ----

export function normalizeEditorValue(field: EditorField, raw: string): string {
  const text = raw.trim();
  if (field.kind === 'APPROX_DATE') return text.split('|').map(p => p.trim()).filter(Boolean).length >= 2 ? text : '';
  if (field.kind === 'MONEY') {
    const amount = amountText(text);
    return /^\d{1,8}(?:\.\d{1,2})?$/.test(amount) ? Number(amount).toFixed(2) : text;
  }
  return text;
}

/** `PRECISION|value|rangeEnd` as the editor stores an approximate date. */
export const approxParts = (text: string): ApproximateDate => {
  const [precision = 'EXACT_DATE', value = '', rangeEnd = ''] = text.split('|');
  return { precision: (DATE_PRECISIONS.some(p => p.value === precision) ? precision : 'EXACT_DATE') as DatePrecision, value, rangeEnd };
};
export const approxText = (d: ApproximateDate) => d.precision === 'RANGE' ? `RANGE|${d.value ?? ''}|${d.rangeEnd ?? ''}` : `${d.precision}|${d.value ?? ''}`;

export function editorFieldProblem(field: EditorField, value: string): string | null {
  if (!value) return field.required ? `${field.label} is required.` : null;
  if (field.kind === 'APPROX_DATE') return approxDateProblem(approxParts(value));
  if (field.kind === 'DATE') return isDay(value) ? null : 'Enter a date as YYYY-MM-DD.';
  if (field.kind === 'MONEY') return /^\d{1,8}(?:\.\d{2})$/.test(value) ? null : 'Enter an amount in dollars, such as 850 or 850.50.';
  if (field.kind === 'SELECT') return (field.options ?? []).some(o => o.value === value) ? null : 'Choose an option.';
  return field.maxLength !== undefined && value.length > field.maxLength ? `Use at most ${field.maxLength} characters.` : null;
}

export interface EditorState {
  shown: Set<string>;
  normalized: Record<string, string>;
  changed: Set<string>;
  problems: Record<string, string>;
  adding: boolean;
}

export function editorState(form: Extract<CaptureForm, { kind: 'editor' }>, values: Record<string, string>): EditorState {
  const { editor } = form;
  const raw = Object.fromEntries(editor.fields.map(f => [f.key, normalizeEditorValue(f, values[f.key] ?? '')]));
  const shown = new Set(editor.fields.filter(f => !f.visibleWhen || f.visibleWhen.in.includes(raw[f.visibleWhen.field] ?? '')).map(f => f.key));
  const normalized = Object.fromEntries(editor.fields.map(f => [f.key, shown.has(f.key) ? raw[f.key] : '']));
  const changed = new Set(editor.fields.filter(f => normalized[f.key] !== (editor.original[f.key] ?? '')).map(f => f.key));
  const problems: Record<string, string> = {};
  for (const f of editor.fields) {
    if (!shown.has(f.key)) continue;
    const p = offeredOptions(f.options ?? [], normalized[f.key], key => normalized[key]).problem ?? editorFieldProblem(f, normalized[f.key])
      ?? (f.requiredWith && !normalized[f.key] && normalized[f.requiredWith.field] ? f.requiredWith.message : null) ?? endProblem(f.key, key => normalized[key]);
    if (p) problems[f.key] = p;
  }
  const adding = (editor.mode ?? (form.request.captureKey === 'HOA_ASSOCIATION' && !editor.original.name ? 'add' : 'edit')) === 'add';
  return { shown, normalized, changed, problems, adding };
}

export function editorAnswer(form: Extract<CaptureForm, { kind: 'editor' }>, normalized: Record<string, string>): Record<string, unknown> {
  return form.shape === 'UPDATE' ? { mode: 'UPDATE', entityId: form.entityId, values: normalized } : normalized;
}

/** The capture route body. `idempotencyKey` is added by the conversation (it equals the operation ID). */
export function captureBody(request: CaptureRequest, answer: Record<string, unknown>, sensitiveDataConfirmed?: boolean): Record<string, unknown> {
  return {
    requirementId: request.requirementId,
    captureKey: request.captureKey,
    expectedContextVersion: request.expectedContextVersion,
    answer,
    ...(sensitiveDataConfirmed !== undefined ? { sensitiveDataConfirmed } : {}),
  };
}
