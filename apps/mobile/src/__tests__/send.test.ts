import { ApiError } from '../api/errors';
import { sendAskMessage } from '../ask/send';

const execution = { executionId: 'e1', sessionId: 's1', question: 'q', status: 'ANSWERED', blocks: [] };
const input = { operationId: 'op-1', sessionId: 's1', message: 'hello', propertyId: 'p1' };

function api(overrides: Record<string, jest.Mock>) {
  return { createExecution: jest.fn(), operation: jest.fn(), execution: jest.fn(), ...overrides } as never;
}

test('sends the recovery envelope fields and returns the answer', async () => {
  const createExecution = jest.fn(async () => ({ status: 201, data: execution }));
  const outcome = await sendAskMessage(api({ createExecution }), input);
  expect(createExecution).toHaveBeenCalledWith({ clientRequestId: 'op-1', sessionId: 's1', message: 'hello', propertyId: 'p1' });
  expect(outcome.kind).toBe('answer');
});

test('a duplicate (202) resolves to the recorded execution', async () => {
  const outcome = await sendAskMessage(api({
    createExecution: jest.fn(async () => ({ status: 202, data: { operationId: 'op-1', state: 'ACCEPTED', resourceId: 'e1', httpStatus: 201, target: 'execution', revision: null } })),
    execution: jest.fn(async () => execution),
  }), input);
  expect(outcome.kind).toBe('answer');
});

test('a lost response is looked up; the same ID is resent only when the server never saw it', async () => {
  const createExecution = jest.fn()
    .mockRejectedValueOnce(new ApiError('net', 'NETWORK'))
    .mockResolvedValueOnce({ status: 201, data: execution });
  const operation = jest.fn().mockRejectedValueOnce(new ApiError('nf', 404));
  const outcome = await sendAskMessage(api({ createExecution, operation }), input);
  expect(outcome.kind).toBe('answer');
  expect(createExecution).toHaveBeenCalledTimes(2);
  expect(createExecution.mock.calls[1][0].clientRequestId).toBe('op-1');
});

test('an unresolved operation stays pending instead of resubmitting', async () => {
  const createExecution = jest.fn().mockRejectedValue(new ApiError('net', 'NETWORK'));
  const operation = jest.fn(async () => ({ operationId: 'op-1', state: 'UNKNOWN', resourceId: null, httpStatus: null, target: 'execution', revision: null }));
  expect(await sendAskMessage(api({ createExecution, operation }), input)).toEqual({ kind: 'pending', operationId: 'op-1' });
  expect(createExecution).toHaveBeenCalledTimes(1);
});

test('a refusal is reported', async () => {
  const outcome = await sendAskMessage(api({ createExecution: jest.fn().mockRejectedValue(new ApiError('bad', 400, 'ASK_INVALID_REQUEST')) }), input);
  expect(outcome).toMatchObject({ kind: 'rejected' });
});

test('a 5xx (gateway timeout after commit) is reconciled under the same ID, never rejected', async () => {
  const createExecution = jest.fn().mockRejectedValue(new ApiError('Gateway Timeout', 504));
  const operation = jest.fn(async () => ({ operationId: 'op-1', state: 'ACCEPTED', resourceId: 'e1', httpStatus: 201, target: 'execution', revision: null }));
  const execution = jest.fn(async () => ({ executionId: 'e1', sessionId: 's1', question: 'q', status: 'ANSWERED', blocks: [] }));
  const outcome = await sendAskMessage(api({ createExecution, operation, execution }), input);
  expect(outcome.kind).toBe('answer');
  expect(createExecution).toHaveBeenCalledTimes(1);
  // A 5xx is uncertain: even with no record found it stays pending rather than resending.
  const lost = jest.fn().mockRejectedValue(new ApiError('nf', 404));
  expect(await sendAskMessage(api({ createExecution, operation: lost }), input)).toEqual({ kind: 'pending', operationId: 'op-1' });
});

test('a workflow or suggested action sends its context, identically on every attempt', async () => {
  const bodies: unknown[] = [];
  let calls = 0;
  const createExecution = jest.fn(async (body: unknown) => {
    bodies.push(body);
    calls += 1;
    if (calls === 1) throw new ApiError('Network', 'NETWORK');
    return { status: 201, data: { executionId: 'e2', sessionId: 's1', question: 'q', status: 'ANSWERED', blocks: [] } };
  });
  const lost = jest.fn().mockRejectedValue(new ApiError('nf', 404));
  const launchContext = { surface: 'MOBILE_ASK' as const, sourceExecutionId: 'e1', operationId: 'SNOOZE' };
  const suggestedActionSelection = { suggestedActionId: 'v1.abcdefghijklmnop', suggestedActionFromExecutionId: 'e1', message: 'Snooze' };
  expect((await sendAskMessage(api({ createExecution, operation: lost }), { ...input, launchContext, suggestedActionSelection })).kind).toBe('answer');
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0]).toMatchObject({ launchContext, suggestedActionSelection, clientRequestId: input.operationId });
});
