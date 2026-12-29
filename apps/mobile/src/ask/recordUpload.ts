import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import type { PreparedUpload } from '../media/prepareUpload';

/**
 * Uploads from a capture form's document picker (`DOCUMENT_MULTI_SELECT` with `allowUpload` and
 * `uploadTarget: 'HOME_RECORDS'`; web AttachEvidenceControl → uploadRecordForWorkflow). The file is kept at once as
 * a household-visible Home Record and its ID is added to the field's answer; nothing else happens until the form is sent.
 *
 * Home Records refuses a file whose bytes are already kept and names that record
 * (`PROPERTY_RECORD_DUPLICATE_CONTENT` → `details.recordId`), so the same prepared bytes sent again can never make a
 * second record. That makes one resend after a lost response safe without the Ask recovery ledger, which this
 * route does not use.
 */
export interface UploadRecordConfig {
  description?: string;
  notice?: string;
  recordType?: string;
  sensitivity?: string;
  recordTypeFrom?: { fieldKey: string; byValue: Record<string, string> };
}

export interface UploadPlan {
  label: string;
  notice: string | null;
  description: string;
  recordType: string | null;
  sensitivity: string;
  /** Why the button is off, when it is (the record type depends on an answer not given yet, or the field is full). */
  blockedReason: string | null;
}

type DocumentSchema = { allowUpload?: boolean; uploadTarget?: string; uploadLabel?: string; uploadRecord?: UploadRecordConfig; maxItems?: number };

/** What the upload control shows and sends, or null when this field offers no upload the app can make. */
export function uploadPlan(schema: DocumentSchema, fieldLabel: string, values: Record<string, unknown>, selectedCount: number): UploadPlan | null {
  // Every server field that allows uploads stores them in Home Records; any other target is not offered.
  if (!schema.allowUpload || schema.uploadTarget !== 'HOME_RECORDS') return null;
  const config = schema.uploadRecord;
  let recordType: string | null = config?.recordType ?? 'OTHER';
  let blockedReason: string | null = null;
  if (config?.recordTypeFrom) {
    const chosen = values[config.recordTypeFrom.fieldKey];
    recordType = typeof chosen === 'string' ? config.recordTypeFrom.byValue[chosen] ?? null : null;
    if (!recordType) blockedReason = 'Choose what the document is first, then upload.';
  }
  const max = schema.maxItems;
  // A full field with room for one is replaced by the upload; with room for several, one must be unselected first.
  if (!blockedReason && max !== undefined && max > 1 && selectedCount >= max) blockedReason = `You can choose up to ${max}. Unselect one to add another.`;
  return {
    label: schema.uploadLabel ?? 'Upload document',
    notice: config?.notice ?? null,
    description: (config?.description ?? `Project document: ${fieldLabel}`).slice(0, 2000),
    recordType,
    sensitivity: config?.sensitivity ?? 'STANDARD',
    blockedReason,
  };
}

/** The field's answer after an upload: the new record is selected (it replaces the choice when only one is allowed). */
export function withUploaded(current: string[], recordId: string, maxItems?: number): string[] {
  if (maxItems === 1) return [recordId];
  const next = [...current.filter(id => id !== recordId), recordId];
  return maxItems === undefined ? next : next.slice(-maxItems);
}

export type RecordUploadOutcome = { kind: 'saved'; recordId: string; existing: boolean } | { kind: 'failed'; message: string };

const COPY: Record<string, string> = {
  PROPERTY_RECORD_STORAGE_UNAVAILABLE: 'Your file could not be stored right now, so nothing was saved. Try again in a little while.',
  ASK_INTAKE_MALWARE_DETECTED: 'This file was blocked because it may be harmful. It was not added.',
  ASK_INTAKE_SCAN_UNAVAILABLE: 'The file could not be checked for malware right now, so it was not added. Try again in a moment.',
};

function form(file: PreparedUpload, plan: UploadPlan & { recordType: string }): FormData {
  const data = new FormData();
  // React Native's FormData accepts a { uri, name, type } file descriptor.
  data.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob);
  data.append('title', file.name.slice(0, 240));
  data.append('description', plan.description);
  data.append('recordType', plan.recordType);
  data.append('sensitivity', plan.sensitivity);
  data.append('visibility', 'HOUSEHOLD');
  return data;
}

const duplicateOf = (error: ApiError): string | null => {
  const id = (error.payload as { error?: { details?: { recordId?: unknown } } } | null)?.error?.details?.recordId;
  return error.code === 'PROPERTY_RECORD_DUPLICATE_CONTENT' && typeof id === 'string' ? id : null;
};
const uncertain = (error: ApiError) => error.isNetwork || (typeof error.status === 'number' && error.status >= 500);

export async function uploadRecord(api: Pick<Endpoints['homeRecords'], 'create'>, propertyId: string, file: PreparedUpload, plan: UploadPlan): Promise<RecordUploadOutcome> {
  if (!plan.recordType || plan.blockedReason) return { kind: 'failed', message: plan.blockedReason ?? 'Choose what the document is first, then upload.' };
  const ready = { ...plan, recordType: plan.recordType };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { data } = await api.create(propertyId, form(file, ready));
      return { kind: 'saved', recordId: data.record.id, existing: attempt > 0 };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const existing = duplicateOf(error);
      // On a resend this is our own first attempt arriving after all; either way the file is kept exactly once.
      if (existing) return { kind: 'saved', recordId: existing, existing: true };
      if (uncertain(error) && attempt === 0) continue;
      if (uncertain(error)) return { kind: 'failed', message: 'We couldn’t confirm the upload. Try again: the same file is never kept twice.' };
      if (error.code && COPY[error.code]) return { kind: 'failed', message: COPY[error.code] };
      const fixable = typeof error.status === 'number' && error.status >= 400 && error.status < 500 && error.status !== 401;
      return { kind: 'failed', message: fixable && error.message && !/^Request failed/.test(error.message) ? error.message : 'The file could not be uploaded. Try again.' };
    }
  }
  return { kind: 'failed', message: 'The file could not be uploaded. Try again.' };
}
