import { fireEvent, render, screen } from '@testing-library/react-native';
import { arrange, noteNames, tableShape } from '../ask/answerLayout';
import { BlockView } from '../ask/blocks/Blocks';
import { decodeExecution, type SupportedBlock } from '../ask/decode';
import { Thread } from '../ask/Thread';
import fixtures from './fixtures/askResponses.json';

type Table = Extract<SupportedBlock, { type: 'TABLE' }>;
const as = <T,>(value: unknown) => value as T;
const summary = as<SupportedBlock>({ type: 'SUMMARY', id: 's', title: 'Washer Dryer — Plan to replace soon', body: 'It is near the end of its life.', tone: 'CAUTION', actions: [], chips: [{ label: '2 now', tone: 'DEFAULT' }] });
const evidence = as<SupportedBlock>({ type: 'EVIDENCE', id: 'e', title: 'Based on', items: [{ label: 'Home record', source: 'Living Home Record', observedAt: null }] });
const boundary = (over: object) => as<SupportedBlock>({ type: 'BOUNDARY', id: 'b' + JSON.stringify(over).length, title: 'Not a quote', body: 'Prices may differ.', severity: 'INFO', suggestions: [], ...over });
const list = as<SupportedBlock>(JSON.parse(JSON.stringify(fixtures.wave2BBlocks.blocks.find(b => b.type === 'PRIORITY_LIST'))));
const table = (columns: string[], rows: string[][]) => as<Table>({ type: 'TABLE', id: 't', title: 'Costs', actions: [],
  columns: columns.map(label => ({ key: label, label })), rows: rows.map((r, i) => ({ id: 'r' + i, values: Object.fromEntries(columns.map((c, k) => [c, r[k]])) })) });
const props = { onAsk: jest.fn(), executionId: 'e1', pendingUnsupported: false };

test('sources and plain notes are folded away; a caution, an emergency or a note with something to do is not', () => {
  const caution = boundary({ severity: 'CAUTION' });
  const emergency = boundary({ severity: 'EMERGENCY', body: 'Leave now.' });
  const offers = boundary({ suggestions: ['Who can help?'] });
  const detailed = boundary({ detail: 'More about this.' });
  const { main, notes } = arrange([summary, evidence, boundary({}), caution, emergency, offers, detailed]);
  expect(main).toEqual([summary, caution, emergency, offers, detailed]);
  expect(notes).toHaveLength(2);
  expect(noteNames(notes)).toBe('1 source · Not a quote');
  // An answer that is nothing but notes shows them.
  expect(arrange([evidence])).toMatchObject({ main: [evidence], notes: [] });
  // A note called only "About this" is named by what it says.
  expect(noteNames([boundary({ title: 'About this' })])).toBe('Prices may differ.');
});

test('the summary is a panel only when it is the answer, and its counts are dropped only where filters carry them', () => {
  expect(arrange([summary])).toMatchObject({ panel: 's', counted: false });
  expect(arrange([summary], true).panel).toBeNull();
  expect(arrange([summary, list])).toMatchObject({ panel: null, counted: true });
  expect(arrange([list]).counted).toBe(false);
  expect(arrange([summary, { ...list, filters: [] } as SupportedBlock]).counted).toBe(false);
});

test('a table’s amounts, sorting column and sentence are found from its values', () => {
  const costs = tableShape(table(['Measure', 'Amount', 'Meaning'], [['Repair', '$500', 'Likely cost of the next repair.'], ['Replace', '$2,000', 'A comparable new unit, installed.'], ['Break-even', '36 months', 'When replacing starts to cost less.']]));
  expect(costs).toMatchObject({ money: 'Amount', share: { r0: 0.25, r1: 1 }, badge: null, sentence: 'Meaning' });
  const factors = tableShape(table(['Factor', 'Evidence', 'Effect'], [['Age', '11 years into an expected 12', 'Favors replacement'], ['Repairs', 'Two in three years', 'Favors replacement'], ['Condition', 'Good', 'Favors repair']]));
  expect(factors).toMatchObject({ money: null, share: {}, badge: 'Effect', sentence: 'Evidence' });
  // Two amount columns, ranges and negatives are shown as written, never as bars.
  expect(tableShape(table(['Item', 'Low', 'High'], [['Roof', '$1', '$2'], ['Deck', '$3', '$4']])).money).toBeNull();
  expect(tableShape(table(['Item', 'Cost'], [['Roof', '$8,000–$12,000'], ['Deck', '-$40']])).share).toEqual({});
});

test('an answer names its subject and verdict, and opens its sources', async () => {
  const answer = decodeExecution({ executionId: 'e', sessionId: 's', question: 'Repair or replace?', status: 'ANSWERED', suggestions: ['What does it cost?'], blocks: [summary, evidence] })!;
  const onAsk = jest.fn();
  await render(<Thread turns={[{ id: '1', question: 'Q', state: 'answer', answer }]} onAsk={onAsk} onCheckAgain={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.getByText('Washer Dryer')).toBeTruthy();
  expect(screen.getByText('Plan to replace soon')).toBeTruthy();
  expect(screen.queryByText('Home record')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'About this answer. 1 source' }));
  expect(screen.getByText('Home record')).toBeTruthy();
});

test('later home actions are rows; their review and quick answers are in a sheet', async () => {
  const block = JSON.parse(JSON.stringify(list));
  block.truncated = false;
  block.items = Array.from({ length: 9 }, (_, i) => ({ ...block.items[0], homeActionId: 'ha-' + i, title: 'Action ' + i, inlineLaunch: { ...block.items[0].inlineLaunch, message: 'Review ' + i } }));
  const onAsk = jest.fn();
  await render(<BlockView {...props} onAsk={onAsk} block={block} />);
  // One review button on screen: the first action's.
  expect(screen.getAllByRole('button', { name: 'Review details' })).toHaveLength(1);
  expect(screen.queryByText('Action 7')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show 2 more' }));
  await fireEvent.press(screen.getByRole('button', { name: /Action 8/ }));
  const reviews = screen.getAllByRole('button', { name: 'Review details' });
  await fireEvent.press(reviews[reviews.length - 1]);
  await screen.findByText('Action 8');
  if (!onAsk.mock.calls.length) await new Promise(resolve => setTimeout(resolve, 500));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Review 8', launchContext: expect.objectContaining({ entityId: 'ha-8' }) }));
});
