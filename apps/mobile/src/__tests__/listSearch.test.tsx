import { fireEvent, render, screen } from '@testing-library/react-native';
import { needsSensitiveConsent, type CaptureRequest } from '../ask/capture';

jest.mock('../services', () => ({ api: {} }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { BlockView } = require('../ask/blocks/Blocks');
const row = (id: string, title: string, more: object = {}) => ({ id, title, description: null, meta: [], status: null, actions: [], ...more });
const list = (sections: object[], id = 'things') => ({ type: 'GROUPED_LIST', id, title: 'Documents by type', filters: [], actions: [], sections });
const show = (block: object, onAsk = jest.fn()) => render(<BlockView block={block} onAsk={onAsk} executionId="e" pendingUnsupported={false} />).then(() => onAsk);
const manuals = Array.from({ length: 9 }, (_, i) => row('m' + i, 'Manual ' + i));

test('a long list is searched across its sections, past what it shows first, and says what it could not search', async () => {
  await show(list([
    { id: 'manuals', title: 'Manuals', count: 14, items: manuals },
    { id: 'policies', title: 'Policies', count: 2, items: [row('p1', 'Café insurance_policy'), row('p2', 'Flood', { meta: ['Added Mar 3, 2026'] })] },
  ]));
  expect(screen.queryByText('Manual 8')).toBeNull();
  const box = screen.getByLabelText('Search Documents by type');
  await fireEvent.changeText(box, 'manual 8');
  screen.getByText('Manual 8');
  expect(screen.queryByText('Flood')).toBeNull();
  screen.getByText('1 found. 5 more are not in this list yet, so they weren’t searched.');
  await fireEvent.changeText(box, 'cafe policy');
  expect(screen.queryByText('Manual 8')).toBeNull();
  await fireEvent.changeText(box, 'mar 2026');
  screen.getByText('Flood');
  await fireEvent.changeText(box, 'zzz');
  screen.getByText(/Nothing here matches “zzz”/);
  await fireEvent.changeText(box, '');
  screen.getByText('Manual 0');
  expect(screen.queryByText('Manual 8')).toBeNull();
});

test('a short list has no search', async () => {
  await show(list([{ id: 'manuals', title: 'Manuals', count: 9, items: manuals }]));
  expect(screen.queryByLabelText('Search Documents by type')).toBeNull();
});

const start = (interactionType: string) => ({ id: 's', label: 'Start', message: 'Start this review', operationId: 'NEGOTIATION_SHIELD_CASE_START', interactionType, style: 'PRIMARY' });
test('a row that only starts or reviews something does so when pressed; one that changes a record still opens its sheet', async () => {
  const rows = (type: string) => list([{ id: 's', title: 'Start one', count: 2, items: [row('a', 'Contractor quote', { actions: [start(type)] }), row('b', 'Premium increase', { actions: [start(type)] })] }]);
  const asked = await show(rows('CONVERSATION_CONTINUE'));
  await fireEvent.press(screen.getByRole('button', { name: 'Contractor quote' }));
  expect(asked).toHaveBeenCalledTimes(1);
  await screen.unmount();
  const kept = await show(rows('MUTATE_RECORD'));
  await fireEvent.press(screen.getByRole('button', { name: 'Contractor quote' }));
  expect(kept).not.toHaveBeenCalled();
});

test('an area of the home record opens its form when pressed, and says how much is filled in once', async () => {
  const add = { id: 'fill-area-structure', label: 'Add details', message: 'Fill in the missing structure details.', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE', interactionType: 'MUTATE_RECORD', style: 'PRIMARY' };
  const area = (id: string, title: string) => row(id, title, { description: '0 of 7 complete', status: '0% COMPLETE', meta: ['7 needed'], entityType: 'PROPERTY_CONTEXT_AREA', actions: [add] });
  const asked = await show(list([{ id: 's', title: 'Home details', count: 2, items: [area('STRUCTURE', 'Structure'), area('SAFETY', 'Safety')] }]));
  expect(screen.queryByText(/0% complete/i)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^Structure, 0 of 7 complete/ }));
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ message: 'Fill in the missing structure details.' }));
});

test('a money form asks for agreement once: at the review when there is one, otherwise on the form', () => {
  const form = (over: object) => ({ sensitivity: 'FINANCIAL', classification: 'WORKFLOW_INPUT', captureKey: 'RESERVE', confirmationText: null, helpText: null, destinationLabel: null, ...over }) as unknown as CaptureRequest;
  // The server says what sending does; no wording changes it.
  for (const saves of ['NOTHING', 'AFTER_REVIEW']) expect(needsSensitiveConsent(form({ saves }))).toBe(false);
  expect(needsSensitiveConsent(form({ helpText: 'Nothing is saved until you confirm.' }))).toBe(true);
  for (const over of [{}, { saves: 'NOW' }, { sensitivity: 'SECURITY', saves: 'AFTER_REVIEW' }]) expect(needsSensitiveConsent(form(over))).toBe(true);
});

test('a document is found by its file name, and the rest are searched by asking', async () => {
  const docs = [{ id: 'manuals', title: 'Manuals', count: 14, items: [...manuals, row('f', 'Furnace', { fileName: 'carrier_59mn7.pdf' })] }];
  const asked = await show(list(docs, 'document-lookup-groups'));
  const box = screen.getByLabelText('Search Your documents');
  await fireEvent.changeText(box, 'carrier 59');
  screen.getByText('Furnace');
  screen.getByText(/File: carrier_59mn7\.pdf/);
  await fireEvent.changeText(box, 'carrier_59');
  screen.getByText('Furnace');
  await fireEvent.changeText(box, 'furnace');
  expect(screen.queryByText(/File: /)).toBeNull();
  await fireEvent.changeText(box, ' “deed” ');
  await fireEvent.press(screen.getByRole('button', { name: 'Search all 14 for “deed”' }));
  expect(asked).toHaveBeenCalledWith({ message: 'Show documents named “deed”', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e', operationId: 'DOCUMENT_LOOKUP' } });
});

test('only a document list offers to search what it does not hold', async () => {
  await show(list([{ id: 'things', title: 'Things', count: 14, items: [...manuals, row('x', 'Extra')] }]));
  await fireEvent.changeText(screen.getByLabelText('Search Documents by type'), 'deed');
  expect(screen.queryByRole('button', { name: /^Search all/ })).toBeNull();
});

test('a short document list can be searched too, by what a file is, and says things in plain words', async () => {
  const items = [row('a', 'Dishwasher', { meta: ['unverified', 'PDF'] }), row('b', 'Roof', { meta: ['verified'] })];
  await show(list([{ id: 'r', title: 'Receipts', count: 2, items }], 'document-lookup-groups'));
  expect(screen.queryByText(/unverified/i)).toBeNull();
  const box = screen.getByLabelText('Search Your documents');
  await fireEvent.changeText(box, 'receipt');
  screen.getByText('Dishwasher');
  await fireEvent.changeText(box, 'zebra');
  screen.getByText(/not the words inside a file/);
});

test('one document can be searched for too', async () => {
  await show(list([{ id: 'r', title: 'Receipts', count: 1, items: [row('a', 'Dishwasher')] }], 'document-lookup-groups'));
  expect(screen.getByLabelText('Search Your documents')).toBeTruthy();
});
