import { ApiError } from '../api/errors';
import { UploadForm } from '../api/multipart';
import type { Endpoints, IntakeStep, RecoveryEnvelope } from '../api/endpoints';
import type { AskIntakeCandidate, AskIntakeView, MobileOperationStatus } from '../ask/contracts';
import { appendFile } from '../media/formFile';
import type { PreparedUpload } from '../media/prepareUpload';

/**
 * The file intake (web components/ask/intake). The server owns every state and returns the whole view after each
 * step; this module only sends the steps through the Phase 0A recovery ledger (`recoverAsk('intake')`):
 *  - an upload reserves its record under the operation ID, so a lost response is looked up and the file is opened
 *    where it was saved, never uploaded twice;
 *  - every later step names the revision of the view the person reviewed, read with it (`bindView`: the revision
 *    first, then the view), so a step on a file changed since, on any device, is refused (409 ASK_MOBILE_CONFLICT)
 *    and the fresh view is shown for a new review;
 *  - one operation ID per intent, reused for every lookup. Nothing is sent again on its own: an outcome a lookup
 *    cannot establish is shown as unresolved, and only the person's retry resends it, under the same ID and revision.
 * Nothing reaches the home except "Add to my home" (`promote`) and "Add to inventory" (`label/confirm`).
 */
type IntakeApi = Endpoints['intake'];
type OperationApi = Pick<Endpoints['ask'], 'operation'>;

export interface StepInput {
  propertyId: string;
  recordId: string;
  step: IntakeStep;
  body: Record<string, unknown>;
  operationId: string;
  /** The revision of the view as reviewed (bound when it was read), reused by every attempt at this intent. */
  expectedRevision: string;
}

export interface UploadInput {
  propertyId: string;
  file: PreparedUpload;
  sensitivity: string;
  /** Left out, everyone in the household can open it. */
  visibility?: string;
  operationId: string;
}

/** `revision` is set when the view was read with its revision; otherwise it is bound before the next step. */
export type IntakeOutcome =
  | { kind: 'view'; view: AskIntakeView; notice?: string; /** The same file was kept before: nothing was added or changed. */ existing?: true; revision?: string }
  /** The file changed since it was shown (another device). Nothing was done; show the fresh view. */
  | { kind: 'changed'; view: AskIntakeView | null; revision?: string }
  /** Not known yet whether it happened. Check again under the same operation; never resend under a new ID. */
  | { kind: 'pending' }
  /** The outcome could not be established (no record of it, or reported unknown). Only the person may try again. */
  | { kind: 'unresolved' }
  | { kind: 'failed'; message: string; view?: AskIntakeView | null; revision?: string }
  /** The file or its home is no longer available to this person. */
  | { kind: 'gone' };

// Our own sentence for each known failure (web intakePresentation.FAILURE_COPY), worded for the app.
export const FAILURE_COPY: Record<string, string> = {
  PROPERTY_RECORD_DUPLICATE_CONTENT: 'This exact file is already in your Home Records.',
  ASK_INTAKE_TYPE_UNSUPPORTED: 'Choose a PDF or a photo.',
  ASK_INTAKE_TOO_LARGE: 'That file is larger than 10 MB.',
  ASK_INTAKE_DISCLOSURE_NOT_ACKNOWLEDGED: 'Confirm that this file may be sent to an AI service to be read.',
  ASK_INTAKE_INSPECTION_DETAILS_INVALID: 'Choose the report type and the date the inspection happened.',
  ASK_INTAKE_ALREADY_USED: 'Something was already created from this file. Remove it from your Home Records instead.',
  PROPERTY_RECORD_EXTRACTION_UNREADABLE: 'This file could not be read automatically. You can choose what it is, or keep it without reading.',
  ASK_INTAKE_MALWARE_DETECTED: 'This file was blocked because it may be harmful. It was not added.',
  ASK_INTAKE_SCAN_UNAVAILABLE: 'The file could not be checked for malware right now, so it was not added. Try again in a moment.',
  PDF_UNREADABLE: 'This PDF has no text Cozy can read, as happens with photos or scans of a report. Your file is saved; to have it read, add the PDF the inspector sent.',
  INSPECTION_NO_ACCEPTED_FINDINGS: 'Accept at least one finding first.',
  ASK_INTAKE_FINDING_NOT_EDITABLE: 'A finding can be accepted or rejected here. You can edit it after it is added.',
  ASK_INTAKE_NOT_FOUND: 'That file could not be found. It may have been removed.',
  AI_CIRCUIT_OPEN: 'Cozy can’t read files right now. Your file is saved; try reading it again later, or keep it without reading.',
  AI_UPSTREAM_ERROR: 'Cozy can’t read files right now. Your file is saved; try reading it again later, or keep it without reading.',
  AI_TIMEOUT: 'Reading this file took too long. Your file is saved; try again, or keep it without reading.',
  AI_RATE_LIMITED: 'Too many files are being read right now. Your file is saved; try again in a minute.',
  PROPERTY_RECORD_STORAGE_UNAVAILABLE: 'Your file could not be stored right now, so nothing was saved. Try again in a little while.',
};

