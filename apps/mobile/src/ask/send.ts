import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import type { MobileOperationStatus } from './contracts';
import { decodeExecution, type AskRequest, type DecodedAnswer } from './decode';

export type SendOutcome =
  | { kind: 'answer'; answer: DecodedAnswer }
  /** The outcome is not known yet. Check again with the same operation; never resubmit under a new ID. */
  | { kind: 'pending'; operationId: string }
  | { kind: 'rejected'; error: ApiError };

export interface SendInput extends AskRequest {
  operationId: string; sessionId: string;
  /** null: about no home, from someone looking to buy. */ propertyId: string | null;
}

/** The request body. Built only from the input, so every attempt at one intent sends identical bytes. */
const bodyOf = (input: SendInput) => ({
  clientRequestId: input.operationId, sessionId: input.sessionId, message: input.message, propertyId: input.propertyId,
  // The person chose "Looking to buy"; the server never guesses it from the words.
  ...(input.propertyId ? {} : { lifecycleMode: 'PROSPECTIVE_BUYER' as const }),
  ...(input.launchContext ? { launchContext: input.launchContext } : {}),
  ...(input.suggestedActionSelection ? { suggestedActionSelection: input.suggestedActionSelection } : {}),
});

const isServerFailure = (error: ApiError) => typeof error.status === 'number' && error.status >= 500;

const isStatus = (data: unknown): data is MobileOperationStatus =>
  typeof data === 'object' && data !== null && 'operationId' in data && 'state' in data && !('executionId' in data);

/**
 * Send one Ask message with the Phase 0A recovery envelope. The operation ID is chosen once per intent
 * by the caller and reused for every attempt, so a lost response is reconciled, never duplicated.
 */
export async function sendAskMessage(api: Endpoints['ask'], input: SendInput): Promise<SendOutcome> {
  try {
    const { status, data } = await api.createExecution(bodyOf(input));
    if (status === 202 && isStatus(data)) return resolveStatus(api, data);
    return asAnswer(data, input.operationId);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.isNetwork) return checkOperation(api, input, true);
    // A 5xx (including a gateway timeout after the backend committed) is uncertain: the server records
    // it as UNKNOWN. Reconcile under the same ID instead of offering a retry under a new one.
    if (isServerFailure(error)) return checkOperation(api, input, false);
    return { kind: 'rejected', error };
  }
}

/** Look up a message whose response was lost. Resends once (same ID) if the server never received it. */
export async function checkOperation(api: Endpoints['ask'], input: SendInput, mayResend = false): Promise<SendOutcome> {
  try {
    return await resolveStatus(api, await api.operation(input.operationId));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && mayResend) {
      // No record of this operation: the request never arrived. Same ID, so this cannot double-send.
      return sendAskMessageOnce(api, input);
    }
    return { kind: 'pending', operationId: input.operationId };
  }
}

async function sendAskMessageOnce(api: Endpoints['ask'], input: SendInput): Promise<SendOutcome> {
  try {
    const { status, data } = await api.createExecution(bodyOf(input));
    if (status === 202 && isStatus(data)) return resolveStatus(api, data);
    return asAnswer(data, input.operationId);
  } catch (error) {
    if (error instanceof ApiError && !error.isNetwork && !isServerFailure(error)) return { kind: 'rejected', error };
    return { kind: 'pending', operationId: input.operationId };
  }
}

async function resolveStatus(api: Endpoints['ask'], status: MobileOperationStatus): Promise<SendOutcome> {
  if (status.state === 'ACCEPTED' && status.resourceId) {
    return asAnswer(await api.execution(status.resourceId), status.operationId);
  }
  if (status.state === 'REJECTED') {
    return { kind: 'rejected', error: new ApiError('Ask Cozy couldn’t take that message.', status.httpStatus ?? 400, 'ASK_REJECTED') };
  }
  return { kind: 'pending', operationId: status.operationId };
}

function asAnswer(data: unknown, operationId: string): SendOutcome {
  const answer = decodeExecution(data);
  if (!answer) return { kind: 'pending', operationId };
  return { kind: 'answer', answer };
}
