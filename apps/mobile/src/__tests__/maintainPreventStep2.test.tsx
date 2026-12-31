import { fireEvent, render, screen } from '@testing-library/react-native';
import { laterDates, repeatsLine } from '../ask/repeats';
import { IN_VIEW, tucked } from '../ask/formLayout';
import { countOf, partsOf } from '../ask/plainIdeas';
import { BlockView } from '../ask/blocks/Blocks';
import type { SupportedBlock } from '../ask/decode';

const due = { precision: 'EXACT_DATE', value: '2027-01-15' };

test('a repeating task shows the dates that follow its due date', () => {
  expect(laterDates('2027-01-15', 'QUARTERLY')).toEqual(['2027-04-15', '2027-07-15', '2027-10-15']);
  expect(laterDates('2026-12-28', 'WEEKLY', 2)).toEqual(['2027-01-04', '2027-01-11']);
  // A short month gives its last day, and the months after it go back to the day chosen (FRD v1.681).
  expect(laterDates('2027-01-31', 'MONTHLY')).toEqual(['2027-02-28', '2027-03-31', '2027-04-30']);
  expect(laterDates('2027-08-31', 'QUARTERLY')).toEqual(['2027-11-30', '2028-02-29', '2028-05-31']);
  expect(laterDates('2028-02-29', 'ANNUALLY', 4)).toEqual(['2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  expect(repeatsLine({ isRecurring: true, frequency: 'ANNUALLY', nextDueDate: due })).toBe('Then Jan 15, 2028 · Jan 15, 2029 · Jan 15, 2030');
  expect(repeatsLine({ isRecurring: true, frequency: 'MONTHLY' })).toMatch(/Choose a due date/);
  expect(repeatsLine({ isRecurring: false, frequency: 'MONTHLY', nextDueDate: due })).toBeNull();
  expect(repeatsLine({ isRecurring: true, nextDueDate: due })).toBeNull();
});

test('the due date stays beside repeat, and the rest of the optional details wait', () => {
  const field = (key: string, type: string, required = false) => ({ key, label: key, required, inputSchema: { type, maxLength: 10, options: [{ label: 'A', value: 'a' }] } });
  const fields = [field('title', 'SHORT_TEXT', true), field('isRecurring', 'BOOLEAN', true), field('nextDueDate', 'APPROXIMATE_DATE'), field('estimatedCostUsd', 'DECIMAL'), field('inventoryItemId', 'SINGLE_SELECT'), field('description', 'LONG_TEXT')];
  expect([...tucked(fields as never, {}, IN_VIEW.MAINTENANCE_TASK_INPUTS)]).toEqual(['estimatedCostUsd', 'inventoryItemId', 'description']);
});

test('maintain and prevent is in four parts, with how many of each the home has', () => {
  const ids = ['maintain-attention', 'tool-maintenance', 'maintain-forecast', 'maintain-seasonal', 'maintain-next-season', 'maintain-diy', 'tool-home-habit-coach', 'tool-plant-advisor', 'tool-status-board', 'tool-oracle'];
  const group = { id: 'MAINTAIN', label: 'Maintain and prevent', description: '', capabilityIds: ['x'], prompts: ids.map(id => ({ id, categoryId: 'MAINTAIN', categoryLabel: '', question: id, label: id, operationId: 'OP' })) };
  expect(partsOf(group as never).map(p => [p.title, p.prompts.length])).toEqual([['Needs your attention', 3], ['Seasonal care', 2], ['Build your routine', 3], ['Equipment health', 2]]);
  const counts = { rooms: 1, items: 1, materials: 0, openTasks: 4, habits: 1, plants: 0 };
  expect(['tool-maintenance', 'tool-home-habit-coach', 'tool-plant-advisor'].map(id => countOf(id, counts))).toEqual(['4 open', '1 habit', 'None yet']);
  expect(countOf('tool-maintenance', { rooms: 1, items: 1, materials: 0 })).toBeUndefined();
});

test('a forecast row offers to add its task', async () => {
  const onAsk = jest.fn();
  const block = { type: 'GROUPED_LIST', id: 'maintenance-forecast-items', title: 'Upcoming maintenance', filters: [], actions: [], sections: [{ id: 'later', title: 'Later', count: 1, items: [
    { id: 'f1', title: 'Filter Change', description: 'Every three months.', meta: [], entityType: 'MAINTENANCE_FORECAST', status: 'PENDING', href: null,
      actions: [{ id: 'maintenance-forecast-add', label: 'Add to maintenance', message: 'Add this expected maintenance to my tasks.', style: 'SECONDARY', interactionType: 'MUTATE_RECORD', operationId: 'MAINTENANCE_TASK_CREATE' }] },
  ] }] } as unknown as SupportedBlock;
  await render(<BlockView block={block} onAsk={onAsk} executionId="e1" pendingUnsupported={false} />);
  if (!screen.queryByRole('button', { name: /Add to maintenance/ })) await fireEvent.press(screen.getByRole('button', { name: /^Filter Change/ }));
  await fireEvent.press(screen.getByRole('button', { name: /Add to maintenance/ }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'MAINTENANCE_TASK_CREATE', entityType: 'MAINTENANCE_FORECAST', entityId: 'f1' }) }));
});