const ACCESS_LOST = new Set(['ASK_PROPERTY_NOT_FOUND', 'ASK_PERMISSION_REQUIRED', 'ASK_MOBILE_NOT_FOUND', 'ASK_INTAKE_NOT_FOUND']);

/** A known code's sentence; the server's own only for a request the person can fix; otherwise the step's default (web parity). */
export function failureMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.code && FAILURE_COPY[error.code]) return FAILURE_COPY[error.code];
  const fixable = typeof error.status === 'number' && error.status >= 400 && error.status < 500 && error.status !== 401;
  return fixable && error.message && !/^Request failed/.test(error.message) ? error.message : fallback;
}

/** Our own server answered with a failure it names, so the outcome is known: a file that couldn’t be stored, checked or read. */
const answered = (error: ApiError) => !error.isNetwork && !!error.code && error.code in FAILURE_COPY;
/** Reading only proposes details and adds nothing to the home, so a read that failed can simply be started again. */
const isRead = (input: StepInput) => input.step.path === 'analyze';
const uncertain = (error: ApiError) => error.isNetwork || (typeof error.status === 'number' && error.status >= 500);
const isStatus = (data: unknown): data is MobileOperationStatus =>
  typeof data === 'object' && data !== null && 'operationId' in data && 'state' in data && !('recordId' in data);
export const isView = (data: unknown): data is AskIntakeView =>
  typeof data === 'object' && data !== null && typeof (data as AskIntakeView).recordId === 'string' && typeof (data as AskIntakeView).state === 'string';
const lost = (error: unknown) => error instanceof ApiError && (error.status === 404 || ACCESS_LOST.has(error.code ?? ''));

export interface BoundView { view: AskIntakeView; revision: string }

/**
 * Read a kept file's view together with the revision the next step must name. The revision is read first, so an
 * edit landing between the reads makes the next step conflict rather than pass on a view the person did not see.
 */
export async function bindView(api: IntakeApi, propertyId: string, recordId: string): Promise<BoundView> {
  const revision = await api.revision(recordId);
  const view = await api.view(propertyId, recordId);
  if (!isView(view)) throw new ApiError('Unexpected response.', 500);
  return { view, revision };
}

async function reload(api: IntakeApi, propertyId: string, recordId: string): Promise<BoundView | 'gone' | null> {
  try { return await bindView(api, propertyId, recordId); } catch (error) { return lost(error) ? 'gone' : null; }
}

/** Give an outcome's view its revision. A failed read leaves it unbound; the next step binds it first. */
export async function bindIntakeOutcome(api: IntakeApi, propertyId: string, outcome: IntakeOutcome): Promise<IntakeOutcome> {
  if (outcome.kind !== 'view' && outcome.kind !== 'changed' && outcome.kind !== 'failed') return outcome;
  if (!outcome.view || outcome.revision) return outcome;
  const bound = await bindView(api, propertyId, outcome.view.recordId).catch(() => null);
  return bound ? { ...outcome, view: bound.view, revision: bound.revision } : outcome;
}

