import { act, renderHook } from '@testing-library/react-native';

let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + ++mockId }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { toJpeg: async () => 'tmp.jpg', sizeOf: async () => 100, remove: async () => undefined } }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
const mockApi = { ask: { session: jest.fn(), uploadAttachment: jest.fn() } };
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
