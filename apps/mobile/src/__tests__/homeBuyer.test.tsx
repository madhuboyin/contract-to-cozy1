// Home Buyer review, step 1 (2027-01-01): the way in without a home, the purchase on the home screen and in Explore.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ApiError } from '../api/errors';
import { purgeAll } from '../state/purge';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({ getItemAsync: async (k: string) => mockStore.get(k) ?? null, setItemAsync: async (k: string, v: string) => { mockStore.set(k, v); }, deleteItemAsync: async (k: string) => { mockStore.delete(k); } }));
const mockList = jest.fn();
const mockConcierge = jest.fn();
const mockPurchase = jest.fn();
const mockConsidered = jest.fn();
const mockRecent = jest.fn(async (..._: unknown[]) => ({ items: [], pinned: [], nextCursor: null }));
jest.mock('../services', () => ({ api: { properties: { list: () => mockList() }, ask: {
  conciergeHome: () => mockConcierge(), purchase: (...a: unknown[]) => mockPurchase(...a), consideredHomes: () => mockConsidered(), recentSessions: (...a: unknown[]) => mockRecent(...a),
  homeWeek: async () => ({ lines: [], unread: [] }),
} } }));
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ phase: 'signedIn' }) }));
const mockRouter = { replace: jest.fn(), push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({ router: mockRouter }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { HomeProvider, useHomes } = require('../home/HomeProvider');
const Homes = require('../../app/(app)/homes').default;
const { BuyerPorch } = require('../ask/BuyerPorch');
const { FrontPorch } = require('../ask/FrontPorch');
const { ExploreScreen, forgetExplorePlace } = require('../ask/Explore');
const { SessionDrawer } = require('../ask/SessionDrawer');
const { Composer } = require('../ask/Composer');
const { purchaseCard } = require('../ask/buying');
const { sendAskMessage } = require('../ask/send');
/* eslint-enable @typescript-eslint/no-require-imports */

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const client = (node: React.ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>{node}</QueryClientProvider>;
const State = () => { const h = useHomes(); return <Text>{`${h.status}:${h.selected?.id ?? 'none'}:${h.shopping}:${h.needsChoice}`}</Text>; };
const homes = (...ids: string[]) => ids.map(id => ({ id, name: id }));
const plan = (over = {}) => ({ recentOwner: null, overview: { journey: { status: 'ACTIVE', stage: 'DUE_DILIGENCE', targetCloseDate: '2027-02-10T00:00:00.000Z', progress: { completed: 4, total: 16, percent: 25 }, ...over }, nextAction: { title: 'Order the appraisal' } } });
const owned = { overview: null, recentOwner: { journey: { stage: 'MOVE_IN', progress: { resolved: 2, total: 8, percent: 25 } } } };
const view = (ownershipState: string, items: unknown[] = []) => ({ journeyContext: { state: 'AVAILABLE', ownershipState }, priorityList: { state: items.length ? 'ACTION_REQUIRED' : 'NO_ACTION', items }, discoveryTopics: [], capabilityGroups: [] });
const porch = async () => {
  const onPrompt = jest.fn();
  await render(client(<FrontPorch firstName="Sam" propertyId="p1" homeName="Oak St" insets={{ top: 0, bottom: 0 }} onHome={jest.fn()} onPrompt={onPrompt} />));
  return onPrompt;
};

beforeEach(() => { mockStore.clear(); forgetExplorePlace(); [mockList, mockConcierge, mockPurchase, mockConsidered, ...Object.values(mockRouter)].forEach(m => m.mockReset()); mockRecent.mockClear(); });

describe('looking to buy', () => {
  test('someone with no home can start without an address; it is remembered, and signing out forgets it', async () => {
    mockList.mockResolvedValue([]);
    await render(<HomeProvider><State /><Homes /></HomeProvider>);
    await screen.findByText('ready:none:false:false');
    expect(screen.queryByLabelText('Street address')).toBeNull();
    await press(/^I’m looking to buy/);
    await screen.findByText('ready:none:true:false');
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/ask'));
    await screen.unmount();
    await render(<HomeProvider><State /></HomeProvider>);
    await screen.findByText('ready:none:true:false');
    await act(async () => { await purgeAll(); });
    expect([...mockStore.values()]).not.toContain('looking-to-buy');
  });

  test('someone with homes can look for another, and choosing a home ends it', async () => {
    mockList.mockResolvedValue(homes('A', 'B'));
    mockStore.set('ctc.home', 'A');
    await render(<HomeProvider><State /><Homes /></HomeProvider>);
    await screen.findByText('ready:A:false:false');
    await press(/^Looking to buy/);
    await screen.findByText('ready:none:true:false');
    await press(/^B\b(?!ack)/);
    await screen.findByText('ready:B:false:false');
    expect(mockStore.get('ctc.home')).toBe('B');
  });

  test('a question about no home says so to the server; one about a home never does', async () => {
    const createExecution = jest.fn(async (_: Record<string, unknown>) => ({ status: 201, data: { executionId: 'e', sessionId: 's', question: 'q', status: 'ANSWERED', blocks: [] } }));
    const api = { createExecution, operation: jest.fn(), execution: jest.fn() };
    await sendAskMessage(api, { operationId: 'o', sessionId: 's', message: 'What can I afford?', propertyId: null });
    expect(createExecution).toHaveBeenLastCalledWith(expect.objectContaining({ propertyId: null, lifecycleMode: 'PROSPECTIVE_BUYER' }));
    await sendAskMessage(api, { operationId: 'o2', sessionId: 's', message: 'What is overdue?', propertyId: 'p1' });
    expect(createExecution.mock.calls[1][0]).not.toHaveProperty('lifecycleMode');
  });

  test('its home screen names the homes being considered and asks general questions; the list failing is said', async () => {
    mockConsidered.mockResolvedValueOnce([{ id: 'c1', label: 'Elm St', facts: {} }]).mockRejectedValue(new ApiError('down', 500));
    const onPrompt = jest.fn(); const onConsidered = jest.fn();
    const props = { firstName: 'Sam', accountId: 'u', insets: { top: 0, bottom: 0 }, onHome: jest.fn(), onPrompt, onConsidered };
    await render(client(<BuyerPorch {...props} />));
    await screen.findByText('Elm St');
    await press('Open home or add another');
    expect(onConsidered).toHaveBeenCalled();
    await press('What can I afford?');
    expect(onPrompt).toHaveBeenCalledWith({ message: 'What can I afford?' });
    await screen.unmount();
    await render(client(<BuyerPorch {...props} />));
    await screen.findByText(/couldn’t load them/);
  });

  test('its conversations are the ones about no home, and there is no file to attach or home to explore', async () => {
    await render(client(<SessionDrawer visible propertyId={null} activeSessionId="s" onClose={jest.fn()} onOpen={jest.fn()} onNew={jest.fn()} onActiveRemoved={jest.fn()} onAsk={jest.fn()} />));
    await waitFor(() => expect(mockRecent).toHaveBeenCalledWith(null, expect.anything()));
    expect(screen.queryByText('More ideas')).toBeNull();
    await screen.unmount();
    const onConsidered = jest.fn();
    await render(<Composer draft="" onDraft={jest.fn()} onSend={jest.fn()} onConsidered={onConsidered} placeholder="Ask about buying a home" homeName="Looking to buy" attached={[]} onDetach={jest.fn()} uploading={false} disabled={false} uploadError={null} />);
    expect(screen.queryByRole('button', { name: 'Attach a photo or PDF' })).toBeNull();
    await press('Homes I’m considering');
    expect(onConsidered).toHaveBeenCalled();
  });
});

describe('the purchase on the home screen', () => {
  test('says where it stands and what is next, and each button names its operation', async () => {
    mockConcierge.mockResolvedValue(view('UNDER_CONTRACT'));
    mockPurchase.mockResolvedValue(plan());
    const ask = await porch();
    await screen.findByText('Inspection and loan');
    for (const text of ['Target closing Feb 10, 2027', '4 of 16 steps done', 'Next: Order the appraisal']) expect(screen.getByText(text)).toBeTruthy();
    for (const [label, operationId] of [['My next step', 'BUYER_PLAN_STATUS'], ['Deadlines', 'BUYER_DEADLINES'], ['Inspection findings', 'BUYER_INSPECTION_REVIEW']]) {
      await press(label);
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ launchContext: { surface: 'MOBILE_ASK', operationId } }));
    }
    expect(screen.queryByText('Plan your purchase')).toBeNull();
    await press('All buying tools');
    await press('Loan estimates');
    await waitFor(() => expect(ask).toHaveBeenLastCalledWith({ message: 'Show my loan estimates', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_LOAN_ESTIMATES' } }));
  });

  test('stays when something else can’t wait', async () => {
    mockConcierge.mockResolvedValue(view('UNDER_CONTRACT', [{ homeActionId: 'a', title: 'Gas smell', askQuestion: 'Help', consumerPriority: 'DO_NOW', suppressed: false, completed: false, unavailable: false, stale: false }]));
    mockPurchase.mockResolvedValue(plan());
    await porch();
    await screen.findByText('Inspection and loan');
    expect(screen.getByText('Gas smell')).toBeTruthy();
  });

  test('a paused one can be resumed; after closing it is about the new home', async () => {
    mockConcierge.mockResolvedValue(view('UNDER_CONTRACT'));
    mockPurchase.mockResolvedValue(plan({ status: 'PAUSED' }));
    const ask = await porch();
    await screen.findByText('Purchase paused');
    expect(screen.queryByRole('button', { name: 'Deadlines' })).toBeNull();
    await press('Resume purchase');
    expect(ask).toHaveBeenCalledWith({ message: 'Resume my purchase', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_LIFECYCLE_UPDATE' } });
    expect(purchaseCard(owned)).toMatchObject({ stage: 'owned', label: 'Moving in', done: 2, total: 8 });
    expect(purchaseCard(plan({ status: 'CANCELLED' }))).toBeNull();
  });

  test('a failure is said, no plan is silent, and an owned home never asks', async () => {
    mockConcierge.mockResolvedValue(view('UNDER_CONTRACT'));
    mockPurchase.mockRejectedValueOnce(new ApiError('down', 500));
    await porch();
    await screen.findByText(/couldn’t check your purchase/);
    await screen.unmount();
    mockPurchase.mockRejectedValueOnce(new ApiError('none', 404));
    await porch();
    await screen.findByText('Plan your purchase');
    expect(screen.queryByText(/couldn’t check your purchase/)).toBeNull();
    await screen.unmount();
    mockPurchase.mockClear();
    mockConcierge.mockResolvedValue(view('ESTABLISHED_OWNER'));
    await porch();
    await screen.findByText('Nothing needs attention right now.');
    expect(mockPurchase).not.toHaveBeenCalled();
  });
});

test('Explore has the purchase, and a search finds its parts', async () => {
  mockConcierge.mockResolvedValue({ ...view('UNDER_CONTRACT'), capabilityGroups: [{ id: 'SAVE', label: 'Reduce costs', description: 'Spending.', capabilityIds: [], prompts: [] }] });
  mockPurchase.mockResolvedValue(plan());
  const onAsk = jest.fn();
  await render(client(<ExploreScreen start={{ at: 'all' }} propertyId="p1" onAsk={onAsk} onClose={jest.fn()} />));
  await screen.findByText('Your purchase');
  await fireEvent.changeText(screen.getByPlaceholderText(/./), 'escrow');
  await press(/^Title and escrow/);
  expect(onAsk).toHaveBeenCalledWith({ message: 'What is still open with title or escrow?', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_TITLE_ESCROW_READINESS' } });
});
