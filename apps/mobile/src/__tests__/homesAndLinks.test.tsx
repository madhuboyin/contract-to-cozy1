import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import fixtures from './fixtures/askResponses.json';
import { OnlineContext } from '../state/connection';
import { purgeAll } from '../state/purge';
import { onReconnect, runReconnect } from '../state/resume';

jest.mock('expo-secure-store', () => ({ getItemAsync: async () => 'B', setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }));
jest.mock('../config', () => ({ WEB_URL: 'https://contracttocozy.com' }));
const mockList = jest.fn();
jest.mock('../services', () => ({ api: { properties: { list: mockList } } }));
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ phase: 'signedIn' }) }));
const mockDismissTo = jest.fn();
let mockPath = '/settings';
jest.mock('expo-router', () => ({ router: { dismissTo: mockDismissTo }, usePathname: () => mockPath }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { HomeProvider, useHomes } = require('../home/HomeProvider');
const { DestinationGuide } = require('../links/DestinationGuide');
const { pendingDestination } = require('../links/pendingDestination');
const { redirectSystemPath } = require('../../app/+native-intent');
const { Thread } = require('../ask/Thread');
const { decodeExecution } = require('../ask/decode');
/* eslint-enable @typescript-eslint/no-require-imports */

const homes = (...ids: string[]) => ids.map(id => ({ id, name: id }));
const Selected = () => { const h = useHomes(); return <Text>{`${h.status}:${h.selected?.id ?? 'none'}:${h.homes.length}`}</Text>; };
const show = () => render(<HomeProvider><Selected /><DestinationGuide /></HomeProvider>);
beforeEach(() => { mockList.mockReset(); mockDismissTo.mockReset(); pendingDestination.clear(); });

test('after a reconnect a home they lost is deselected; a list that can’t be read changes nothing', async () => {
  mockList.mockResolvedValueOnce(homes('A', 'B', 'C')).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(homes('A', 'C'));
  await show();
  await waitFor(() => expect(screen.getByText('ready:B:3')).toBeTruthy());
  const later = jest.fn();
  const off = onReconnect('data', later);
  let confirmed: boolean | undefined;
  await act(async () => { confirmed = await runReconnect(() => true); });
  expect(screen.getByText('ready:B:3')).toBeTruthy();
  // Not confirmed, so nothing after it runs.
  expect(confirmed).toBe(false);
  expect(later).not.toHaveBeenCalled();
  await act(async () => { confirmed = await runReconnect(() => true); });
  expect(confirmed).toBe(true);
  expect(later).toHaveBeenCalledTimes(1);
  off();
  expect(screen.getByText('ready:none:2')).toBeTruthy();
});

test('a homes list that arrives after sign-out is dropped', async () => {
  let arrive!: (v: unknown) => void;
  mockList.mockResolvedValueOnce(homes('A', 'B')).mockReturnValueOnce(new Promise(r => { arrive = r; }));
  await show();
  await waitFor(() => expect(screen.getByText('ready:B:2')).toBeTruthy());
  let running!: Promise<unknown>;
  await act(async () => { running = runReconnect(() => true); await purgeAll(); });
  await act(async () => { arrive(homes('A', 'B')); await running; });
  expect(screen.getByText('loading:none:0')).toBeTruthy();
});

test('an Ask link waits instead of becoming a route, and brings Ask forward', async () => {
  mockList.mockResolvedValueOnce(homes('A', 'B'));
  await show();
  await waitFor(() => expect(screen.getByText('ready:B:2')).toBeTruthy());
  const url = 'https://contracttocozy.com/app/ask?propertyId=A';
  await act(async () => { expect(redirectSystemPath({ path: url, initial: false })).toBeNull(); });
  expect(pendingDestination.current().destination).toMatchObject({ kind: 'link', propertyId: 'A' });
  expect(mockDismissTo).toHaveBeenCalledWith('/ask');
  expect(redirectSystemPath({ path: url, initial: true })).toBe('/');
  expect(redirectSystemPath({ path: 'https://contracttocozy.com/dashboard/ask', initial: false })).toBe('https://contracttocozy.com/dashboard/ask');
});

test('offline, an answer waiting for confirmation cannot be confirmed or cancelled', async () => {
  const confirm = Object.values(fixtures as Record<string, unknown>).map(raw => { try { return decodeExecution(raw, Date.parse('2026-12-29T15:00:00Z')); } catch { return null; } })
    .find(a => a?.captures.length || a?.confirmation);
  expect(confirm).toBeTruthy();
  const onAct = jest.fn();
  const draw = (online: boolean) => (
    <OnlineContext.Provider value={online}>
      <Thread header={null} homes={[]} onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} onAct={onAct} turns={[{ id: 't', question: 'q', state: 'answer', answer: confirm }]} />
    </OnlineContext.Provider>
  );
  const enabled = () => screen.queryAllByRole('button').filter(b => !b.props.accessibilityState?.disabled).map(b => b.props.accessibilityLabel);
  const { rerender } = await render(draw(true));
  const before = enabled().length;
  expect(before).toBeGreaterThan(0);
  await rerender(draw(false));
  expect(enabled()).toEqual([]);
});
