import { ApiError } from '../api/errors';
import type { Endpoints, ExecutionAction } from '../api/endpoints';
import type { MobileOperationStatus } from './contracts';
import { decodeExecution, type DecodedAnswer } from './decode';

/**
 * One homeowner action on an existing answer: confirm, edit a proposal, answer a clarification, pick a
 * home, fill in a form, or cancel. Each runs through the Phase 0A recovery ledger (`recoverAsk('execution')`):
 *  - the action names the revision of the answer the person reviewed, read with it (`bindExecution`: the
 *    revision first, then the answer, so the answer shown is never older than the revision sent). A change made
 *    since, on any device, is refused (409 ASK_MOBILE_CONFLICT) and the fresh state is shown for a new review;
 *  - one operation ID per intent, reused for every attempt, and sent as `idempotencyKey` where the route
 *    takes one, so a lost response is looked up rather than repeated;
 *  - nothing is ever sent again on its own. When a lookup cannot establish the outcome, the person is told so
 *    and decides; their retry reuses the original operation ID and reviewed revision.
 */
export interface ActInput {
  executionId: string;
  action: ExecutionAction;
  body: Record<string, unknown>;
  operationId: string;
  /** The revision of the answer as reviewed (bound when it was read), reused by every attempt at this intent. */
  expectedRevision: string;
}

export type ActOutcome =
  /** `revision` is set when the answer was read with its revision; otherwise it must be bound before the next action. */
  | { kind: 'updated'; answer: DecodedAnswer; revision?: string }
  /** The execution changed since it was shown (another device, an expiry). Show the fresh state; nothing was done. */
  | { kind: 'changed'; answer: DecodedAnswer | null; revision?: string }
  /** The outcome is not known yet. Check again with the same operation; never resubmit under a new ID. */
  | { kind: 'pending'; input: ActInput }
  /**
   * The outcome could not be established: the lookup found no record of it (which does not prove it never ran) or
   * the server reports it unknown. Only the person can choose to try again, under the same operation and revision.
   */
  | { kind: 'unresolved'; input: ActInput }
  /** Refused; nothing was done. `answer` is the current state when it could be read. */
  | { kind: 'rejected'; message: string; answer?: DecodedAnswer | null; revision?: string }
  /** The execution or its home is no longer available to this person. Its content must be withdrawn. */
  | { kind: 'gone' };

/** Mirrors the web's ACCESS_LOST_CODES (components/ask/workspace/support.ts). */
const ACCESS_LOST = new Set(['ASK_EXECUTION_NOT_FOUND', 'ASK_PERMISSION_REQUIRED', 'ASK_PROPERTY_NOT_FOUND', 'ASK_MOBILE_NOT_FOUND']);

const uncertain = (error: ApiError) => error.isNetwork || (typeof error.status === 'number' && error.status >= 500);
const isStatus = (data: unknown): data is MobileOperationStatus =>
  typeof data === 'object' && data !== null && 'operationId' in data && 'state' in data && !('executionId' in data);
const lost = (error: unknown) => error instanceof ApiError && (error.status === 404 || ACCESS_LOST.has(error.code ?? ''));

export async function actOnExecution(api: Endpoints['ask'], input: ActInput): Promise<ActOutcome> {
  return attempt(api, input);
}

/** The person chose to try again after an unresolved outcome: the same operation ID, body and reviewed revision. */
export function resendAction(api: Endpoints['ask'], input: ActInput): Promise<ActOutcome> {
  return attempt(api, input);
}

export interface BoundAnswer { answer: DecodedAnswer; revision: string }

/**
 * Read an answer together with the revision an action on it must name. The revision is read first: an edit that
 * lands between the two reads makes the answer newer than the revision, so the next action is refused and shown
 * again (never the reverse, which would let an action through on an answer the person did not see).
 */
export async function bindExecution(api: Endpoints['ask'], executionId: string): Promise<BoundAnswer | null> {
  const revision = await api.revision(executionId);
  const answer = decodeExecution(await api.execution(executionId));
  return answer && answer.executionId === executionId ? { answer, revision } : null;
}

/** An answer still waiting on the person (a proposal, a question, a form, a home to pick) needs a bound revision. */
export function needsReview(answer: DecodedAnswer): boolean {
  return answer.status === 'NEEDS_PROPERTY' || !!answer.confirmation || !!answer.clarification || answer.captures.length > 0;
}

/** Give an outcome's answer its revision when the next step on it needs one. A failed read leaves it unbound. */
export async function bindOutcome(api: Endpoints['ask'], outcome: ActOutcome): Promise<ActOutcome> {
  if (outcome.kind !== 'updated' && outcome.kind !== 'changed' && outcome.kind !== 'rejected') return outcome;
  const answer = outcome.answer;
  if (!answer || outcome.revision || !needsReview(answer)) return outcome;
  const bound = await bindExecution(api, answer.executionId).catch(() => null);
  return bound ? { ...outcome, answer: bound.answer, revision: bound.revision } : outcome;
}

async function attempt(api: Endpoints['ask'], input: ActInput): Promise<ActOutcome> {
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
    if (uncertain(error)) return checkAction(api, input);
    // A form answered against a record that changed meanwhile: the server sends the refreshed answer with it (web parity).
    const fresh = refreshedFrom(error, input.executionId);
    if (error.code === 'ASK_CONTEXT_VERSION_CONFLICT') {
      return { kind: 'rejected', message: 'The home record changed while this form was open. Review the refreshed values and continue.', answer: fresh };
    }
    if (error.code === 'ASK_CAPTURE_NOT_ACTIVE') return changed(api, input);
    return fresh ? { kind: 'rejected', message: error.message, answer: fresh } : { kind: 'rejected', message: error.message };
  }
}

/**
 * Look up an action whose response was lost. A lookup that finds nothing is unresolved, never a resend: the same
 * not-found answer also covers an operation the person can no longer see, so it does not prove nothing happened.
 */
export async function checkAction(api: Endpoints['ask'], input: ActInput): Promise<ActOutcome> {
  let status: MobileOperationStatus;
  try {
    status = await api.operation(input.operationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'unresolved', input };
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
    return fresh.kind === 'changed'
      ? { kind: 'rejected', message: 'That couldn’t be completed. Nothing was changed.', answer: fresh.answer, revision: fresh.revision }
      : { kind: 'rejected', message: 'That couldn’t be completed. Nothing was changed.', answer: null };
  }
  if (status.state === 'UNKNOWN') return { kind: 'unresolved', input };
  return { kind: 'pending', input };
}

// A canonical read always carries its revision, so the fresh state can be reviewed and acted on.
async function reload(api: Endpoints['ask'], input: ActInput, kind: 'updated' | 'changed'): Promise<ActOutcome> {
  try {
    const bound = await bindExecution(api, input.executionId);
    if (!bound) return { kind: 'pending', input };
    return { kind, answer: bound.answer, revision: bound.revision };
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