// ---- Upload ----

function uploadForm(input: UploadInput): UploadForm {
  const form = new UploadForm();
  form.append('sensitivity', input.sensitivity);
  if (input.visibility) form.append('visibility', input.visibility);
  form.append('mobileRecovery', JSON.stringify({ version: 1, operationId: input.operationId } satisfies RecoveryEnvelope));
  appendFile(form, input.file);
  return form;
}

/**
 * Keep a file in Home Records. The same prepared bytes go out on every attempt (the ledger fingerprints the file),
 * so a resend after a lost response is recognised as the same upload.
 */
export async function uploadIntake(api: IntakeApi & OperationApi, input: UploadInput): Promise<IntakeOutcome> {
  try {
    const { status, data } = await api.upload(input.propertyId, uploadForm(input));
    if (status === 202 && isStatus(data)) return resolveUpload(api, input, data);
    if (isView(data)) return { kind: 'view', view: data };
    return { kind: 'pending' };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    // The same file again is the one already kept: open it where it was left instead of a dead end (web parity).
    const recordId = (error.payload as { error?: { details?: { recordId?: unknown } } } | null)?.error?.details?.recordId;
    if (error.code === 'PROPERTY_RECORD_DUPLICATE_CONTENT' && typeof recordId === 'string') {
      const view = await reload(api, input.propertyId, recordId);
      if (view && view !== 'gone') return { kind: 'view', view: view.view, revision: view.revision, existing: true, notice: 'This file is already in your Home Records, so Cozy picked it up where you left off.' };
    }
    if (uncertain(error) && !answered(error)) return checkUpload(api, input);
    if (lost(error)) return { kind: 'gone' };
    return { kind: 'failed', message: failureMessage(error, 'The file could not be added. Try again.') };
  }
}

/** Look up an upload whose response was lost. Finding no record of it is unresolved, never a second upload. */
export async function checkUpload(api: IntakeApi & OperationApi, input: UploadInput): Promise<IntakeOutcome> {
  let status: MobileOperationStatus;
  try {
    status = await api.operation(input.operationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'unresolved' };
    return { kind: 'pending' };
  }
  return resolveUpload(api, input, status);
}

async function resolveUpload(api: IntakeApi, input: UploadInput, status: MobileOperationStatus): Promise<IntakeOutcome> {
  if (status.state === 'ACCEPTED' && status.resourceId) {
    const view = await reload(api, input.propertyId, status.resourceId);
    if (view === 'gone') return { kind: 'gone' };
    return view ? { kind: 'view', view: view.view, revision: view.revision } : { kind: 'pending' };
  }
  if (status.state === 'REJECTED') return { kind: 'failed', message: 'The file could not be added. Nothing was saved.' };
  if (status.state === 'UNKNOWN') {
    // The server never runs this request again, so sending it again would change nothing. The same file added again opens the kept one.
    const view = status.resourceId ? await reload(api, input.propertyId, status.resourceId) : null;
    if (view && view !== 'gone') return { kind: 'view', view: view.view, revision: view.revision };
    return { kind: 'failed', message: 'Something went wrong while adding the file. Add it again: if it was saved, Cozy opens the saved one.' };
  }
  return { kind: 'pending' };
}

/** The person chose to try again after an unresolved upload: the same operation ID and the same prepared bytes. */
export function resendUpload(api: IntakeApi & OperationApi, input: UploadInput): Promise<IntakeOutcome> {
  return uploadIntake(api, input);
}

// ---- Steps on a kept file ----

