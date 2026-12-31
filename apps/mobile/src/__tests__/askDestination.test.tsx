import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { ApiError } from '../api/errors';
import { OnlineContext } from '../state/connection';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null, setItemAsync: async (k: string, v: string) => { mockStore.set(k, v); }, deleteItemAsync: async (k: string) => { mockStore.delete(k); },
}));
let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `id-${++mockId}` }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaInsetsContext: jest.requireActual('react').createContext(null), SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { remove: async () => undefined } }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
jest.mock('../observability/telemetry', () => ({ record: () => undefined }));
jest.mock('../ask/FrontPorch', () => ({ FrontPorch: () => null }));
let mockDrawer: { onNew(): void };
jest.mock('../ask/SessionDrawer', () => ({ SessionDrawer: (props: typeof mockDrawer) => { mockDrawer = props; return null; } }));
const mockVoice = { hear: (_: unknown): void => undefined, abort: jest.fn() };
let mockBlur: (() => void) | undefined;
jest.mock('expo-router', () => ({ router: { push() {} }, Redirect: () => null, useFocusEffect: (e: () => () => void) => { mockBlur = e(); } }));
jest.mock('expo-speech-recognition', () => ({ ExpoSpeechRecognitionModule: { requestPermissionsAsync: async () => ({ granted: true }), isRecognitionAvailable: () => true, start() {}, stop() {}, abort: () => mockVoice.abort(),
  addListener: (name: string, l: (e: unknown) => void) => { if (name === 'result') mockVoice.hear = l; return { remove() {} }; } } }));
