import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import type { MobileOperationStatus } from '../ask/contracts';
import type { PendingOperation } from './pendingOperations';

/**
 * What became of an operation left behind when the app closed, or when its screen went away, before the outcome was
 * known. Read-only: it looks each one up and never sends anything again. The device keeps no body to resend, so an
 * outcome that cannot be established sends the person to the current state, where they decide.
 */
export interface RecoveryNotice {
  operationId: string;
  tone: 'done' | 'failed' | 'unresolved';
  message: string;
  /** Where the current state can be seen. */
  open: { kind: 'conversation'; sessionId: string; files?: true } | { kind: 'file'; recordId: string } | { kind: 'documents' } | null;
}

type Api = { ask: Pick<Endpoints['ask'], 'operation'> };

const MESSAGES: Record<PendingOperation['kind'], Record<RecoveryNotice['tone'], string>> = {
  action: {
    done: 'A change you sent earlier went through.',
    failed: 'A change you sent earlier couldn’t be completed. Nothing was changed.',
    unresolved: 'We couldn’t confirm whether a change you sent earlier went through. Open the conversation to see where it stands before trying again.',
  },
  step: {
    done: 'A step on a file you were adding went through.',
    failed: 'A step on a file you were adding couldn’t be completed. Your file is still saved.',
    unresolved: 'We couldn’t confirm whether a step on a file you were adding went through. Open the file to see where it stands before trying again.',
  },
  upload: {
    done: 'A file you added earlier was saved to your Home Records.',
    failed: 'A file you added earlier couldn’t be saved. Add it again if you still need it.',
    unresolved: 'We couldn’t confirm whether a file you added earlier was saved. Check your documents before adding it again.',
  },
  attachment: {
    done: 'A file you shared earlier was received.',
    failed: 'A file you shared earlier couldn’t be used. Share it again if you still need it.',
    unresolved: 'We couldn’t confirm whether a file you shared earlier was received. Open the conversation to see its files.',
  },
};

function destination(entry: PendingOperation, tone: RecoveryNotice['tone'], resourceId: string | null): RecoveryNotice['open'] {
  if (entry.kind === 'action') return entry.sessionId ? { kind: 'conversation', sessionId: entry.sessionId } : null;
  // What matters here is the conversation's file list, so it has to load too.
  if (entry.kind === 'attachment') return entry.sessionId ? { kind: 'conversation', sessionId: entry.sessionId, files: true } : null;
  if (entry.kind === 'step') return entry.resourceId ? { kind: 'file', recordId: entry.resourceId } : null;
  if (tone === 'done' && resourceId) return { kind: 'file', recordId: resourceId };
  return tone === 'unresolved' ? { kind: 'documents' } : null;
}

/** The notice to show, or null while the outcome may still arrive (still running, offline, server unavailable). */
export async function reconcileOperation(api: Api, entry: PendingOperation): Promise<RecoveryNotice | null> {
  let status: MobileOperationStatus | null = null;
  try {
    status = await api.ask.operation(entry.operationId);
  } catch (error) {
    // Only "no record of it" is an answer, and it does not prove nothing happened. Everything else is looked up again.
    if (!(error instanceof ApiError) || error.status !== 404) return null;
  }
  if (status?.state === 'PENDING') return null;
  const tone = status?.state === 'ACCEPTED' ? 'done' : status?.state === 'REJECTED' ? 'failed' : 'unresolved';
  return { operationId: entry.operationId, tone, message: MESSAGES[entry.kind][tone], open: destination(entry, tone, status?.resourceId ?? null) };
}
