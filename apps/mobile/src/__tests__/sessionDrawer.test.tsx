// Phase 1 review: the conversation drawer only ever shows the selected home's conversations.
import { render, screen, waitFor } from '@testing-library/react-native';

const mockRecent = jest.fn();
jest.mock('../services', () => ({ api: { ask: { recentSessions: (...args: unknown[]) => mockRecent(...args), updateSession: jest.fn(), deleteSession: jest.fn() } } }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SessionDrawer } = require('../ask/SessionDrawer');

const row = (id: string, title: string) => ({ sessionId: id, title, pinned: false, lastActiveAt: '2026-12-29T00:00:00Z', executionCount: 1 });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const props = { visible: true, activeSessionId: 's', onClose: () => undefined, onOpen: () => undefined, onNew: () => undefined, onActiveRemoved: () => undefined };

beforeEach(() => mockRecent.mockReset());

test('a late response from the previous home never replaces the new home\'s list', async () => {
  const homeA = deferred<unknown>();
  const homeB = deferred<unknown>();
  mockRecent.mockImplementation((propertyId: string) => (propertyId === 'A' ? homeA.promise : homeB.promise));
  const view = await render(<SessionDrawer {...props} propertyId="A" />);
  await view.rerender(<SessionDrawer {...props} propertyId="B" />);
  homeB.resolve({ items: [row('b1', 'Home B roof')], pinned: [], nextCursor: null });
  await waitFor(() => expect(screen.getByText('Home B roof')).toBeTruthy());
  homeA.resolve({ items: [row('a1', 'Home A boiler')], pinned: [], nextCursor: null });
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(screen.queryByText('Home A boiler')).toBeNull();
  expect(screen.getByText('Home B roof')).toBeTruthy();
});

test('switching homes clears the previous home\'s rows before the new list arrives', async () => {
  mockRecent.mockResolvedValueOnce({ items: [row('a1', 'Home A boiler')], pinned: [], nextCursor: null });
  const view = await render(<SessionDrawer {...props} propertyId="A" />);
  await waitFor(() => expect(screen.getByText('Home A boiler')).toBeTruthy());
  mockRecent.mockReturnValueOnce(new Promise(() => undefined));
  await view.rerender(<SessionDrawer {...props} propertyId="B" />);
  await waitFor(() => expect(screen.queryByText('Home A boiler')).toBeNull());
});
