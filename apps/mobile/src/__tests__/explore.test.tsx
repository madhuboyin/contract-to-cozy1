import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { dueWord } from '../ask/due';

const mockHome = jest.fn();
const mockTargets = jest.fn();
let mockOnline = true;
jest.mock('../services', () => ({ api: { ask: {
  conciergeHome: (...a: unknown[]) => mockHome(...a), targetSelection: (...a: unknown[]) => mockTargets(...a),
  homeWeek: async () => ({ lines: [], unread: [] }), recentSessions: async () => ({ items: [], pinned: [], nextCursor: null }),
} } }));
jest.mock('../state/connection', () => ({ useOnline: () => mockOnline }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { ExploreScreen, forgetExplorePlace } = require('../ask/Explore');
const { FrontPorch } = require('../ask/FrontPorch');
const { SessionDrawer } = require('../ask/SessionDrawer');
const { indicatorText, searchIdeas } = require('../ask/exploreIdeas');
/* eslint-enable @typescript-eslint/no-require-imports */

const starter = (id: string, label: string, over = {}) => ({ id, entryId: `entry-${id}`, capabilityId: 'c', label, message: `Ask ${id}`, operationId: 'OP_' + id, interactionType: 'CONVERSATION_CONTINUE', selectorId: null, availability: 'AVAILABLE', reasonCodes: [], entityContext: null, ...over });
const topics = [
  { id: 'HOME_RECORD', label: 'My Home Record', order: 3, indicator: { label: 'complete', value: 100, freshness: 'CURRENT' }, starters: [starter('add', 'Add a missing detail', { interactionType: 'SELECT_TARGET', selectorId: 'PROPERTY_AREA' })] },
  { id: 'HOME_CARE', label: 'Home care', order: 1, indicator: { label: 'now or soon', value: 16, freshness: 'CURRENT' }, starters: [starter('season', 'Home care for this season'), starter('locked', 'Something locked', { availability: 'UNAVAILABLE', reasonCodes: ['ASK_PERMISSION_REQUIRED'] })] },
  { id: 'DIY_PROJECTS', label: 'DIY & Projects', order: 2, indicator: null, starters: [] },
];
const groups = [
  { id: 'SAVE', label: 'Reduce costs', description: 'Understand spending.', capabilityIds: ['x'], prompts: [{ id: 'save-tax', categoryId: 'SAVE', categoryLabel: 'Save', question: 'Is a property tax appeal worth it?', label: 'Property Tax Center', operationId: 'TAX', aliases: ['lower my taxes'] }] },
  { id: 'PROTECT', label: 'Protect your home', description: 'Find coverage gaps.', capabilityIds: ['y'], prompts: [
    { id: 'radar', categoryId: 'PROTECT', categoryLabel: 'Protect', question: 'Show my radar', label: 'Home Event Radar', operationId: 'RADAR' },
    { id: 'claims', categoryId: 'PROTECT', categoryLabel: 'Protect', question: 'Status of my insurance claims?', label: 'Claims', operationId: 'CLAIMS', note: 'Nothing is sent until you confirm.' }] },
];
const home = { priorityList: { state: 'NO_ACTION', truncated: false, items: [] }, discoveryTopics: topics, capabilityGroups: groups };
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const inApp = (node: React.ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>{node}</QueryClientProvider>;
const open = async (start: object = { at: 'all' }) => {
  const onAsk = jest.fn(); const onClose = jest.fn();
  await render(inApp(<ExploreScreen start={start} propertyId="p1" onAsk={onAsk} onClose={onClose} />));
  return { onAsk, onClose };
};

beforeEach(() => { forgetExplorePlace(); mockOnline = true; mockHome.mockReset().mockResolvedValue(home); mockTargets.mockReset(); });

test('home shows the topics in order with their status, and each opens its own questions', async () => {
  const onPrompt = jest.fn();
  await render(inApp(<FrontPorch firstName="Sarah" propertyId="p1" homeName="Main Home" insets={{ top: 0, bottom: 0 }} onHome={jest.fn()} onPrompt={onPrompt} />));
  await screen.findByRole('button', { name: 'Home care. 16 now or soon' });
  expect(screen.getAllByRole('button', { name: /^(Home care|DIY & Projects|My Home Record|More ideas)\. / }).map(b => b.props.accessibilityLabel)).toEqual(
    ['Home care. 16 now or soon', 'DIY & Projects. See what you can ask', 'My Home Record. 100% of home details', 'More ideas. See everything']);
  await press('Home care. 16 now or soon');
  expect(onPrompt).not.toHaveBeenCalled();
  await press('Home care for this season');
  expect(onPrompt).toHaveBeenCalledTimes(1);
  expect(onPrompt).toHaveBeenCalledWith({ message: 'Ask season', launchContext: { surface: 'MOBILE_ASK', operationId: 'OP_season', discovery: { entryId: 'entry-season', surface: 'TOPIC', topicId: 'HOME_CARE' } } });
});

test('one that can’t be used says why and is not a button; a topic with nothing says so; back leads to everything', async () => {
  await open({ at: 'topic', id: 'HOME_CARE' });
  await screen.findByText('Needs more access to this home.');
  expect(screen.queryByRole('button', { name: /Something locked/ })).toBeNull();
  await press('Back');
  await press('DIY & Projects');
  expect(screen.getByText(/Nothing to suggest here right now/)).toBeTruthy();
});

test('every idea is reachable by its group, with what it will do, and names itself when asked', async () => {
  const { onAsk, onClose } = await open();
  await waitFor(() => expect(screen.getByRole('button', { name: /^Protect your home/ })).toBeTruthy());
  await press(/^Protect your home/);
  expect(screen.getByText('Nothing is sent until you confirm.')).toBeTruthy();
  await press('Home Event Radar');
  await press('Home Event Radar');
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onAsk.mock.calls).toEqual([[{ message: 'Show my radar', launchContext: { surface: 'MOBILE_ASK', operationId: 'RADAR', discovery: { entryId: 'radar', surface: 'EXPLORER' } } }]]);
});

test('search finds ideas by name, other words for them and their group, and says when nothing matches', async () => {
  const names = (typed: string) => searchIdeas(groups, typed).map((f: { idea: { id: string } }) => f.idea.id);
  expect(names('claims')).toEqual(['claims']);
  expect(names('lower my tax')).toEqual(['save-tax']);
  expect(names('coverage')).toEqual(['radar', 'claims']);
  expect(names('a')).toEqual([]);
  const { onAsk } = await open();
  await screen.findByText('Topics');
  await fireEvent.changeText(screen.getByLabelText('Search ideas'), 'zebra');
  expect(screen.getByText(/Nothing matches that yet/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Search ideas'), 'insurance');
  await press(/^Claims/);
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Status of my insurance claims?' }));
});

test('choosing what to add to sends only the one chosen', async () => {
  mockTargets.mockResolvedValue({ state: 'OPTIONS', title: 'Choose an area', explanation: null, truncated: false, options: [
    { targetId: 'roof', label: 'Roof', summary: '2 details missing', availability: 'AVAILABLE', reasonCodes: [], launch: { operationId: 'CAPTURE', message: 'Add roof details', entityType: 'PROPERTY_AREA', entityId: 'roof' } }] });
  const { onAsk } = await open({ at: 'topic', id: 'HOME_RECORD' });
  await screen.findByRole('button', { name: 'Add a missing detail' });
  await press('Add a missing detail');
  await screen.findByRole('button', { name: 'Roof, 2 details missing' });
  expect(mockTargets).toHaveBeenCalledWith('PROPERTY_AREA', 'p1', expect.anything());
  expect(onAsk).not.toHaveBeenCalled();
  await press('Roof, 2 details missing');
  expect(onAsk).toHaveBeenCalledWith({ message: 'Add roof details', launchContext: { surface: 'MOBILE_ASK', operationId: 'CAPTURE', entityType: 'PROPERTY_AREA', entityId: 'roof', discovery: { entryId: 'entry-add', surface: 'TOPIC', topicId: 'HOME_RECORD' } } });
});

test('a list that could not be read is not shown as nothing to choose', async () => {
  mockTargets.mockRejectedValueOnce(new Error('down'));
  await open({ at: 'pick', id: 'HOME_RECORD', starterId: 'add' });
  await screen.findByText(/couldn’t check that right now/);
  mockTargets.mockResolvedValue({ state: 'NONE_ELIGIBLE', title: 'x', explanation: 'Every area is filled in.', truncated: false, options: [] });
  await press('Try again');
  // It says what that means, and that the appliances can still have gaps, rather than ending there.
  await screen.findByText('Your home’s details are filled in');
  screen.getByText(/can still be missing dates or labels/);
});

test('without the overview the shortcuts still work, and it can be tried again', async () => {
  mockHome.mockRejectedValue(new Error('down'));
  const { onAsk } = await open();
  await screen.findByText(/Ideas are unavailable right now/);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  await press('Find a document');
  expect(onAsk).toHaveBeenCalledWith({ message: 'Show my documents' });
});

test('offline, questions are not buttons', async () => {
  mockOnline = false;
  await open();
  expect(screen.getByText(/You’re offline/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Find a document' })).toBeNull();
});

test('from Conversations, a choice closes both screens and is asked', async () => {
  const onAsk = jest.fn(); const onClose = jest.fn();
  await render(inApp(<SessionDrawer visible propertyId="p1" activeSessionId="s" onClose={onClose} onOpen={jest.fn()} onNew={jest.fn()} onAsk={onAsk} onActiveRemoved={jest.fn()} />));
  await press(/^Explore/);
  await screen.findByRole('button', { name: 'What needs me' });
  await press('What needs me');
  // Not at the same moment: iOS would leave Conversations open.
  expect(onClose).not.toHaveBeenCalled();
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: 1500 });
  expect(onAsk.mock.calls).toEqual([[{ message: 'What needs me?' }]]);
});

test('a status is shown only when it is current and says something', () => {
  const say = (label: string, value: number, freshness = 'CURRENT') => indicatorText({ label, value, freshness, sourceVersion: null });
  expect([say('active', 0), say('active', 3, 'STALE'), say('need attention', 1), say('complete', 0), say('active', 2)]).toEqual([null, null, '1 needs attention', null, '2 active']);
});

test('help in an emergency comes first: a call that opens the dialer, and the question for afterwards', async () => {
  const dial = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  mockHome.mockResolvedValue({ ...home, capabilityGroups: [...groups, { id: 'URGENT', label: 'Urgent', description: '', capabilityIds: ['z'], prompts: [
    { id: 'tool-emergency', categoryId: 'URGENT', categoryLabel: 'Urgent', question: 'Follow up on a home emergency', label: 'Emergency Help', operationId: 'INCIDENT_CONTINUATION' }] }] });
  const { onAsk } = await open();
  await screen.findByRole('button', { name: /^Emergency follow-up.*once everyone is safe/ });
  await press(/^Call 911/);
  expect(dial).toHaveBeenCalledWith('tel:911');
  expect(onAsk).not.toHaveBeenCalled();
  await press(/^Emergency follow-up.*once everyone is safe/);
  expect(onAsk.mock.calls[0][0]).toMatchObject({ message: 'Follow up on a home emergency', launchContext: { operationId: 'INCIDENT_CONTINUATION' } });
  dial.mockRestore();
});

test('a day gone by was due; today is still due', () => {
  const now = new Date(2026, 11, 30, 18);
  expect(dueWord('2026-12-29T00:00:00.000Z', now)).toBe('Was due');
  expect(dueWord('2026-12-30T00:00:00.000Z', now)).toBe('Due');
  expect(dueWord('not a date', now)).toBe('Due');
});

test('home says how many there are, not how many it was sent', async () => {
  const item = (id: string) => ({ homeActionId: id, title: `Job ${id}`, askQuestion: `Ask ${id}`, consumerPriority: 'DO_NOW', whyThis: { text: 'Because.' }, subject: null, comparativeReasonCodes: [], cta: null, deadlineAt: null });
  mockHome.mockResolvedValue({ ...home, priorityList: { state: 'AVAILABLE', truncated: true, items: [item('a'), item('b'), item('c')], attentionCounts: { now: 10, soon: 6 } } });
  await render(inApp(<FrontPorch firstName="Sarah" propertyId="p1" homeName="Main Home" insets={{ top: 0, bottom: 0 }} onHome={jest.fn()} onPrompt={jest.fn()} />));
  expect(await screen.findByText(/^10 things/)).toBeTruthy();
});

test('going back returns to where the page was left', async () => {
  await open();
  await screen.findByRole('button', { name: /^Protect your home/ });
  const page = () => screen.getByTestId('explore-page');
  await fireEvent.scroll(page(), { nativeEvent: { contentOffset: { x: 0, y: 640 } } });
  await press(/^Protect your home/);
  expect(page().props.contentOffset.y).toBe(0);
  await press('Back');
  expect(page().props.contentOffset.y).toBe(640);
});

test('asking from Explore keeps its place for the next visit; closing it without asking starts afresh', async () => {
  const visit = async (start: object = { at: 'all' }, propertyId = 'p1') => {
    await screen.unmount?.();
    await render(inApp(<ExploreScreen start={start} propertyId={propertyId} onAsk={jest.fn()} onClose={jest.fn()} />));
    await waitFor(() => expect(screen.queryByText('Topics') ?? screen.queryByRole('button', { name: 'Home Event Radar' }) ?? screen.queryByText('Needs more access to this home.')).toBeTruthy());
  };
  await open();
  await screen.findByText('Topics');
  await fireEvent.scroll(screen.getByTestId('explore-page'), { nativeEvent: { contentOffset: { x: 0, y: 640 } } });
  await press(/^Protect your home/);
  await fireEvent.scroll(screen.getByTestId('explore-page'), { nativeEvent: { contentOffset: { x: 0, y: 90 } } });
  await press('Home Event Radar');
  await visit();
  expect(screen.getByRole('button', { name: 'Home Event Radar' })).toBeTruthy();
  expect(screen.getByTestId('explore-page').props.contentOffset).toEqual({ x: 0, y: 90 });
  await press('Back');
  expect(screen.getByTestId('explore-page').props.contentOffset).toEqual({ x: 0, y: 640 });
  // Another home, or a topic opened by name, is not taken there.
  await visit({ at: 'all' }, 'p2');
  expect(screen.getByText('Topics')).toBeTruthy();
  await visit({ at: 'topic', id: 'HOME_CARE' });
  expect(screen.getByText('Needs more access to this home.')).toBeTruthy();
  await press('Done');
  await visit();
  expect(screen.getByText('Topics')).toBeTruthy();
});