jest.mock('../ask/ConsideredHomes', () => ({ ConsideredHomes: () => null }));
jest.mock('../intake/IntakeSheet', () => ({ IntakeSheet: () => null }));
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'u1', firstName: 'Sam', lastName: 'Lee' } }) }));
type Home = { id: string; name: string };
const mockA = { id: 'A', name: 'Lake house' }; const mockB = { id: 'B', name: 'City flat' };
let mockHomes: { homes: Home[]; selected: Home; select: jest.Mock; refresh: jest.Mock };
jest.mock('../home/HomeProvider', () => ({ homeLabel: (h: Home) => h.name, useHomes: () => ({ status: 'ready', needsChoice: false, ...mockHomes }) }));
const mockApi = { ask: { operation: jest.fn(), session: jest.fn(), attachments: jest.fn(), createExecution: jest.fn(), execution: jest.fn(), openNotification: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { pendingDestination } = require('../links/pendingDestination');
const AskScreen = require('../../app/(app)/ask').default;
/* eslint-enable @typescript-eslint/no-require-imports */

let setOnline: (on: boolean) => void;
function App() {
  const [selected, select] = useState<Home>(mockHomes.selected);
  const [online, set] = useState(true);
  setOnline = set;
  mockHomes = { ...mockHomes, selected, select: jest.fn(async (h: Home) => select(h)) };
  return <OnlineContext.Provider value={online}><AskScreen /></OnlineContext.Provider>;
}
const answer = (executionId: string, question: string, home = 'A') => ({ executionId, sessionId: 's1', question, status: 'ANSWERED', blocks: [], property: { id: home, label: 'x' } });
const tap = (id: string, propertyId: string | null = 'A') => act(async () => { pendingDestination.tap(id, { kind: 'notification', propertyId, notificationId: 'n1' }); });
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };
let nth = 0;

beforeEach(() => {
  pendingDestination.clear();
  for (const fn of Object.values(mockApi.ask)) fn.mockReset();
  mockHomes = { homes: [mockA, mockB], selected: mockA, select: jest.fn(), refresh: jest.fn(async () => [mockA, mockB]) };
  mockApi.ask.attachments.mockResolvedValue({ attachments: [] });
  mockApi.ask.createExecution.mockImplementation(async (body: { message: string; sessionId: string; propertyId: string }) => ({ status: 201, data: { ...answer(`e${++nth}`, body.message, body.propertyId), sessionId: body.sessionId } }));
  mockApi.ask.openNotification.mockResolvedValue({ outcome: 'AVAILABLE', propertyId: 'A', destination: { kind: 'QUESTION', question: 'Show me my warranties.' } });
});

test('a tap that waited for sign-in is asked once, in a new conversation, and keeps what was being typed', async () => {
  await tap('t1');
  await render(<App />);
  await waitFor(() => expect(screen.getByText('Show me my warranties.')).toBeTruthy());
  const first = mockApi.ask.createExecution.mock.calls[0][0].sessionId;
  await fireEvent.changeText(screen.getByLabelText('Ask Cozy a question'), 'half a question');
  await tap('t1');
  expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(1);
  await tap('t2');
  await waitFor(() => expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(2));
  const second = mockApi.ask.createExecution.mock.calls[1][0].sessionId;
  expect(second).not.toBe(first);
  expect(pendingDestination.current()).toBeNull();
  expect(screen.getByLabelText('Ask Cozy a question').props.value).toBe('half a question');
  // What they ask next belongs to the conversation on screen.
  await press('Send');
  await waitFor(() => expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(3));
  expect(mockApi.ask.createExecution.mock.calls[2][0]).toMatchObject({ sessionId: second, message: 'half a question' });
});

test('another home is opened only after the person agrees, and the question goes to that home', async () => {
  mockApi.ask.openNotification.mockResolvedValue({ outcome: 'AVAILABLE', propertyId: 'B', destination: { kind: 'QUESTION', question: 'Show my home briefing.' } });
  await render(<App />);
  await tap('t3', 'B');
  expect(screen.getByText(/This is about City flat/)).toBeTruthy();
  expect(mockApi.ask.openNotification).not.toHaveBeenCalled();
  await press('Switch home');
  await waitFor(() => expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(1));
  expect(mockApi.ask.createExecution.mock.calls[0][0]).toMatchObject({ propertyId: 'B', message: 'Show my home briefing.' });
  expect(screen.getByText('Show my home briefing.')).toBeTruthy();
});

test('staying put opens nothing', async () => {
  await render(<App />);
  await tap('t4', 'B');
  await press('Stay here');
  expect(screen.queryByText(/City flat/)).toBeNull();
  expect(mockApi.ask.openNotification).not.toHaveBeenCalled();
  expect(pendingDestination.current()).toBeNull();
});

test('a home that is not theirs gets a safe return to Ask, with nothing disclosed or read', async () => {
  await render(<App />);
  await tap('t5', 'Z');
  await waitFor(() => expect(screen.getByText(/That isn’t available/)).toBeTruthy());
  expect(mockHomes.refresh).toHaveBeenCalled();
  expect(mockApi.ask.openNotification).not.toHaveBeenCalled();
  await press('Back to Ask');
  expect(screen.queryByText(/That isn’t available/)).toBeNull();
});

test('a failed read can be tried again; a conversation opens at its answer', async () => {
  mockApi.ask.openNotification.mockRejectedValueOnce(new ApiError('down', 503))
    .mockResolvedValue({ outcome: 'AVAILABLE', propertyId: 'A', destination: { kind: 'CONVERSATION', sessionId: 's1', executionId: 'x2' } });
  mockApi.ask.execution.mockResolvedValue(answer('x2', 'Second'));
  mockApi.ask.session.mockResolvedValue({ executions: [answer('x1', 'First'), answer('x2', 'Second')] });
  await render(<App />);
  await tap('t6');
  await waitFor(() => expect(screen.getByText(/couldn’t open that just now/)).toBeTruthy());
  await press('Try again');
  await waitFor(() => expect(screen.getByText('Second')).toBeTruthy());
  expect(screen.getByText('First')).toBeTruthy();
  expect(mockApi.ask.createExecution).not.toHaveBeenCalled();
});

test('offline, nothing is sent or queued, and writing still works', async () => {
  await render(<App />);
  await act(async () => { setOnline(false); });
  expect(screen.getByText(/You’re offline/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Ask Cozy a question'), 'later');
  expect(screen.getByRole('button', { name: 'Send' }).props.accessibilityState.disabled).toBe(true);
  await press('Send');
  await act(async () => { setOnline(true); });
  expect(mockApi.ask.createExecution).not.toHaveBeenCalled();
  await press('Send');
  await waitFor(() => expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(1));
});

test('a tap while sending is off waits, then opens once', async () => {
  await render(<App />);
  await act(async () => { setOnline(false); });
  await tap('t7');
  expect(mockApi.ask.openNotification).not.toHaveBeenCalled();
  await act(async () => { setOnline(true); });
  await waitFor(() => expect(mockApi.ask.createExecution).toHaveBeenCalledTimes(1));
});

test('speech stops with a new conversation, and when another screen opens', async () => {
  await render(<App />);
  const say = (transcript: string) => act(async () => { mockVoice.hear({ isFinal: false, results: [{ transcript }] }); });
  const box = () => screen.getByLabelText('Ask Cozy a question').props.value;
  await press('Ask by voice');
  await say('about the roof');
  expect(box()).toBe('about the roof');
  await act(async () => { mockDrawer.onNew(); });
  await say('about the roof leak');
  expect(box()).toBe('');
  expect(mockVoice.abort).toHaveBeenCalledTimes(1);
  await render(<App />);
  await press('Ask by voice');
  await act(async () => { mockBlur!(); });
  expect(mockVoice.abort).toHaveBeenCalledTimes(2);
});