const STEP_FALLBACK: Record<string, string> = {
  analyze: 'The file could not be read just now. Your file is saved; try again, or keep it without reading.',
  promote: 'It could not be added. Nothing was changed.',
  'label/confirm': 'It could not be added. Nothing was changed.',
  discard: 'The file could not be removed. Try again.',
  label: 'The label details could not be saved. Try again.',
};
const fallbackFor = (step: IntakeStep) => STEP_FALLBACK[step.path] ?? 'That could not be saved. Try again.';

export function runIntakeStep(api: IntakeApi & OperationApi, input: StepInput): Promise<IntakeOutcome> {
  return attemptStep(api, input);
}

/** The person chose to try again after an unresolved step: the same operation ID, body and reviewed revision. */
export function resendStep(api: IntakeApi & OperationApi, input: StepInput): Promise<IntakeOutcome> {
  return attemptStep(api, input);
}

async function attemptStep(api: IntakeApi & OperationApi, input: StepInput): Promise<IntakeOutcome> {
  try {
    const { status, data } = await api.step(input.propertyId, input.recordId, input.step, input.body, {
      version: 1, operationId: input.operationId, expectedRevision: input.expectedRevision,
    });
    if (status === 202 && isStatus(data)) return resolveStep(api, input, data);
    if (isView(data)) return { kind: 'view', view: data };
    return reloadAs(api, input, 'view');
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === 'ASK_MOBILE_CONFLICT') return reloadAs(api, input, 'changed');
    if (uncertain(error) && !(isRead(input) && answered(error))) return checkStep(api, input);
    if (lost(error)) return { kind: 'gone' };
    const fresh = await reload(api, input.propertyId, input.recordId);
    if (fresh === 'gone') return { kind: 'gone' };
    return { kind: 'failed', message: failureMessage(error, fallbackFor(input.step)), view: fresh?.view ?? null, revision: fresh?.revision };
  }
}

/** Look up a step whose response was lost. Finding no record of it is unresolved, never a resend. */
export async function checkStep(api: IntakeApi & OperationApi, input: StepInput): Promise<IntakeOutcome> {
  let status: MobileOperationStatus;
  try {
    status = await api.operation(input.operationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'unresolved' };
    return { kind: 'pending' };
  }
  return resolveStep(api, input, status);
}

async function resolveStep(api: IntakeApi, input: StepInput, status: MobileOperationStatus): Promise<IntakeOutcome> {
  if (status.state === 'ACCEPTED') return reloadAs(api, input, 'view');
  if (status.state === 'REJECTED' || (status.state === 'UNKNOWN' && isRead(input))) {
    const fresh = await reload(api, input.propertyId, input.recordId);
    if (fresh === 'gone') return { kind: 'gone' };
    return { kind: 'failed', message: fallbackFor(input.step), view: fresh?.view ?? null, revision: fresh?.revision };
  }
  if (status.state === 'UNKNOWN') return { kind: 'unresolved' };
  return { kind: 'pending' };
}

async function reloadAs(api: IntakeApi, input: StepInput, kind: 'view' | 'changed'): Promise<IntakeOutcome> {
  const view = await reload(api, input.propertyId, input.recordId);
  if (view === 'gone') return { kind: 'gone' };
  if (kind === 'changed') return { kind: 'changed', view: view?.view ?? null, revision: view?.revision };
  return view ? { kind: 'view', view: view.view, revision: view.revision } : { kind: 'pending' };
}

// ---- Presentation rules (web intakePresentation) ----

export const VISIBILITY_CHOICES = [
  { value: 'HOUSEHOLD', label: 'Everyone in the household', hint: 'All members of this home can open it.' },
  { value: 'OWNER_ONLY', label: 'Only owners', hint: 'Other members can’t open the file. Anything you add from it, such as a warranty, is still shared with the household.' },
];

/** Who can open a kept file, from the record itself. Null when the server did not say: nothing is assumed. */
export const audienceOf = (visibility: string | null | undefined): string | null =>
  VISIBILITY_CHOICES.find(c => c.value === visibility)?.label ?? (visibility === 'RECIPIENT_SELECTED' ? 'Chosen people' : null);

