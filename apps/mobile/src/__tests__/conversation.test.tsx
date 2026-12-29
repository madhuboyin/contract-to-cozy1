import { act, renderHook } from '@testing-library/react-native';

let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + ++mockId }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { toJpeg: async () => 'tmp.jpg', sizeOf: async () => 100, remove: async () => undefined } }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, failed: () => undefined } }));
const mockApi = { ask: { session: jest.fn(), uploadAttachment: jest.fn(), attachments: jest.fn(), deleteAttachment: jest.fn(), createExecution: jest.fn(), revision: jest.fn(), act: jest.fn(), operation: jest.fn(), execution: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useConversation } = require('../ask/useConversation');

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

test('a conversation from the previous home never lands in the new home', async () => {
  const load = deferred<{ executions: unknown[] }>();
  mockApi.ask.session.mockReturnValueOnce(load.promise);
  const { result, rerender } = await renderHook(({ home }: { home: string }) => useConversation(home), { initialProps: { home: 'A' } });
  let opening!: Promise<void>;
  await act(async () => { opening = result.current.openSession('session-of-A'); });
  await rerender({ home: 'B' });
  const sessionOfB = result.current.sessionId;
  await act(async () => {
    load.resolve({ executions: [{ executionId: 'e', sessionId: 'session-of-A', question: 'A question', status: 'ANSWERED', blocks: [] }] });
    await opening;
  });
  expect(result.current.turns).toEqual([]);
  expect(result.current.sessionId).toBe(sessionOfB);
});

test('an upload that finishes after a home switch is not shown on the new home', async () => {
  const upload = deferred<{ status: number; data: { id: string } }>();
  mockApi.ask.uploadAttachment.mockReturnValueOnce(upload.promise);
  const { result, rerender } = await renderHook(({ home }: { home: string }) => useConversation(home), { initialProps: { home: 'A' } });
  let attaching!: Promise<void>;
  await act(async () => { attaching = result.current.attach({ uri: 'file://a.jpg', mimeType: 'image/jpeg', name: 'a.jpg', size: 10 }); });
  await rerender({ home: 'B' });
  await act(async () => { upload.resolve({ status: 201, data: { id: 'att-A' } }); await attaching; });
  expect(result.current.attached).toEqual([]);
});

test('an attached file stays listed after a send (the backend keeps using it), and can be removed', async () => {
  mockApi.ask.uploadAttachment.mockResolvedValueOnce({ status: 201, data: { id: 'att-1' } });
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: { executionId: 'e1', sessionId: 's', question: 'q', status: 'ANSWERED', blocks: [] } });
  mockApi.ask.deleteAttachment.mockResolvedValueOnce({ status: 200, data: { deleted: true } });
  const { result } = await renderHook(() => useConversation('A'));
  await act(async () => { await result.current.attach({ uri: 'file://a.jpg', mimeType: 'image/jpeg', name: 'a.jpg', size: 10 }); });
  await act(async () => { await result.current.send('What does this show?'); });
  expect(result.current.attached).toEqual([{ id: 'att-1', name: expect.any(String) }]);
  await act(async () => { await result.current.detach('att-1'); });
  expect(mockApi.ask.deleteAttachment).toHaveBeenCalledWith('att-1');
  expect(result.current.attached).toEqual([]);
});

test('opening a conversation from history lists its files that are still in use', async () => {
  mockApi.ask.session.mockResolvedValueOnce({ executions: [] });
  mockApi.ask.attachments.mockResolvedValueOnce({ attachments: [
    { id: 'f1', fileName: 'policy.pdf', state: 'ANALYZED' },
    { id: 'f2', fileName: 'old.jpg', state: 'EXPIRED' },
  ] });
  const { result } = await renderHook(() => useConversation('A'));
  await act(async () => { await result.current.openSession('s-old'); });
  expect(mockApi.ask.attachments).toHaveBeenCalledWith('s-old');
  expect(result.current.attached).toEqual([{ id: 'f1', name: 'policy.pdf' }]);
});

const pendingConfirm = { executionId: 'e1', sessionId: 's', question: 'Mark it done', status: 'NEEDS_CONFIRMATION', blocks: [],
  confirmation: { confirmationId: 'c', version: 1, title: 'Mark done', description: 'd', fields: [], confirmLabel: 'Mark done', consentText: 'ok', expiresAt: '2030-01-01T00:00:00.000Z' } };

async function withAnswer() {
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: pendingConfirm });
  const hook = await renderHook(({ home }: { home: string }) => useConversation(home), { initialProps: { home: 'A' } });
  await act(async () => { await hook.result.current.send('Mark it done'); });
  return hook;
}

test('confirming sends its operation ID as the idempotency key and updates the same answer in place', async () => {
  mockApi.ask.revision.mockResolvedValueOnce('f'.repeat(64));
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED', confirmation: null } });
  const { result } = await withAnswer();
  const turn = result.current.turns[0];
  await act(async () => { await result.current.act(turn.id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true }); });
  const [, action, body, recovery] = mockApi.ask.act.mock.calls[0];
  expect(action).toBe('confirm');
  expect(body.idempotencyKey).toBe(recovery.operationId);
  expect(recovery.expectedRevision).toBe('f'.repeat(64));
  expect(result.current.turns).toHaveLength(1);
  expect(result.current.turns[0]).toMatchObject({ state: 'answer', answer: { status: 'COMPLETED' } });
});

