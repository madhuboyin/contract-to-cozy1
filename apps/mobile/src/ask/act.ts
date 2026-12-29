import { ApiError } from '../api/errors';
import type { Endpoints, ExecutionAction } from '../api/endpoints';
import type { MobileOperationStatus } from './contracts';
import { decodeExecution, type DecodedAnswer } from './decode';

/**
 * One homeowner action on an existing answer: confirm, edit a proposal, answer a clarification, pick a
 * home, fill in a form, or cancel. Each runs through the Phase 0A recovery ledger (`recoverAsk('execution')`):
 *  - the action names the execution's current revision, so a stale screen can never act on a changed
 *    proposal (the server answers 409 ASK_MOBILE_CONFLICT and the fresh state is shown instead);
 *  - one operation ID per intent, reused for every attempt, and sent as `idempotencyKey` where the route
 *    takes one, so a lost response is looked up rather than repeated.
 */
export interface ActInput {
  executionId: string;
  action: ExecutionAction;
  body: Record<string, unknown>;
  operationId: string;
  /** Fetched once for the intent and reused by every attempt, so a resend matches the original exactly. */
  expectedRevision?: string;
}

export type ActOutcome =
  | { kind: 'updated'; answer: DecodedAnswer }
  /** The execution changed since it was shown (another device, an expiry). Show the fresh state; nothing was done. */
  | { kind: 'changed'; answer: DecodedAnswer | null }
  /** The outcome is not known. Check again with the same operation; never resubmit under a new ID. */
  | { kind: 'pending'; input: ActInput }
  /** Refused; nothing was done. `answer` is the current state when it could be read. */
  | { kind: 'rejected'; message: string; answer?: DecodedAnswer | null }
  /** The execution or its home is no longer available to this person. Its content must be withdrawn. */
  | { kind: 'gone' };

/** Mirrors the web's ACCESS_LOST_CODES (components/ask/workspace/support.ts). */
const ACCESS_LOST = new Set(['ASK_EXECUTION_NOT_FOUND', 'ASK_PERMISSION_REQUIRED', 'ASK_PROPERTY_NOT_FOUND', 'ASK_MOBILE_NOT_FOUND']);

const uncertain = (error: ApiError) => error.isNetwork || (typeof error.status === 'number' && error.status >= 500);
const isStatus = (data: unknown): data is MobileOperationStatus =>
  typeof data === 'object' && data !== null && 'operationId' in data && 'state' in data && !('executionId' in data);
const lost = (error: unknown) => error instanceof ApiError && (error.status === 404 || ACCESS_LOST.has(error.code ?? ''));

export async function actOnExecution(api: Endpoints['ask'], input: ActInput): Promise<ActOutcome> {
  let revision = input.expectedRevision;
  if (!revision) {
    try {
      revision = await api.revision(input.executionId);
    } catch (error) {
      if (lost(error)) return { kind: 'gone' };
      return { kind: 'rejected', message: error instanceof ApiError && error.isNetwork ? 'No connection. Nothing was changed.' : 'Couldn’t reach Ask Cozy. Nothing was changed.' };
    }
  }
  const pinned: ActInput = { ...input, expectedRevision: revision };
  return attempt(api, pinned, true);
}

async function attempt(api: Endpoints['ask'], input: ActInput, mayLookUp: boolean): Promise<ActOutcome> {
  try {
    const { status, data } = await api.act(input.executionId, input.action, input.body, {
      version: 1, operationId: input.operationId, expectedRevision: input.expectedRevision,
    });
    if (status === 202 && isStatus(data)) return resolve(api, input, data);
    return asUpdated(api, input, data);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === 'ASK_MOBILE_CONFLICT') return changed(api, input);
    if (lost(error)) return { kind: 'gone' };
    if (uncertain(error)) return mayLookUp ? checkAction(api, input) : { kind: 'pending', input };
    // A form answered against a record that changed meanwhile: the server sends the refreshed answer with it (web parity).
    const fresh = refreshedFrom(error, input.executionId);
    if (error.code === 'ASK_CONTEXT_VERSION_CONFLICT') {
      return { kind: 'rejected', message: 'The home record changed while this form was open. Review the refreshed values and continue.', answer: fresh };
    }
    if (error.code === 'ASK_CAPTURE_NOT_ACTIVE') return changed(api, input);
    return fresh ? { kind: 'rejected', message: error.message, answer: fresh } : { kind: 'rejected', message: error.message };
  }
}

/** Look up an action whose response was lost. Resends once (same ID and revision) if it never arrived. */
export async function checkAction(api: Endpoints['ask'], input: ActInput): Promise<ActOutcome> {
  let status: MobileOperationStatus;
  try {
    status = await api.operation(input.operationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return attempt(api, input, false);
    return { kind: 'pending', input };
  }
  return resolve(api, input, status);
}

async function resolve(api: Endpoints['ask'], input: ActInput, status: MobileOperationStatus): Promise<ActOutcome> {
  if (status.state === 'ACCEPTED') return reload(api, input, 'updated');
  if (status.state === 'REJECTED') {
    // Refused (for example the proposal expired): show the current state with the reason.
    const fresh = await reload(api, input, 'changed');
    if (fresh.kind === 'gone') return fresh;
    return { kind: 'rejected', message: 'That couldn’t be completed. Nothing was changed.', answer: fresh.kind === 'changed' ? fresh.answer : null };
  }
  return { kind: 'pending', input };
}

async function reload(api: Endpoints['ask'], input: ActInput, kind: 'updated' | 'changed'): Promise<ActOutcome> {
  try {
    const answer = decodeExecution(await api.execution(input.executionId));
    if (!answer) return { kind: 'pending', input };
    return { kind, answer };
  } catch (error) {
    if (lost(error)) return { kind: 'gone' };
    return kind === 'updated' ? { kind: 'pending', input } : { kind: 'changed', answer: null };
  }
}

function refreshedFrom(error: ApiError, executionId: string): DecodedAnswer | null {
  const payload = error.payload as { data?: unknown } | null;
  const answer = payload && typeof payload === 'object' ? decodeExecution(payload.data) : null;
  return answer?.executionId === executionId ? answer : null;
}

function changed(api: Endpoints['ask'], input: ActInput) {
  return reload(api, input, 'changed');
}

async function asUpdated(api: Endpoints['ask'], input: ActInput, data: unknown): Promise<ActOutcome> {
  const answer = decodeExecution(data);
  if (answer) return { kind: 'updated', answer };
  return reload(api, input, 'updated');
}