/** The name this app gives a PDF it makes from photos (media/pages). */
const MADE_FROM_PHOTOS = /^Scan \d{4}-\d{2}-\d{2}\.pdf$/;
/** A report in photos: its words cannot be read yet, as a photo or as the PDF made from several. Other scanned PDFs are only found out when they are read. */
export const reportInPhotos = (mimeType: string, fileName: string) => mimeType !== 'application/pdf' || MADE_FROM_PHOTOS.test(fileName);
export const REPORT_IN_PHOTOS = 'Cozy can’t read photos of an inspection report yet. Your photos stay saved here; to have the findings read, add the PDF the inspector sent.';

export const REPORT_TYPE_LABELS: Record<string, string> = {
  GENERAL: 'General home inspection', ROOF: 'Roof', HVAC: 'Heating and cooling', SEWER: 'Sewer line', ELECTRICAL: 'Electrical', FOUNDATION: 'Foundation',
  PRE_PURCHASE: 'Before buying', PRE_LISTING: 'Before selling', ANNUAL: 'Annual check', OTHER: 'Other',
};

export const RECOMMENDATION_LABELS: Record<string, string> = {
  MONITOR: 'Keep an eye on it', REPAIR: 'Repair', REPLACE: 'Replace', FURTHER_EVALUATION: 'Have it evaluated further', SAFETY_IMMEDIATE: 'Act on this right away',
};

export function confidenceLabel(confidence: number): { text: string; low: boolean } {
  return { text: `${Math.round(Math.max(0, Math.min(1, confidence)) * 100)}% sure`, low: confidence < 0.5 };
}

export function statusLabel(candidate: AskIntakeCandidate): string {
  switch (candidate.reviewStatus) {
    case 'CONFIRMED': return 'Accepted';
    case 'CORRECTED': return 'Edited';
    case 'REJECTED': return 'Rejected';
    default: return 'Not decided yet';
  }
}

/** Every required detail has a usable value (an inspection needs one accepted finding). Optional ones can stay undecided. */
export function canAddToHome(view: AskIntakeView): boolean {
  if (view.kind === 'INSPECTION_REPORT') return view.candidates.some(c => c.reviewStatus === 'CONFIRMED');
  return view.candidates.length > 0 && view.missingRequired.length === 0
    && view.candidates.filter(c => c.required).every(c => c.reviewStatus !== 'PENDING');
}

export function kindLabel(kind: AskIntakeView['kind']): string {
  switch (kind) {
    case 'WARRANTY': return 'a warranty';
    case 'RECEIPT': return 'a receipt or invoice';
    case 'INSURANCE_POLICY': return 'an insurance policy';
    case 'APPLIANCE_LABEL': return 'an appliance label';
    case 'INSPECTION_REPORT': return 'an inspection report';
    default: return 'a file';
  }
}

export const RESULT_DONE: Record<NonNullable<AskIntakeView['result']>['entityType'], { done: string; question: string }> = {
  WARRANTY: { done: 'Warranty added to your home.', question: 'Show my warranties' },
  EXPENSE: { done: 'Expense added to your home.', question: 'Show my home documents' },
  INSURANCE_POLICY: { done: 'Insurance policy added to your home.', question: 'Review my coverage' },
  INVENTORY_ITEM: { done: 'Item added to your inventory.', question: 'Show my home inventory' },
};

/** What to ask next about what was just added, in the same conversation (web intakeResultQuestion). */
export function resultQuestion(view: AskIntakeView): string | null {
  if (view.result) return RESULT_DONE[view.result.entityType].question;
  if (view.inspection) return 'Show me my inspection reports.';
  return null;
}

export const ORIGINAL_QUESTION = 'Show my home documents';

export function formatCostRange(range: { low: number | null; high: number | null }): string | null {
  const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
  if (range.low !== null && range.high !== null) return `${dollars(range.low)} to ${dollars(range.high)}`;
  const only = range.low ?? range.high;
  return only !== null ? dollars(only) : null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}
