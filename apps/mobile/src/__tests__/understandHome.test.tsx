import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeCaptureRequest } from '../ask/capture';

const mockConfirm = jest.fn();
const mockHome = jest.fn();
jest.mock('../services', () => ({ api: { ask: { confirmEvent: (...a: unknown[]) => mockConfirm(...a), conciergeHome: (...a: unknown[]) => mockHome(...a) } } }));
jest.mock('../state/connection', () => ({ useOnline: () => true }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { UploadHomeContext } = require('../ask/UploadHome');
const { CaptureCard } = require('../ask/CaptureForms');
const { Thread } = require('../ask/Thread');
const { ExploreScreen, forgetExplorePlace } = require('../ask/Explore');
const { partsOf, countOf } = require('../ask/plainIdeas');
/* eslint-enable @typescript-eslint/no-require-imports */

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const show = async (block: object) => {
  const onAsk = jest.fn();
  await render(<UploadHomeContext.Provider value="p1"><BlockView block={block} onAsk={onAsk} executionId="e" pendingUnsupported={false} /></UploadHomeContext.Provider>);
  return onAsk;
};
beforeEach(() => { mockConfirm.mockReset(); mockHome.mockReset(); forgetExplorePlace(); });

test('recorded details are a name and its value, without the column’s heading on each', async () => {
  const table = (label: string) => ({ type: 'TABLE', id: 't', title: 'Home details', columns: [{ key: 'a', label: 'Detail' }, { key: 'b', label }], rows: [{ id: '1', values: { a: 'Bedrooms', b: '4' } }, { id: '2', values: { a: 'Roof', b: 'Shingle' } }], actions: [] });
  await show(table('Recorded value'));
  expect(screen.getByLabelText('Bedrooms: 4')).toBeTruthy();
  expect(screen.queryByText('Recorded value')).toBeNull();
  await show(table('Replace by'));
  expect(screen.getAllByText('Replace by').length).toBeGreaterThan(0);
});

test('a list narrowed to nothing offers the way out', async () => {
  const onAsk = await show({ type: 'GROUPED_LIST', id: 'inventory', title: 'Items', actions: [], sections: [{ id: 's', title: 'Items', count: 0, items: [] }],
    filters: [{ id: 'kitchen', label: 'Kitchen', message: 'k', active: true }, { id: 'clear-all', label: 'Clear filters', message: 'Show my home inventory', active: false }] });
  const all = screen.getAllByRole('button', { name: 'Clear filters' });
  await fireEvent.press(all[all.length - 1]);
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Show my home inventory' }));
});

const event = (over = {}) => ({ type: 'TIMELINE', id: 'tl', title: 'Home timeline', actions: [], items: [{ id: 'ev1', label: 'New roof', date: '2024-06-15', status: 'Unverified', entityType: 'HOME_EVENT',
  detail: { facts: [{ label: 'Provider', value: 'Oak & Co' }, { label: 'Verification', value: 'Unverified' }], evidence: [], canReviewVerification: true }, actions: [{ id: 'edit-event', label: 'Edit event', message: 'Edit', interactionType: 'MUTATE_RECORD', operationId: 'HOME_EVENT_UPDATE' }], ...over }] });

test('an event opens its record, where it can be confirmed; a failure says so and nothing is claimed', async () => {
  mockConfirm.mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined);
  await show(event());
  await press(/^New roof, Jun 15, 2024, Unverified/);
  expect(screen.getByLabelText('Provider: Oak & Co')).toBeTruthy();
  await press('Yes, this is right');
  await screen.findByText(/That wasn’t saved/);
  await press('Yes, this is right');
  await screen.findByText('Confirmed. Thank you.');
  expect(mockConfirm).toHaveBeenLastCalledWith('p1', 'ev1');
  expect(screen.getByLabelText('Verification: Confirmed by you')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Yes, this is right' })).toBeNull();
});

test('an event somebody has settled, or that this person can’t review, is not asked about', async () => {
  await show(event({ status: 'Evidence Verified' }));
  await press(/^New roof/);
  expect(screen.queryByRole('button', { name: 'Yes, this is right' })).toBeNull();
});

const field = (key: string, over: object = {}) => ({ key, label: key, kind: 'TEXT', section: 'm', required: false, ...over });
const form = (captureKey: string, fields: object[], original: Record<string, string>) => decodeCaptureRequest({
  requirementId: 'r', captureKey, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Add', question: 'q', helpText: null, inputSchema: { type: 'GROUP', fields: [{ key: 'x', label: 'x', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } }] },
  allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1', editor: { recordLabel: 'thing', mode: 'add', sections: [{ id: 'm', title: 'M' }], fields, original } })!;

test('what a material is known by stays in view; the rest waits', async () => {
  const keys = ['label', 'roomId', 'manufacturer', 'colorCode', 'finish', 'surface', 'sku', 'supplier', 'notes'];
  await render(<CaptureCard form={form('MATERIAL_SPEC_INPUTS', keys.map(k => field(k, k === 'label' ? { required: true } : {})), Object.fromEntries(keys.map(k => [k, ''])))} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  for (const k of ['manufacturer', 'colorCode', 'finish']) expect(screen.getByLabelText(new RegExp(`^${k}`))).toBeTruthy();
  expect(screen.queryByLabelText(/^sku/)).toBeNull();
});

test('choosing an item suggests its room, and never replaces a room the person chose', async () => {
  const item = field('inventoryItemId', { kind: 'SELECT', options: [{ label: 'Oven', value: 'i1', fills: { field: 'roomId', value: 'r1' } }, { label: 'Washer', value: 'i2', fills: { field: 'roomId', value: 'r2' } }] });
  const room = field('roomId', { kind: 'SELECT', options: [{ label: 'Kitchen', value: 'r1' }, { label: 'Laundry', value: 'r2' }, { label: 'Attic', value: 'r3' }] });
  await render(<CaptureCard form={form('CAPTURE_EVENT_ADD', [item, room], { inventoryItemId: '', roomId: '' })} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  const on = (name: string) => screen.getByRole('radio', { name }).props.accessibilityState.selected;
  await fireEvent.press(screen.getByRole('radio', { name: 'Oven' }));
  expect(on('Kitchen')).toBe(true);
  await fireEvent.press(screen.getByRole('radio', { name: 'Washer' }));
  expect(on('Laundry')).toBe(true);
  await fireEvent.press(screen.getByRole('radio', { name: 'Attic' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Oven' }));
  expect(on('Attic')).toBe(true);
});

const idea = (id: string, label = id) => ({ id, categoryId: 'UNDERSTAND', categoryLabel: 'Understand', question: `Ask ${id}`, label, operationId: 'OP' });
const group = { id: 'UNDERSTAND', label: 'Understand your home', description: 'd', capabilityIds: ['x'], prompts: ['tool-property-brief', 'new-idea', 'understand-rooms', 'understand-summary', 'tool-home-timeline'].map(id => idea(id)) };

test('ideas about the home are in parts, and one nobody placed is still listed', () => {
  expect(partsOf(group).map((p: { title?: string; prompts: Array<{ id: string }> }) => [p.title, p.prompts.map(i => i.id)])).toEqual([
    ['Your property', ['understand-summary']], ['Rooms and belongings', ['understand-rooms']], ['History and risks', ['tool-home-timeline']], ['Prepare and share', ['tool-property-brief']], ['More', ['new-idea']]]);
  expect(countOf('understand-rooms', { rooms: 1, items: 0, materials: 2 })).toBe('1 room');
  expect(countOf('understand-inventory', { rooms: 1, items: 0, materials: 2 })).toBe('None yet');
  expect(countOf('understand-rooms', null)).toBeUndefined();
});

test('an answer asked from Explore leads back to its page, until something else is asked', async () => {
  mockHome.mockResolvedValue({ discoveryTopics: [], capabilityGroups: [group], recordCounts: { rooms: 7, items: 3, materials: 0 } });
  const inApp = (node: React.ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><UploadHomeContext.Provider value="p1">{node}</UploadHomeContext.Provider></QueryClientProvider>;
  const onAsk = jest.fn();
  const view = await render(inApp(<ExploreScreen start={{ at: 'group', id: 'UNDERSTAND' }} propertyId="p1" onAsk={onAsk} onClose={jest.fn()} />));
  await screen.findByText('7 rooms');
  await press(/History|tool-home-timeline|My home’s history/);
  const question = onAsk.mock.calls[0][0].message;
  const answer = { executionId: 'x', status: 'ANSWERED', blocks: [], captures: [], followUps: [], unsupported: { blockTypes: [], pendingKinds: [] }, confirmation: null, clarification: null, property: { id: 'p1', label: 'Main' }, raw: {} };
  const thread = (...asked: string[]) => inApp(<Thread turns={asked.map((q, i) => ({ id: String(i), question: q, state: 'answer' as const, answer }))} onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} />);
  await view.rerender(thread('Something else'));
  expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
  await view.rerender(thread(question));
  // A follow-up keeps the way back, on the latest answer only.
  await view.rerender(thread(question, 'Add this one'));
  expect(screen.getAllByRole('button', { name: 'Back to Understand your home' })).toHaveLength(1);
  await press('Back to Understand your home');
  await waitFor(() => expect(screen.getByText('History and risks')).toBeTruthy());
});
