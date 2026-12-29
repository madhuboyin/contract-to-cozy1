import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import { actOnExecution, bindExecution, checkAction, resendAction, type ActInput } from '../ask/act';

const REV = 'a'.repeat(64);
const execution = (status: string) => ({ executionId: 'e1', sessionId: 's', question: 'q', status, blocks: [] });
const input: ActInput = { executionId: 'e1', action: 'confirm', operationId: 'op-1', expectedRevision: REV, body: { confirmationVersion: 2, consentConfirmed: true, idempotencyKey: 'op-1' } };

function api(overrides: Partial<Endpoints['ask']>): Endpoints['ask'] {
  return {
    revision: jest.fn(async () => REV),
    act: jest.fn(async () => ({ status: 200, data: execution('COMPLETED') })),
    operation: jest.fn(),
    execution: jest.fn(async () => execution('COMPLETED')),
    ...overrides,
  } as unknown as Endpoints['ask'];
}

test('names the reviewed revision without reading it again, and returns the updated answer', async () => {
  const a = api({});
  const outcome = await actOnExecution(a, input);
  expect(outcome).toMatchObject({ kind: 'updated', answer: { status: 'COMPLETED' } });
  expect(a.act).toHaveBeenCalledWith('e1', 'confirm', input.body, { version: 1, operationId: 'op-1', expectedRevision: REV });
  expect(a.revision).not.toHaveBeenCalled();
});

test('a duplicate (202) is resolved through the ledger and the fresh execution', async () => {
  const a = api({
    act: jest.fn(async () => ({ status: 202, data: { operationId: 'op-1', state: 'ACCEPTED', httpStatus: 200, target: 'execution', resourceId: 'e1', revision: null } })) as never,
  });
  expect(await actOnExecution(a, input)).toMatchObject({ kind: 'updated', answer: { status: 'COMPLETED' } });
  expect(a.execution).toHaveBeenCalledWith('e1');
});

test('a stale screen (409 conflict) shows the fresh state and does nothing', async () => {
  const a = api({
    act: jest.fn(async () => { throw new ApiError('Reload', 409, 'ASK_MOBILE_CONFLICT'); }) as never,
    execution: jest.fn(async () => execution('NEEDS_CONFIRMATION')) as never,
  });
  expect(await actOnExecution(a, input)).toMatchObject({ kind: 'changed', answer: { status: 'NEEDS_CONFIRMATION' } });
  expect(a.act).toHaveBeenCalledTimes(1);
});

test('a lost response with no record of it is unresolved; only an explicit retry resends, with the same ID, body and revision', async () => {
  const sent: unknown[] = [];
  let calls = 0;
  const a = api({
    act: jest.fn(async (...args: unknown[]) => {
      sent.push(args);
      calls += 1;
      if (calls === 1) throw new ApiError('Network', 'NETWORK');
      return { status: 200, data: execution('COMPLETED') };
    }) as never,
    operation: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }) as never,
  });
  expect(await actOnExecution(a, input)).toEqual({ kind: 'unresolved', input });
  expect(await checkAction(a, input)).toEqual({ kind: 'unresolved', input });
  expect(sent).toHaveLength(1);
  expect(await resendAction(a, input)).toMatchObject({ kind: 'updated' });
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual(sent[1]);
});

test('a 5xx the server recorded as unknown is unresolved and keeps its revision for the next check', async () => {
  const a = api({
    act: jest.fn(async () => { throw new ApiError('Gateway', 504); }) as never,
    operation: jest.fn(async () => ({ operationId: 'op-1', state: 'UNKNOWN', httpStatus: 504, target: 'execution', resourceId: 'e1', revision: null })) as never,
  });
  const outcome = await actOnExecution(a, input);
  expect(outcome).toEqual({ kind: 'unresolved', input });
  // Checking again later uses the same operation; once accepted, the result is read.
  (a.operation as jest.Mock).mockResolvedValueOnce({ operationId: 'op-1', state: 'ACCEPTED', httpStatus: 200, target: 'execution', resourceId: 'e1', revision: null });
  expect(await checkAction(a, (outcome as { input: ActInput }).input)).toMatchObject({ kind: 'updated' });
  expect(a.act).toHaveBeenCalledTimes(1);
});

test('lost access withdraws the answer; a plain refusal reports its reason', async () => {
  expect(await actOnExecution(api({ act: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }) as never }), input))
    .toEqual({ kind: 'gone' });
  expect(await actOnExecution(api({ act: jest.fn(async () => { throw new ApiError('No access', 403, 'ASK_PERMISSION_REQUIRED'); }) as never }), input))
    .toEqual({ kind: 'gone' });
  expect(await actOnExecution(api({ act: jest.fn(async () => { throw new ApiError('This proposal expired.', 409, 'ASK_CONFIRMATION_EXPIRED'); }) as never }), input))
    .toEqual({ kind: 'rejected', message: 'This proposal expired.' });
});

test('a refusal recorded in the ledger shows the current state with the reason', async () => {
  const a = api({
    act: jest.fn(async () => ({ status: 202, data: { operationId: 'op-1', state: 'REJECTED', httpStatus: 409, target: 'execution', resourceId: 'e1', revision: null } })) as never,
    execution: jest.fn(async () => execution('EXPIRED')) as never,
  });
  expect(await actOnExecution(a, input)).toMatchObject({ kind: 'rejected', answer: { status: 'EXPIRED' } });
});

test('a form answered against a changed record shows the refreshed answer the server sent with the refusal', async () => {
  const refreshed = { ...execution('NEEDS_CONTEXT'), contextVersion: 'ctx-2' };
  const a = api({ act: jest.fn(async () => { throw new ApiError('The home record changed.', 409, 'ASK_CONTEXT_VERSION_CONFLICT', { success: false, data: refreshed }); }) as never });
  const outcome = await actOnExecution(a, { ...input, action: 'captures' });
  expect(outcome).toMatchObject({ kind: 'rejected', message: expect.stringContaining('changed while this form was open'), answer: { status: 'NEEDS_CONTEXT' } });
  expect(a.execution).not.toHaveBeenCalled();
});

test('a form that is no longer active reloads the answer as it stands', async () => {
  const a = api({
    act: jest.fn(async () => { throw new ApiError('Inline capture is no longer active.', 409, 'ASK_CAPTURE_NOT_ACTIVE'); }) as never,
    execution: jest.fn(async () => execution('ANSWERED')) as never,
  });
  expect(await actOnExecution(a, { ...input, action: 'captures' })).toMatchObject({ kind: 'changed', answer: { status: 'ANSWERED' } });
});

test('the revision is read before the answer, so an edit between the reads can only make an action conflict', async () => {
  const order: string[] = [];
  const a = api({
    revision: jest.fn(async () => { order.push('revision'); return REV; }) as never,
    execution: jest.fn(async () => { order.push('answer'); return execution('NEEDS_CONFIRMATION'); }) as never,
  });
  expect(await bindExecution(a, 'e1')).toMatchObject({ revision: REV, answer: { status: 'NEEDS_CONFIRMATION' } });
  expect(order).toEqual(['revision', 'answer']);
});
