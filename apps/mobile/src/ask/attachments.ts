import { ApiError } from '../api/errors';
import type { Endpoints, RecoveryEnvelope } from '../api/endpoints';
import type { PreparedUpload } from '../media/prepareUpload';
import type { MobileOperationStatus } from './contracts';

/**
 * A file shared with one conversation (POST /api/ask/attachments through `recoverAsk('attachment')`). The upload
 * reserves its attachment under the operation ID, so a lost or 202 response is settled by looking the operation up
 * and reading the conversation's own attachment list, never by uploading again on its own. When the outcome cannot
 * be established the person is told and decides; their retry sends the same operation ID and the same bytes.
 */
export interface AttachedFile { id: string; name: string }

export interface AttachInput {
  operationId: string;
  sessionId: string;
  propertyId: string;
  /** Kept until the outcome is known, so a retry sends exactly the same file. */
  file: PreparedUpload;
}

export type AttachOutcome =
  | { kind: 'attached'; file: AttachedFile }
  /** Not known yet. Check again under the same operation. */
  | { kind: 'pending' }
  /** No record of it, or reported unknown: only the person may try again (same ID, same file). */
  | { kind: 'unresolved' }
  | { kind: 'failed'; message: string; code?: string; correlationId?: string | null };

/** The states in which the backend still reads a file for this conversation's messages. */
export const LIVE_ATTACHMENT = new Set(['UPLOADING', 'READY', 'ANALYZING', 'ANALYZED']);

type AskApi = Pick<Endpoints['ask'], 'uploadAttachment' | 'operation' | 'attachments'>;

const uncertain = (error: ApiError) => error.isNetwork || (typeof error.status === 'number' && error.status >= 500);
const isStatus = (data: unknown): data is MobileOperationStatus =>
  typeof data === 'object' && data !== null && 'operationId' in data && 'state' in data;

export function attachmentForm(input: AttachInput): FormData {
  const form = new FormData();
  form.append('scopeKind', 'PROPERTY');
  form.append('scopeId', input.propertyId);
  form.append('sessionId', input.sessionId);
  form.append('mobileRecovery', JSON.stringify({ version: 1, operationId: input.operationId } satisfies RecoveryEnvelope));
  // React Native's FormData accepts a { uri, name, type } file descriptor.
  form.append('file', { uri: input.file.uri, name: input.file.name, type: input.file.mimeType } as unknown as Blob);
  return form;
}

export async function uploadAttachment(api: AskApi, input: AttachInput): Promise<AttachOutcome> {
  try {
    const { status, data } = await api.uploadAttachment(attachmentForm(input));
    if (status === 202 && isStatus(data)) return resolveAttachment(api, input, data);
    const id = (data as { id?: unknown } | null)?.id;
    if (typeof id === 'string') return { kind: 'attached', file: { id, name: input.file.name } };
    // A success without the attachment: settle it from the ledger and the conversation's list.
    return checkAttachment(api, input);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (uncertain(error)) return checkAttachment(api, input);
    return { kind: 'failed', message: error.message || 'That file could not be shared.', code: error.code ?? String(error.status), correlationId: error.correlationId };
  }
}

/** Look up an upload whose response was lost or deferred. Finding no record of it is unresolved, never a resend. */
export async function checkAttachment(api: AskApi, input: AttachInput): Promise<AttachOutcome> {
  let status: MobileOperationStatus;
  try {
    status = await api.operation(input.operationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'unresolved' };
    return { kind: 'pending' };
  }
  return resolveAttachment(api, input, status);
}

async function resolveAttachment(api: AskApi, input: AttachInput, status: MobileOperationStatus): Promise<AttachOutcome> {
  if (status.state === 'REJECTED') return { kind: 'failed', message: 'That file could not be shared. Nothing was saved.' };
  if (status.state === 'UNKNOWN') return { kind: 'unresolved' };
  if (status.state !== 'ACCEPTED' || !status.resourceId) return { kind: 'pending' };
  // What the conversation uses is its own attachment list, not the receipt.
  const list = await api.attachments(input.sessionId).catch(() => null);
  if (!list) return { kind: 'pending' };
  const found = list.attachments.find(file => file.id === status.resourceId);
  if (found && LIVE_ATTACHMENT.has(found.state)) return { kind: 'attached', file: { id: found.id, name: found.fileName } };
  return { kind: 'failed', message: 'That file was received but is no longer in use in this conversation.' };
}
