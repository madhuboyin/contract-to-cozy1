import { act, renderHook } from '@testing-library/react-native';

let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + ++mockId }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { toJpeg: async () => 'tmp.jpg', sizeOf: async () => 100, remove: async () => undefined } }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, failed: () => undefined } }));
const mockApi = { ask: { session: jest.fn(), uploadAttachment: jest.fn(), attachments: jest.fn(), deleteAttachment: jest.fn(), createExecution: jest.fn() } };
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
