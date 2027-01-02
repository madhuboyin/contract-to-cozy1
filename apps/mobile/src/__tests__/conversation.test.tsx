import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { UploadForm } from '../api/multipart';

let mockId = 0;
const mockRemove = jest.fn(async () => undefined);
const mockStore = new Map<string, string>();
const mockBroken = { read: false, write: false };
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => { if (mockBroken.read) throw new Error('locked'); return mockStore.get(k) ?? null; },
  setItemAsync: async (k: string, v: string) => { if (mockBroken.write) throw new Error('full'); mockStore.set(k, v); },
  deleteItemAsync: async (k: string) => { mockStore.delete(k); },
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + ++mockId }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { toJpeg: async () => 'tmp.jpg', sizeOf: async () => 100, remove: mockRemove } }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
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
  const { result, rerender } = await renderHook(({ home }: { home: string }) => useConversation(home, 'user-1'), { initialProps: { home: 'A' } });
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
  const { result, rerender } = await renderHook(({ home }: { home: string }) => useConversation(home, 'user-1'), { initialProps: { home: 'A' } });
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
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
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
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  await act(async () => { await result.current.openSession('s-old'); });
  expect(mockApi.ask.attachments).toHaveBeenCalledWith('s-old');
  expect(result.current.attached).toEqual([{ id: 'f1', name: 'policy.pdf' }]);
});

const pendingConfirm = { executionId: 'e1', sessionId: 's', question: 'Mark it done', status: 'NEEDS_CONFIRMATION', blocks: [],
  confirmation: { confirmationId: 'c', version: 1, title: 'Mark done', description: 'd', fields: [], confirmLabel: 'Mark done', consentText: 'ok', expiresAt: '2030-01-01T00:00:00.000Z' } };

beforeEach(() => {
  mockStore.clear();
  Object.assign(mockBroken, { read: false, write: false });
  mockRemove.mockClear();
  for (const fn of Object.values(mockApi.ask)) fn.mockReset();
  mockApi.ask.revision.mockResolvedValue('f'.repeat(64));
});

async function withAnswer() {
  // The answer is read again together with its revision before it can be acted on.
  mockApi.ask.execution.mockResolvedValueOnce(pendingConfirm);
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: pendingConfirm });
  const hook = await renderHook(({ home }: { home: string }) => useConversation(home, 'user-1'), { initialProps: { home: 'A' } });
  await act(async () => { await hook.result.current.send('Mark it done'); });
  return hook;
}

test('a save puts the purchase as it was read before out of use, so Home never opens with it', async () => {
  const client = new QueryClient();
  client.setQueryData(['purchase', 'A'], { old: true });
  client.setQueryData(['concierge-home', 'A'], { kept: true });
  mockApi.ask.execution.mockResolvedValueOnce(pendingConfirm);
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: pendingConfirm });
  const { result } = await renderHook(() => useConversation('A', 'user-1'), { wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await act(async () => { await result.current.send('Mark it done'); });
  expect(client.getQueryData(['purchase', 'A'])).toEqual({ old: true });
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED', confirmation: null } });
  await act(async () => { await result.current.act(result.current.turns[0].id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true }); });
  expect(client.getQueryData(['purchase', 'A'])).toBeUndefined();
  expect(client.getQueryData(['concierge-home', 'A'])).toEqual({ kept: true });
  client.clear();
});

test('confirming sends its operation ID as the idempotency key and updates the same answer in place', async () => {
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
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'ANSWERED', confirmation: null } });
  const { result } = await withAnswer();
  await act(async () => { await result.current.act(result.current.turns[0].id, 'e1', 'property', { propertyId: 'p2' }); });
  expect(mockApi.ask.act.mock.calls.at(-1)[2]).toEqual({ propertyId: 'p2' });
});

