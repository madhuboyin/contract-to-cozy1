import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import { actOnExecution, checkAction, type ActInput } from '../ask/act';

const REV = 'a'.repeat(64);
const execution = (status: string) => ({ executionId: 'e1', sessionId: 's', question: 'q', status, blocks: [] });
const input: ActInput = { executionId: 'e1', action: 'confirm', operationId: 'op-1', body: { confirmationVersion: 2, consentConfirmed: true, idempotencyKey: 'op-1' } };

function api(overrides: Partial<Endpoints['ask']>): Endpoints['ask'] {
  return {
    revision: jest.fn(async () => REV),
    act: jest.fn(async () => ({ status: 200, data: execution('COMPLETED') })),
    operation: jest.fn(),
    execution: jest.fn(async () => execution('COMPLETED')),
    ...overrides,
  } as unknown as Endpoints['ask'];
}

test('names the current revision and returns the updated answer', async () => {
  const a = api({});
  const outcome = await actOnExecution(a, input);
  expect(outcome).toMatchObject({ kind: 'updated', answer: { status: 'COMPLETED' } });
  expect(a.act).toHaveBeenCalledWith('e1', 'confirm', input.body, { version: 1, operationId: 'op-1', expectedRevision: REV });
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

test('a lost response is looked up; if the request never arrived it is resent once with the same ID and revision', async () => {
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
  expect(await actOnExecution(a, input)).toMatchObject({ kind: 'updated' });
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual(sent[1]);
  expect(a.revision).toHaveBeenCalledTimes(1);
});

test('a 5xx after the server may have acted stays pending and keeps its pinned revision for the next check', async () => {
  const a = api({
    act: jest.fn(async () => { throw new ApiError('Gateway', 504); }) as never,
    operation: jest.fn(async () => ({ operationId: 'op-1', state: 'UNKNOWN', httpStatus: 504, target: 'execution', resourceId: 'e1', revision: null })) as never,
  });
  const outcome = await actOnExecution(a, input);
  expect(outcome).toEqual({ kind: 'pending', input: { ...input, expectedRevision: REV } });
  // Checking again later uses the same operation; once accepted, the result is read.
  (a.operation as jest.Mock).mockResolvedValueOnce({ operationId: 'op-1', state: 'ACCEPTED', httpStatus: 200, target: 'execution', resourceId: 'e1', revision: null });
  expect(await checkAction(a, (outcome as { input: ActInput }).input)).toMatchObject({ kind: 'updated' });
  expect(a.act).toHaveBeenCalledTimes(1);
});

test('lost access withdraws the answer; a plain refusal reports its reason', async () => {
  expect(await actOnExecution(api({ revision: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }) as never }), input))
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
