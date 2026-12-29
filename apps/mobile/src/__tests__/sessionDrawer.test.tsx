// Phase 1 review: the conversation drawer only ever shows the selected home's conversations.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockRecent = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../services', () => ({ api: { ask: { recentSessions: (...args: unknown[]) => mockRecent(...args), updateSession: (...args: unknown[]) => mockUpdate(...args), deleteSession: jest.fn() } } }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SessionDrawer } = require('../ask/SessionDrawer');

const row = (id: string, title: string) => ({ sessionId: id, title, pinned: false, lastActiveAt: '2026-12-29T00:00:00Z', executionCount: 1 });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const props = { visible: true, activeSessionId: 's', onClose: () => undefined, onOpen: () => undefined, onNew: () => undefined, onActiveRemoved: () => undefined };

beforeEach(() => { mockRecent.mockReset(); mockUpdate.mockReset(); });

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

test('an archive that finishes after a home switch neither reloads the old home nor closes the open conversation', async () => {
  const archiving = deferred<unknown>();
  mockUpdate.mockReturnValue(archiving.promise);
  mockRecent.mockImplementation(async (propertyId: string) => (propertyId === 'A'
    ? { items: [row('s', 'Home A boiler')], pinned: [], nextCursor: null }
    : { items: [row('b1', 'Home B roof')], pinned: [], nextCursor: null }));
  const onActiveRemoved = jest.fn();
  const view = await render(<SessionDrawer {...props} onActiveRemoved={onActiveRemoved} propertyId="A" />);
  await waitFor(() => expect(screen.getByText('Home A boiler')).toBeTruthy());
  await fireEvent.press(screen.getByLabelText('More options for Home A boiler'));
  await fireEvent.press(screen.getByText('Archive'));
  await view.rerender(<SessionDrawer {...props} onActiveRemoved={onActiveRemoved} propertyId="B" />);
  await waitFor(() => expect(screen.getByText('Home B roof')).toBeTruthy());
  const loadsBefore = mockRecent.mock.calls.length;
  archiving.resolve({});
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockRecent.mock.calls.length).toBe(loadsBefore);
  expect(onActiveRemoved).not.toHaveBeenCalled();
  expect(screen.getByText('Home B roof')).toBeTruthy();
});

test('an archive that finishes after another conversation was opened leaves that conversation alone', async () => {
  const archiving = deferred<unknown>();
  mockUpdate.mockReturnValue(archiving.promise);
  mockRecent.mockResolvedValue({ items: [row('s', 'Boiler'), row('b', 'Roof')], pinned: [], nextCursor: null });
  const onActiveRemoved = jest.fn();
  const view = await render(<SessionDrawer {...props} activeSessionId="s" onActiveRemoved={onActiveRemoved} propertyId="A" />);
  await waitFor(() => expect(screen.getByText('Boiler')).toBeTruthy());
  await fireEvent.press(screen.getByLabelText('More options for Boiler'));
  await fireEvent.press(screen.getByText('Archive'));
  await view.rerender(<SessionDrawer {...props} activeSessionId="b" onActiveRemoved={onActiveRemoved} propertyId="A" />);
  archiving.resolve({});
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(onActiveRemoved).not.toHaveBeenCalled();
});

test('archiving the conversation that is still open closes it', async () => {
  mockUpdate.mockResolvedValue({});
  mockRecent.mockResolvedValue({ items: [row('s', 'Boiler')], pinned: [], nextCursor: null });
  const onActiveRemoved = jest.fn();
  await render(<SessionDrawer {...props} activeSessionId="s" onActiveRemoved={onActiveRemoved} propertyId="A" />);
  await waitFor(() => expect(screen.getByText('Boiler')).toBeTruthy());
  await fireEvent.press(screen.getByLabelText('More options for Boiler'));
  await fireEvent.press(screen.getByText('Archive'));
  await waitFor(() => expect(onActiveRemoved).toHaveBeenCalledTimes(1));
});