test('an action that finishes after a home switch never lands in the new home', async () => {
  let finish!: (value: unknown) => void;
  mockApi.ask.act.mockReturnValueOnce(new Promise(r => { finish = r; }));
  const { result, rerender } = await withAnswer();
  let acting!: Promise<void>;
  await act(async () => { acting = result.current.act(result.current.turns[0].id, 'e1', 'confirm', { confirmationVersion: 1, consentConfirmed: true }); });
  await rerender({ home: 'B' });
  await act(async () => { finish({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED' } }); await acting; });
  expect(result.current.turns).toEqual([]);
});

test('a lost response leaves the answer waiting to be checked under the same operation', async () => {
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
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  let answer: unknown;
  await act(async () => { answer = await result.current.readInPlace({ message: 'Continue this guided journey.' }); });
  expect(mockApi.ask.createExecution).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: result.current.sessionId, propertyId: 'A', message: 'Continue this guided journey.' }));
  expect(answer).toEqual(expect.objectContaining({ executionId: 'e-journey' }));
  expect(result.current.turns).toEqual([]);
});

test('a read shown in place that settles after a home switch is dropped', async () => {
  const reply = deferred<{ status: number; data: unknown }>();
  mockApi.ask.createExecution.mockReturnValueOnce(reply.promise);
  const { result, rerender } = await renderHook(({ home }: { home: string }) => useConversation(home, 'user-1'), { initialProps: { home: 'A' } });
  let reading!: Promise<unknown>;
  await act(async () => { reading = result.current.readInPlace({ message: 'Continue this guided journey.' }); });
  await rerender({ home: 'B' });
  let answer: unknown;
  await act(async () => { reply.resolve({ status: 201, data: { executionId: 'e', sessionId: 's', question: 'q', status: 'ANSWERED', blocks: [] } }); answer = await reading; });
  expect(answer).toBeNull();
});

const stored = () => [...mockStore.entries()].filter(([key]) => key.startsWith('ctc.op.')).map(([, value]) => JSON.parse(value));
const { ApiError } = jest.requireActual('../api/errors');
const notFound = () => new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND');
const photo = { uri: 'file://a.jpg', mimeType: 'image/jpeg', name: 'a.jpg', size: 10 };
const confirmBody = { confirmationVersion: 1, consentConfirmed: true };

test('an action names the revision read with the answer on screen, not one read at the tap', async () => {
  const { result } = await withAnswer();
  // Another device edits the proposal after it was shown.
  mockApi.ask.revision.mockResolvedValue('0'.repeat(64));
  mockApi.ask.act.mockRejectedValueOnce(new ApiError('Reload', 409, 'ASK_MOBILE_CONFLICT'));
  mockApi.ask.execution.mockResolvedValueOnce({ ...pendingConfirm, confirmation: { ...pendingConfirm.confirmation, version: 2, title: 'Edited elsewhere' } });
  const id = result.current.turns[0].id;
  await act(async () => { await result.current.act(id, 'e1', 'confirm', confirmBody); });
  expect(mockApi.ask.act.mock.calls[0][3].expectedRevision).toBe('f'.repeat(64));
  expect(result.current.turns[0]).toMatchObject({ revision: '0'.repeat(64), answer: { confirmation: { title: 'Edited elsewhere' } }, work: { state: 'error' } });
});

test('an answer whose revision could not be read is shown again for review before anything is sent', async () => {
  mockApi.ask.revision.mockRejectedValueOnce(new ApiError('down', 503));
  const { result } = await withAnswer();
  const id = result.current.turns[0].id;
  await act(async () => { await result.current.act(id, 'e1', 'confirm', confirmBody); });
  expect(mockApi.ask.act).not.toHaveBeenCalled();
  expect(result.current.turns[0]).toMatchObject({ revision: 'f'.repeat(64), work: { state: 'error', message: expect.stringContaining('Review it') } });
});

test('an action is kept on the device before it is sent, without its body, and forgotten once settled', async () => {
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: pendingConfirm });
  mockApi.ask.execution.mockResolvedValueOnce(pendingConfirm);
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  await act(async () => { await result.current.send('Mark it done'); });
  let atSend: unknown[] = [];
  mockApi.ask.act.mockImplementationOnce(async () => { atSend = stored(); return { status: 200, data: { ...pendingConfirm, status: 'COMPLETED', confirmation: null } }; });
  await act(async () => { await result.current.act(result.current.turns[0].id, 'e1', 'confirm', confirmBody); });
  expect(atSend).toEqual([{
    operationId: mockApi.ask.act.mock.calls[0][3].operationId, kind: 'action', accountId: 'user-1', propertyId: 'A', resourceId: 'e1',
    sessionId: result.current.sessionId, operation: 'confirm', expectedRevision: 'f'.repeat(64), createdAt: expect.any(Number),
  }]);
  expect(stored()).toEqual([]);
});

