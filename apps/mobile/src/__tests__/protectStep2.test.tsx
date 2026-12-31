import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';

jest.mock('../services', () => ({ api: {} }));
jest.mock('../state/connection', () => ({ useOnline: () => true }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { plainCoverage } = require('../ask/coverageAnswer');
/* eslint-enable @typescript-eslint/no-require-imports */

const show = async (block: unknown) => { const onAsk = jest.fn(); await render(<BlockView executionId="e1" pendingUnsupported={false} onAsk={onAsk} block={block} />); return onAsk; };
const list = (id: string, sections: unknown[], more = {}) => ({ type: 'GROUPED_LIST', id, title: 'List', filters: [], actions: [], sections, ...more });
const edit = { id: 'insurance-policy-edit', label: 'Add the answer', message: 'Edit this insurance policy.', style: 'SECONDARY', interactionType: 'MUTATE_RECORD', operationId: 'COVERAGE_COMMAND', entityType: 'INSURANCE_POLICY', entityId: 'pol-1' };

test('insurer questions are ticked as they are asked, sent without the rest of the answer, and answered on the policy', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
  const item = (id: string, title: string, actions: unknown[] = []) => ({ id, title, description: 'Why it matters.', meta: [], status: null, href: null, actions });
  const onAsk = await show(list('coverage-review-questions', [{ id: 'insurer-questions', title: 'Questions', count: 2, items: [item('q1', 'What are my limits?', [edit]), item('q2', 'Which policy form do I have?')] }], { title: 'Questions for State Farm' }));
  expect(screen.getByText(/^Have your policy number ready/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'What are my limits?' }));
  expect(screen.getByRole('checkbox', { name: 'What are my limits?' }).props.accessibilityState).toEqual({ checked: true });
  expect(screen.getByText('1 of 2 asked')).toBeTruthy();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Copy or send' })[1]);
  expect(share).toHaveBeenLastCalledWith({ message: 'Which policy form do I have?' });
  await fireEvent.press(screen.getByRole('button', { name: 'Copy or send all' }));
  expect(share).toHaveBeenLastCalledWith({ message: 'Questions for State Farm\n1. What are my limits?\n2. Which policy form do I have?' });
  expect(onAsk).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Add the answer' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'COVERAGE_COMMAND', entityType: 'INSURANCE_POLICY', entityId: 'pol-1' }) }));
});

test('questions for the household stay an ordinary list', async () => {
  await show(list('coverage-review-questions', [{ id: 'coverage-review-questions-all', title: 'Questions', count: 1, items: [{ id: 'q', title: 'Which is correct?', meta: [], description: 'They disagree.' }] }]));
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('Copy or send')).toBeNull();
});

const row = (id: string, status: string) => ({ id, title: id, entityType: 'INVENTORY_ITEM', description: 'No warranty is linked.', status, href: null, meta: ['Basement', '$8,500 to replace (estimate)', 'No linked policy or warranty'] });
const gaps = list('coverage-groups', [
  { id: 'no-coverage', title: 'No coverage confirmed', count: 1, items: [row('HVAC Furnace', 'NO_COVERAGE')] },
  { id: 'coverage-unclear', title: 'Coverage unclear', count: 1, items: [row('Water Heater', 'COVERAGE_UNCLEAR')] },
], { description: 'Confirmed gaps are shown. Managed-elsewhere and coverage-not-required items are excluded.' });

test('missing coverage says its counts once, puts the cost first, and reads one group at a time', async () => {
  const words = plainCoverage({ type: 'SUMMARY', id: 'coverage-summary', title: 'x', tone: 'CAUTION', actions: [], body: '4 confirmed missing or expired, 1 unclear, and 0 missing supporting evidence. Unknown records remain separate from confirmed gaps.' });
  expect(words.body).toBe('This is what your records show. If you do have cover for an item, add it.');
  // The part about items left out of a narrowed list is news, so it stays.
  expect(plainCoverage({ type: 'SUMMARY', id: 'coverage-summary', body: '0 confirmed missing or expired, 2 unclear, and 0 missing supporting evidence among the items shown. 1 other item has no coverage.' }).body).toBe('1 other item has no coverage.');
  const plain = plainCoverage(gaps);
  expect(plain.sections[0].items[0]).toMatchObject({ status: null, meta: ['$8,500 to replace (estimate)', 'Basement'] });
  // Grouped by room, the heading does not say it, so the row does.
  expect(plainCoverage(list('coverage-groups', [{ id: 'basement', title: 'Basement', count: 1, items: [row('Furnace', 'NO_COVERAGE')] }])).sections[0].items[0].status).toBe('NO_COVERAGE');
  await show(plain);
  await fireEvent.press(screen.getByRole('button', { name: 'Coverage unclear, 1' }));
  expect(screen.queryByText('HVAC Furnace')).toBeNull();
  expect(screen.getByText('Water Heater')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'All, 2' }));
  expect(screen.getByText('HVAC Furnace')).toBeTruthy();
});
