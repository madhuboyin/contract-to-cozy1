import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeCaptureRequest } from '../ask/capture';

jest.mock('../media/nativeMedia', () => ({ nativeMedia: { toJpeg: async () => 'file:///tmp.jpg', sizeOf: async () => 100, remove: jest.fn(async () => undefined) } }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///receipt.pdf', mimeType: 'application/pdf', name: 'receipt.pdf', size: 2000 }] })) }));
const mockAsk = { timelineNow: jest.fn(), confirmEvent: jest.fn(), uploadEventFile: jest.fn() };
jest.mock('../services', () => ({ api: { ask: mockAsk } }));
jest.mock('../state/connection', () => ({ useOnline: () => true }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { UploadHomeContext } = require('../ask/UploadHome');
const { CaptureCard } = require('../ask/CaptureForms');
/* eslint-enable @typescript-eslint/no-require-imports */

const item = (id: string, label: string, type: string, date: string, status = 'Unverified') => ({ id, label, date, datePrecision: 'DAY', status, entityType: 'HOME_EVENT', meta: [type],
  detail: { facts: [{ label: 'Type', value: type }, { label: 'Verification', value: status }], evidence: [], canReviewVerification: true, canAttachEvidence: true }, actions: [] });
const items = [item('1', 'New roof', 'Repair', '2024-06-15'), item('2', 'Furnace tune-up', 'Maintenance', '2024-02-01'), item('3', 'Bought a fridge', 'Purchase', '2022-03-10'),
  item('4', 'Fixed a tap', 'Repair', '2022-01-05'), item('5', 'Gutter repair', 'Repair', '2019-04-04'), item('6', 'Home inspection', 'Inspection', '2019-01-01')];
const controls = { search: true, typeFilter: true, dateFilter: true, limitFilter: true, selectionExport: true, annualRecap: true, storyPlayback: true };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const show = async (list = items) => {
  const onAsk = jest.fn();
  await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><UploadHomeContext.Provider value="p1">
    <BlockView block={{ type: 'TIMELINE', id: 'home-timeline-events', title: 'Home timeline', actions: [], controls, items: list }} onAsk={onAsk} executionId="e1" pendingUnsupported={false} />
  </UploadHomeContext.Provider></QueryClientProvider>);
  return onAsk;
};
beforeEach(() => { Object.values(mockAsk).forEach(m => m.mockReset()); mockAsk.timelineNow.mockRejectedValue(new Error('older server')); });

test('events are found by words, kind and year, and one press shows them all again', async () => {
  await show();
  await press('Repair');
  expect(screen.getByText('Showing 3 of 6 events.')).toBeTruthy();
  expect(screen.queryByText('Furnace tune-up')).toBeNull();
  await press('All years');
  await fireEvent.press(screen.getByRole('radio', { name: '2022' }));
  await screen.findByText('Showing 1 of 6 events.');
  expect(screen.getByText('Fixed a tap')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Search Home timeline'), 'zzz');
  expect(screen.getByText('No event here matches.')).toBeTruthy();
  await press('Clear filters');
  expect(screen.getByText('Home inspection')).toBeTruthy();
  expect(screen.queryByText(/^Showing/)).toBeNull();
});

test('a short history has nothing to filter; a long one shows its first events and the rest on request', async () => {
  await show(items.slice(0, 5));
  expect(screen.queryByLabelText('Search Home timeline')).toBeNull();
  await show(Array.from({ length: 25 }, (_, i) => item(`n${i}`, `Visit ${i}`, 'Repair', '2024-01-01')));
  expect(screen.queryByText('Visit 24')).toBeNull();
  await press('Show 5 more');
  expect(screen.getByText('Visit 24')).toBeTruthy();
});

test('an answer kept from before says what is recorded now; one confirmed since is not asked about again', async () => {
  mockAsk.timelineNow.mockResolvedValue([item('1', 'New roof', 'Repair', '2024-06-15', 'Homeowner Confirmed')]);
  await show();
  await screen.findByRole('button', { name: /^New roof, .*Homeowner Confirmed/ });
  expect(mockAsk.timelineNow.mock.calls[0].slice(0, 2)).toEqual(['p1', { from: '2019', to: '2024' }]);
  expect(screen.getByText('Furnace tune-up')).toBeTruthy();
  await press(/^New roof/);
  expect(screen.queryByRole('button', { name: 'Yes, this is right' })).toBeNull();
});

test('confirming reads the history again', async () => {
  mockAsk.confirmEvent.mockResolvedValue(undefined);
  await show();
  await press(/^New roof/);
  const before = mockAsk.timelineNow.mock.calls.length;
  await press('Yes, this is right');
  await screen.findByText('Confirmed. Thank you.');
  await waitFor(() => expect(mockAsk.timelineNow.mock.calls.length).toBeGreaterThan(before));
});

test('a receipt is uploaded for the event and goes to its review; a failed upload attaches nothing', async () => {
  mockAsk.uploadEventFile.mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce('doc-9');
  const onAsk = await show();
  await press(/^New roof/);
  await press('Add a receipt or photo');
  await press('Browse files');
  await screen.findByRole('alert');
  expect(onAsk).not.toHaveBeenCalled();
  await press('Add a receipt or photo');
  await press('Browse files');
  await waitFor(() => expect(onAsk).toHaveBeenCalledWith({ message: 'Attach evidence to this home timeline entry.',
    launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'CAPTURE_EVIDENCE_CONFIRM', entityType: 'HOME_EVENT', entityId: '1', documentId: 'doc-9' } }));
});

const eventForm = () => decodeCaptureRequest({
  requirementId: 'r', captureKey: 'CAPTURE_EVENT_ADD', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Add an event', question: 'What happened?', helpText: null, inputSchema: { type: 'GROUP', fields: [] }, currentAnswer: {},
  allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1',
  editor: { recordLabel: 'event', mode: 'add', sections: [{ id: 'm', title: 'More' }], original: { inventoryItemId: '', roomId: '' }, fields: [
    { key: 'inventoryItemId', label: 'Item', kind: 'SELECT', section: 'm', required: false, emptyLabel: 'No item', options: [
      { label: 'Oven', value: 'oven', fills: { field: 'roomId', value: 'kitchen' } }, { label: 'Washer', value: 'washer', fills: { field: 'roomId', value: 'laundry' } }, { label: 'Mower', value: 'mower' }] },
    { key: 'roomId', label: 'Room', kind: 'SELECT', section: 'm', required: false, emptyLabel: 'No room', options: [{ label: 'Kitchen', value: 'kitchen' }, { label: 'Laundry', value: 'laundry' }] }] },
})!;
const pick = async (name: string) => { await act(async () => { fireEvent.press(screen.getByRole('radio', { name })); }); };
const isOn = (name: string) => screen.getByRole('radio', { name }).props.accessibilityState.selected as boolean;

test('a room the person chose stays when the item changes, even when it was also the first item’s room', async () => {
  await render(<CaptureCard form={eventForm()} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  await pick('Kitchen'); await pick('Oven'); await pick('Washer');
  expect([isOn('Kitchen'), isOn('Laundry')]).toEqual([true, false]);
});

test('a room the item suggested follows the item, and goes with it', async () => {
  await render(<CaptureCard form={eventForm()} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  await pick('Oven'); expect(isOn('Kitchen')).toBe(true);
  await pick('Washer'); expect(isOn('Laundry')).toBe(true);
  await pick('Mower'); expect([isOn('Kitchen'), isOn('Laundry')]).toEqual([false, false]);
  await pick('Oven'); await pick('Laundry'); await pick('Washer'); await pick('Oven');
  expect(isOn('Laundry')).toBe(true);
});