test('an action with no record of it is never resent until the person tries again, then unchanged', async () => {
  const { result } = await withAnswer();
  const id = result.current.turns[0].id;
  mockApi.ask.act.mockRejectedValueOnce(new ApiError('Network', 'NETWORK'));
  mockApi.ask.operation.mockRejectedValue(notFound());
  await act(async () => { await result.current.act(id, 'e1', 'confirm', confirmBody); });
  await act(async () => { await result.current.checkAgainAction(id); });
  expect(mockApi.ask.act).toHaveBeenCalledTimes(1);
  expect(result.current.turns[0]).toMatchObject({ work: { state: 'unresolved' } });
  // A new intent is refused while this one is open.
  await act(async () => { await result.current.act(id, 'e1', 'cancel', {}); });
  expect(mockApi.ask.act).toHaveBeenCalledTimes(1);
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED', confirmation: null } });
  await act(async () => { await result.current.checkAgainAction(id, true); });
  expect(mockApi.ask.act.mock.calls[1]).toEqual(mockApi.ask.act.mock.calls[0]);
  expect(result.current.turns[0]).toMatchObject({ answer: { status: 'COMPLETED' }, work: undefined });
});

test('an upload answered 202 is settled from the ledger and the conversation’s own files', async () => {
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  mockApi.ask.uploadAttachment.mockResolvedValueOnce({ status: 202, data: { operationId: 'x', state: 'PENDING', httpStatus: null, target: 'attachment', resourceId: null, revision: null } });
  await act(async () => { await result.current.attach(photo); });
  expect(result.current.uploadState).toBe('pending');
  expect(result.current.attached).toEqual([]);
  expect(mockRemove).not.toHaveBeenCalledWith('tmp.jpg');
  mockApi.ask.operation.mockResolvedValueOnce({ operationId: 'x', state: 'ACCEPTED', httpStatus: 201, target: 'attachment', resourceId: 'att-9', revision: null });
  mockApi.ask.attachments.mockResolvedValueOnce({ attachments: [{ id: 'att-9', fileName: 'a.jpg', state: 'READY' }] });
  await act(async () => { await result.current.checkUpload(); });
  expect(result.current.attached).toEqual([{ id: 'att-9', name: 'a.jpg' }]);
  expect(result.current.uploadState).toBeNull();
  expect(mockRemove).toHaveBeenCalledWith('tmp.jpg');
});

test('a lost upload keeps its file, blocks another, and is retried only on request under the same operation', async () => {
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  mockApi.ask.uploadAttachment.mockRejectedValueOnce(new ApiError('Network', 'NETWORK'));
  mockApi.ask.operation.mockRejectedValue(notFound());
  await act(async () => { await result.current.attach(photo); });
  expect(result.current.uploadState).toBe('unresolved');
  expect(stored()).toMatchObject([{ kind: 'attachment', sessionId: result.current.sessionId }]);
  await act(async () => { await result.current.attach(photo); });
  await act(async () => { await result.current.checkUpload(); });
  expect(mockApi.ask.uploadAttachment).toHaveBeenCalledTimes(1);
  expect(mockRemove).not.toHaveBeenCalledWith('tmp.jpg');
  mockApi.ask.uploadAttachment.mockResolvedValueOnce({ status: 201, data: { id: 'att-1' } });
  await act(async () => { await result.current.retryUpload(); });
  const [first, second] = mockApi.ask.uploadAttachment.mock.calls.map(([form]) => (form as unknown as UploadForm)._parts);
  expect(second).toEqual(first);
  expect(result.current.attached).toEqual([{ id: 'att-1', name: 'a.jpg' }]);
  expect(mockRemove.mock.calls.filter(([uri]: unknown[]) => uri === 'tmp.jpg')).toHaveLength(1);
  expect(stored()).toEqual([]);
});

test('leaving a conversation hands over an unsettled action, but not while its request is still on the wire', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pendingOperations } = require('../state/pendingOperations');
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: pendingConfirm });
  mockApi.ask.execution.mockResolvedValueOnce(pendingConfirm);
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  await act(async () => { await result.current.send('Mark it done'); });
  let fail!: (error: unknown) => void;
  mockApi.ask.act.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  mockApi.ask.operation.mockRejectedValue(notFound());
  let acting!: Promise<void>;
  await act(async () => { acting = result.current.act(result.current.turns[0].id, 'e1', 'confirm', confirmBody); });
  const { operationId } = mockApi.ask.act.mock.calls[0][3];
  await act(async () => { result.current.newConversation(); });
  expect(pendingOperations.isLive(operationId)).toBe(true);
  await act(async () => { fail(new ApiError('Network', 'NETWORK')); await acting; });
  expect(pendingOperations.isLive(operationId)).toBe(false);
  expect(stored()).toHaveLength(1);
});

