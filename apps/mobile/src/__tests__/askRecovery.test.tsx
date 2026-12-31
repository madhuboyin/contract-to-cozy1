import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { review } from './fixtures/intake';

const mockStore = new Map<string, string>();
jest.mock('../ask/ConsideredHomes', () => ({ ConsideredHomes: () => null }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => { mockStore.set(k, v); },
  deleteItemAsync: async (k: string) => { mockStore.delete(k); },
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Redirect: () => null, useFocusEffect: () => undefined }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaInsetsContext: jest.requireActual('react').createContext(null), SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { remove: async () => undefined } }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
jest.mock('../ask/FrontPorch', () => ({ FrontPorch: () => null }));
jest.mock('../ask/SessionDrawer', () => ({ SessionDrawer: () => null }));
const mockUser = { id: 'u1', firstName: 'Sam', lastName: 'Lee' };
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ user: mockUser }) }));
const mockHome = { id: 'A', name: 'Home' };
jest.mock('../home/HomeProvider', () => ({ homeLabel: () => 'Home', useHomes: () => ({ status: 'ready', homes: [mockHome], selected: mockHome, needsChoice: false }) }));
const mockApi = {
  ask: { operation: jest.fn(), session: jest.fn(), attachments: jest.fn(), createExecution: jest.fn() },
  intake: { config: jest.fn(), view: jest.fn(), revision: jest.fn() },
};
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { ApiError } = require('../api/errors');
const { pendingOperations } = require('../state/pendingOperations');
const { intakeConfig } = require('./fixtures/intake');
const Ask = require('../../app/(app)/ask').default;
/* eslint-enable @typescript-eslint/no-require-imports */

const leftBehind = async (over: Record<string, unknown>) => {
  await pendingOperations.save({ operationId: 'op-1', accountId: 'u1', propertyId: 'A', resourceId: null, operation: 'x', createdAt: Date.now(), ...over });
  pendingOperations.release('op-1');
};
const saved = async () => (await pendingOperations.list('u1', 'A')).length;
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };
const down = () => new ApiError('down', 503);

beforeEach(async () => {
  await pendingOperations.clear();
  for (const fn of [...Object.values(mockApi.ask), ...Object.values(mockApi.intake)]) fn.mockReset();
  mockApi.intake.config.mockResolvedValue(intakeConfig);
  mockApi.intake.revision.mockResolvedValue('r'.repeat(64));
  mockApi.ask.operation.mockResolvedValue({ operationId: 'op-1', state: 'UNKNOWN', httpStatus: null, target: 'x', resourceId: null, revision: null });
});

test('a file’s notice stays until the file is on screen', async () => {
  await leftBehind({ kind: 'step', resourceId: 'r1' });
  mockApi.intake.view.mockRejectedValueOnce(down());
  await render(<Ask />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open the file' })).toBeTruthy());
  await press('Open the file');
  await waitFor(() => expect(screen.getByText(/could not be opened/)).toBeTruthy());
  expect(await saved()).toBe(1);
  await press('Close');
  mockApi.intake.view.mockResolvedValue(review);
  await press('Open the file');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Open the file' })).toBeNull());
  expect(await saved()).toBe(0);
  // Seen, so its steps are available again.
  expect(screen.getAllByRole('button', { name: 'Accept' }).length).toBeGreaterThan(0);
});

test('a shared file’s notice stays until the conversation’s files were read', async () => {
  await leftBehind({ kind: 'attachment', sessionId: 's1' });
  mockApi.ask.session.mockRejectedValueOnce(down()).mockResolvedValue({ executions: [] });
  mockApi.ask.attachments.mockRejectedValueOnce(down()).mockResolvedValue({ attachments: [] });
  await render(<Ask />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open the conversation' })).toBeTruthy());
  await press('Open the conversation');
  expect(await saved()).toBe(1);
  await press('Open the conversation');
  expect(await saved()).toBe(1);
  await press('Open the conversation');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Open the conversation' })).toBeNull());
  expect(await saved()).toBe(0);
});

test('an unconfirmed upload’s notice stays until the documents are shown', async () => {
  await leftBehind({ kind: 'upload' });
  mockApi.ask.createExecution.mockRejectedValueOnce(new ApiError('busy', 429));
  await render(<Ask />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Show my documents' })).toBeTruthy());
  await press('Show my documents');
  expect(await saved()).toBe(1);
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: { executionId: 'e', sessionId: 's', question: 'q', status: 'ANSWERED', blocks: [] } });
  await press('Show my documents');
  await act(async () => undefined);
  expect(await saved()).toBe(0);
});

test('from an answer, one tap goes back to the home screen, which has no such button of its own', async () => {
  await render(<Ask />);
  expect(screen.queryByRole('button', { name: 'Home screen' })).toBeNull();
  mockApi.ask.createExecution.mockResolvedValueOnce({ status: 201, data: { executionId: 'e', sessionId: 's', question: 'What is due?', status: 'ANSWERED', blocks: [] } });
  await fireEvent.changeText(screen.getByPlaceholderText('Ask about your home'), 'What is due?');
  await press('Send');
  expect(await screen.findByText('What is due?')).toBeTruthy();
  await press('Home screen');
  expect(screen.queryByText('What is due?')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Home screen' })).toBeNull();
});