test('picking a home sends no idempotency key (its route takes only the home)', async () => {
  mockApi.ask.revision.mockResolvedValueOnce('f'.repeat(64));
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'ANSWERED', confirmation: null } });
  const { result } = await withAnswer();
  await act(async () => { await result.current.act(result.current.turns[0].id, 'e1', 'property', { propertyId: 'p2' }); });
  expect(mockApi.ask.act.mock.calls.at(-1)[2]).toEqual({ propertyId: 'p2' });
});

test('an action that finishes after a home switch never lands in the new home', async () => {
  let finish!: (value: unknown) => void;
  mockApi.ask.revision.mockResolvedValueOnce('f'.repeat(64));
  mockApi.ask.act.mockReturnValueOnce(new Promise(r => { finish = r; }));
  const { result, rerender } = await withAnswer();
  let acting!: Promise<void>;
  await act(async () => { acting = result.current.act(result.current.turns[0].id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true }); });
  await rerender({ home: 'B' });
  await act(async () => { finish({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED' } }); await acting; });
  expect(result.current.turns).toEqual([]);
});

test('a lost response leaves the answer waiting to be checked under the same operation', async () => {
  mockApi.ask.revision.mockResolvedValueOnce('f'.repeat(64));
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.ask.act.mockRejectedValueOnce(new ApiError('Gateway', 504));
  mockApi.ask.operation.mockResolvedValueOnce({ operationId: 'x', state: 'PENDING', httpStatus: null, target: 'execution', resourceId: 'e1', revision: null });
  const { result } = await withAnswer();
  await act(async () => { await result.current.act(result.current.turns[0].id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true }); });
  expect(result.current.turns[0]).toMatchObject({ state: 'answer', work: { state: 'pending' } });
  const firstOperation = mockApi.ask.act.mock.calls.at(-1)[3].operationId;
  mockApi.ask.operation.mockResolvedValueOnce({ operationId: firstOperation, state: 'ACCEPTED', httpStatus: 200, target: 'execution', resourceId: 'e1', revision: null });
  mockApi.ask.execution.mockResolvedValueOnce({ ...pendingConfirm, status: 'COMPLETED' });
  await act(async () => { await result.current.checkAgainAction(result.current.turns[0].id); });
  expect(mockApi.ask.operation).toHaveBeenLastCalledWith(firstOperation);
  expect(result.current.turns[0]).toMatchObject({ state: 'answer', answer: { status: 'COMPLETED' }, work: undefined });
});

test('a second tap in the same tick sends nothing, so it cannot overwrite the first result with a conflict', async () => {
  let finish!: (value: unknown) => void;
  mockApi.ask.revision.mockResolvedValue('f'.repeat(64));
  mockApi.ask.act.mockReset();
  mockApi.ask.act.mockReturnValueOnce(new Promise(r => { finish = r; }));
  const { result } = await withAnswer();
  const id = result.current.turns[0].id;
  let first!: Promise<void>;
  let second!: Promise<void>;
  await act(async () => {
    first = result.current.act(id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true });
    second = result.current.act(id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true });
  });
  await act(async () => { finish({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED', confirmation: null } }); await first; await second; });
  expect(mockApi.ask.act).toHaveBeenCalledTimes(1);
  expect(result.current.turns[0]).toMatchObject({ state: 'answer', answer: { status: 'COMPLETED' }, work: undefined });
});

test('a form answer is sent with its operation ID as the idempotency key', async () => {
  mockApi.ask.revision.mockResolvedValue('f'.repeat(64));
  mockApi.ask.act.mockReset();
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'ANSWERED', confirmation: null } });
  const { result } = await withAnswer();
  await act(async () => {
    await result.current.act(result.current.turns[0].id, 'e1', 'captures', { requirementId: 'r', captureKey: 'k', expectedContextVersion: 'v', answer: { value: true } });
  });
  const [, action, body, recovery] = mockApi.ask.act.mock.calls[0];
  expect(action).toBe('captures');
  expect(body.idempotencyKey).toBe(recovery.operationId);
});

test('a read shown in place is sent in this conversation but adds no turn', async () => {
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: { executionId: 'e-journey', sessionId: 's', question: 'Continue this guided journey.', status: 'ANSWERED', blocks: [] } });
  const { result } = await renderHook(() => useConversation('A'));
  let answer: unknown;
  await act(async () => { answer = await result.current.readInPlace({ message: 'Continue this guided journey.' }); });
  expect(mockApi.ask.createExecution).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: result.current.sessionId, propertyId: 'A', message: 'Continue this guided journey.' }));
  expect(answer).toEqual(expect.objectContaining({ executionId: 'e-journey' }));
  expect(result.current.turns).toEqual([]);
});

test('a read shown in place that settles after a home switch is dropped', async () => {
  const reply = deferred<{ status: number; data: unknown }>();
  mockApi.ask.createExecution.mockReturnValueOnce(reply.promise);
  const { result, rerender } = await renderHook(({ home }: { home: string }) => useConversation(home), { initialProps: { home: 'A' } });
  let reading!: Promise<unknown>;
  await act(async () => { reading = result.current.readInPlace({ message: 'Continue this guided journey.' }); });
  await rerender({ home: 'B' });
  let answer: unknown;
  await act(async () => { reply.resolve({ status: 201, data: { executionId: 'e', sessionId: 's', question: 'q', status: 'ANSWERED', blocks: [] } }); answer = await reading; });
  expect(answer).toBeNull();
});