test('an action whose recovery entry cannot be saved is not sent, and can be tried again', async () => {
  const { result } = await withAnswer();
  const id = result.current.turns[0].id;
  for (const fault of ['write', 'read'] as const) {
    mockBroken[fault] = true;
    await act(async () => { await result.current.act(id, 'e1', 'confirm', confirmBody); });
    expect(mockApi.ask.act).not.toHaveBeenCalled();
    expect(result.current.turns[0]).toMatchObject({ revision: 'f'.repeat(64), work: { state: 'error', message: expect.stringContaining('wasn’t sent') } });
    mockBroken[fault] = false;
  }
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...pendingConfirm, status: 'COMPLETED', confirmation: null } });
  await act(async () => { await result.current.act(id, 'e1', 'confirm', confirmBody); });
  expect(result.current.turns[0]).toMatchObject({ answer: { status: 'COMPLETED' } });
});

test('a file whose recovery entry cannot be saved is not uploaded', async () => {
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  mockBroken.write = true;
  await act(async () => { await result.current.attach(photo); });
  expect(mockApi.ask.uploadAttachment).not.toHaveBeenCalled();
  expect(result.current).toMatchObject({ uploading: false, uploadState: null, uploadError: expect.stringContaining('wasn’t sent') });
  mockBroken.write = false;
  mockApi.ask.uploadAttachment.mockResolvedValueOnce({ status: 201, data: { id: 'att-1' } });
  await act(async () => { await result.current.attach(photo); });
  expect(result.current.attached).toHaveLength(1);
});

test('after a restart, an answer with an unsettled action takes no second one; another answer still does', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pendingOperations } = require('../state/pendingOperations');
  await pendingOperations.save({ operationId: 'before', kind: 'action', accountId: 'user-1', propertyId: 'A', resourceId: 'e1', sessionId: 's', operation: 'confirm', createdAt: Date.now() });
  pendingOperations.release('before');
  const other = { ...pendingConfirm, executionId: 'e2' };
  mockApi.ask.session.mockResolvedValueOnce({ executions: [pendingConfirm, other] });
  mockApi.ask.attachments.mockResolvedValueOnce({ attachments: [] });
  mockApi.ask.execution.mockImplementation(async (id: string) => (id === 'e1' ? pendingConfirm : other));
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  await act(async () => { await result.current.openSession('s'); });
  await act(async () => { await result.current.act('e1', 'e1', 'confirm', confirmBody); });
  expect(mockApi.ask.act).not.toHaveBeenCalled();
  expect(result.current.turns[0]).toMatchObject({ work: { state: 'error', message: expect.stringContaining('hasn’t been confirmed yet') } });
  mockApi.ask.act.mockResolvedValueOnce({ status: 200, data: { ...other, status: 'COMPLETED', confirmation: null } });
  await act(async () => { await result.current.act('e2', 'e2', 'confirm', confirmBody); });
  expect(mockApi.ask.act).toHaveBeenCalledTimes(1);
});

test('a conversation load that another one overtakes does not count as opened', async () => {
  const slow = deferred<{ executions: unknown[] }>();
  mockApi.ask.session.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ executions: [] });
  mockApi.ask.attachments.mockResolvedValueOnce({ attachments: [] }).mockRejectedValueOnce(new ApiError('down', 503));
  const { result } = await renderHook(() => useConversation('A', 'user-1'));
  let first!: Promise<unknown>;
  await act(async () => { first = result.current.openSession('s1'); });
  await act(async () => { expect(await result.current.openSession('s2')).toEqual({ opened: true, files: true }); });
  await act(async () => { slow.resolve({ executions: [] }); expect(await first).toEqual({ opened: false, files: false }); });
  mockApi.ask.session.mockResolvedValueOnce({ executions: [] });
  await act(async () => { expect(await result.current.openSession('s3')).toEqual({ opened: true, files: false }); });
});
