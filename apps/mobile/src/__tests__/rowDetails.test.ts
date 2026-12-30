import type { GroupedListItem } from '../ask/decode';
import { rowDetails, sharedDetails } from '../ask/rowDetails';

const item = (over: Partial<GroupedListItem>) => ({ id: 'i', title: 'T', description: null, meta: [], status: null, ...over }) as unknown as GroupedListItem;

test('codes are said in words, and codes that say nothing are left out', () => {
  expect(rowDetails(item({ status: 'GOOD', meta: ['ok', 'hvac', 'Home Item', 'urgent priority', 'Warranty: none', 'action center'] })))
    .toEqual(['Good', 'HVAC', 'Urgent priority', 'Warranty: none']);
});

test('only what every row says is shared, never its timing or cost, and never in a short list', () => {
  const row = (meta: string[]) => item({ status: 'ACCEPTED', timingLabel: 'Due Jan 2', meta: ['Home tasks', ...meta] });
  expect(sharedDetails([row(['Kitchen']), row(['Garage']), row(['Kitchen'])])).toEqual(['Accepted', 'Home tasks']);
  expect(sharedDetails([row([]), row([])])).toEqual([]);
});
