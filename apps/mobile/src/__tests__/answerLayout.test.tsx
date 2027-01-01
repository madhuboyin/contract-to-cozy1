import { fireEvent, render, screen } from '@testing-library/react-native';
import { arrange, noteNames, stoppedLine, tableShape } from '../ask/answerLayout';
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
  // An optional form under a full answer does not take the panel away.
  expect(arrange([summary, table(['A', 'B'], [['x', 'y']])], true).panel).toBe('s');
  expect(arrange([summary, list])).toMatchObject({ panel: null, counted: true });
  expect(arrange([list]).counted).toBe(false);
  expect(arrange([summary, { ...list, filters: [] } as SupportedBlock]).counted).toBe(false);
});

test('a table’s amounts, sorting column and sentence are found from its values', () => {
  const costs = tableShape(table(['Measure', 'Amount', 'Meaning'], [['Repair', '$500', 'Likely cost of the next repair.'], ['Replace', '$2,000', 'A comparable new unit, installed.'], ['Break-even', '36 months', 'When replacing starts to cost less.']]));
  expect(costs).toMatchObject({ money: 'Amount', share: { r0: 0.25, r1: 1 }, badge: null, sentence: 'Meaning' });
  const factors = tableShape(table(['Factor', 'Evidence', 'Effect'], [['Age', '11 years into an expected 12', 'Favors replacement'], ['Repairs', 'Two in three years', 'Favors replacement'], ['Condition', 'Good', 'Favors repair']]));
  expect(factors).toMatchObject({ money: null, share: {}, badge: 'Effect', sentence: 'Evidence' });
  // A payment, a fee and a lifetime's interest are not one scale.
  expect(tableShape(table(['Metric', 'Scenario'], [['New payment', '$2,914'], ['Total interest', '$204,511']])).share).toEqual({});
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

test('the ranked actions are not listed a second time', () => {
  const ranked = { ...list, id: 'home-actions-priority-list' } as SupportedBlock;
  const again = as<SupportedBlock>({ type: 'GROUPED_LIST', id: 'home-actions-list', title: 'Prioritized actions', sections: [], actions: [], filters: [] });
  expect(arrange([summary, ranked, again]).main).toEqual([summary, ranked]);
  expect(arrange([summary, again]).main).toEqual([summary, again]);
});

test('guidance for one action says its name once, keeps “Overdue”, and leaves out how the record is kept', async () => {
  const item = (id: string, title: string, description: string | null, over = {}) => ({ id, title, description, meta: [], status: null, ...over });
  const answer = decodeExecution({ executionId: 'e', sessionId: 's', question: 'Next?', status: 'ANSWERED', suggestions: [], blocks: [
    { type: 'SUMMARY', id: 'focused-home-action-summary', title: 'Reverse ceiling fan direction', body: 'Switch fans for winter.', tone: 'DEFAULT', actions: [] },
    { type: 'GROUPED_LIST', id: 'focused-home-action-guidance', title: 'What to do next', filters: [], actions: [], sections: [
      { id: 'next-step', title: 'Recommended next step', count: 1, items: [item('a', 'Reverse ceiling fan direction', 'Complete the task.', { status: 'OPEN', meta: ['Overdue · Due Dec 21, 2026', 'low confidence'] })] },
      { id: 'why-it-matters', title: 'Why this matters', count: 1, items: [item('b', 'Reverse ceiling fan direction', 'Switch fans for winter')] },
      { id: 'known-details', title: 'Known details', count: 3, items: [item('c', 'Due', 'Dec 21, 2026'), item('d', 'Room', 'Living room'), item('f', 'Execution', 'Home Operations work record')] },
      { id: 'evidence', title: 'Evidence', count: 0, items: [item('g', 'Add a photo or document', 'It is reviewed first.')] },
    ] },
  ] })!;
  await render(<Thread turns={[{ id: '1', question: 'Q', state: 'answer', answer }]} onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.getAllByText('Reverse ceiling fan direction')).toHaveLength(1);
  expect(screen.getAllByText(/Switch fans for winter/)).toHaveLength(1);
  expect(screen.getByText('Overdue · Due Dec 21, 2026 · Low confidence')).toBeTruthy();
  expect(screen.queryByLabelText('Due: Dec 21, 2026')).toBeNull();
  expect(screen.getByLabelText('Room: Living room')).toBeTruthy();
  expect(screen.queryByText('Home Operations work record')).toBeNull();
  expect(screen.getByText('Evidence')).toBeTruthy();
});

test('bullets replace the body that repeats them', async () => {
  await render(<BlockView {...props} block={as<SupportedBlock>({ ...summary, body: 'The long version.', bullets: [{ label: 'Missing', body: '60 details.' }] })} />);
  expect(screen.queryByText('The long version.')).toBeNull();
  expect(screen.getByLabelText('Missing: 60 details.')).toBeTruthy();
});

test('closing a form or a review leaves one quiet line, with nothing to ask next', async () => {
  const stop = (id: string, title: string, body: string) => ({ status: 'CANCELLED', blocks: [{ type: 'SUMMARY', id, title, body }] });
  expect(stoppedLine(stop('pending-request-dismissed', 'Cancelled', 'No action was performed. You can ask the question again whenever you are ready.'))).toBe('Cancelled. Nothing was changed.');
  expect(stoppedLine(stop('confirmation-cancelled', 'Home detail not saved', 'No home detail was saved.'))).toBe('Cancelled. No home detail was saved.');
  expect(stoppedLine(stop('pending-request-dismissed', 'Switched to scanning the label', 'The item will be added from the label scan.'))).toBe('Switched to scanning the label.');
  expect(stoppedLine({ ...stop('confirmation-cancelled', 'x', 'y.'), status: 'ANSWERED' })).toBeNull();
  const answer = decodeExecution({ ...fixtures.wave2BBlocks, status: 'CANCELLED', confirmation: null, captureRequests: [], blocks: [{ type: 'SUMMARY', id: 'confirmation-cancelled', title: 'Home detail not saved', body: 'No home detail was saved.', tone: 'DEFAULT', actions: [] }] });
  await render(<Thread turns={[{ id: 't1', question: 'Fill in the missing structure details.', state: 'answer', answer } as never]} onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.getByText('Cancelled. No home detail was saved.')).toBeTruthy();
  expect(screen.queryByText('Home detail not saved')).toBeNull();
  expect(screen.queryByText('Copy or share')).toBeNull();
});

it('opens seasonal care with the first task, and keeps what it is based on in the notes', () => {
  const act = (id: string, label: string, style: string) => ({ id, label, message: label, interactionType: 'START_WORKFLOW', style });
  const walk = act('seasonal-walkthrough', 'Walk me through the first task', 'SECONDARY');
  const intro = { type: 'SUMMARY', id: 'seasonal-home-care-summary', title: 'Home care for winter', body: 'Two things matter most.', supportLine: 'Start with the 2 tasks', bullets: [{ label: 'Do soon', body: '2 priority tasks' }], tone: 'DEFAULT', actions: [act('seasonal-add-tasks', 'Review winter checklist', 'PRIMARY')] } as unknown as SupportedBlock;
  const tasks = { type: 'GROUPED_LIST', id: 'seasonal-home-care-tasks', title: 'Winter tasks', filters: [], actions: [], sections: [{ id: 'seasonal-soon', title: 'Do these soon', count: 1, items: [{ id: 'T', title: 'Test smoke detectors', description: 'They save lives.' }] }] } as unknown as SupportedBlock;
  const next = { type: 'SUMMARY', id: 'seasonal-home-care-next', title: 'What next?', body: '', tone: 'DEFAULT', actions: [walk, act('seasonal-update-home-details', 'Update home details', 'SECONDARY')] } as unknown as SupportedBlock;
  const { main, notes } = arrange([intro, tasks, next]);
  expect(main[0]).toMatchObject({ title: 'Start with “Test smoke detectors”', body: 'They save lives.', bullets: undefined, supportLine: undefined,
    actions: [{ id: 'seasonal-walkthrough', style: 'PRIMARY' }, { id: 'seasonal-add-tasks', style: 'SECONDARY' }] });
  expect(main[2]).toMatchObject({ actions: [{ id: 'seasonal-update-home-details' }] });
  expect(notes).toMatchObject([{ title: 'Home care for winter', body: 'Two things matter most.' }]);
  // With no task to open with, the answer stays as it was.
  expect(arrange([intro, next]).main).toEqual([intro, next]);
});
