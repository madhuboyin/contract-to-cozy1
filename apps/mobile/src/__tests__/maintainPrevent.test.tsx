import { fireEvent, render, screen } from '@testing-library/react-native';
import { BlockView } from '../ask/blocks/Blocks';
import type { SupportedBlock } from '../ask/decode';
import fixtures from './fixtures/askResponses.json';

const props = { onAsk: jest.fn(), executionId: 'e1', pendingUnsupported: false };
const base = fixtures.wave2BBlocks.blocks.find(b => b.type === 'PRIORITY_LIST') as unknown as { items: object[] };
const priorities = (count: number) => ({ ...JSON.parse(JSON.stringify(base)), truncated: false,
  items: Array.from({ length: count }, (_, i) => ({ ...JSON.parse(JSON.stringify(base.items[0])), homeActionId: `a${i}`, title: `Action number ${i + 1}`, presentation: null, whyThisAppeared: i === 30 ? 'The gutters are full' : null })) }) as SupportedBlock;

test('every action can be reached: a few first, the rest on request, and a long list can be searched', async () => {
  await render(<BlockView block={priorities(41)} {...props} />);
  expect(screen.queryByText('Action number 41')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show 34 more' }));
  expect(screen.getByText('Action number 41')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('Search actions'), 'gutters');
  expect(screen.getByText('Action number 31')).toBeTruthy();
  expect(screen.queryByText('Action number 1')).toBeNull();
  await fireEvent.changeText(screen.getByPlaceholderText('Search actions'), 'zebra');
  expect(screen.getByText('No action matches “zebra”.')).toBeTruthy();
});

test('a short list has no search', async () => {
  await render(<BlockView block={priorities(4)} {...props} />);
  expect(screen.queryByPlaceholderText('Search actions')).toBeNull();
});

test('a forecast row opens to its details, however short its words are', async () => {
  const block = { type: 'GROUPED_LIST', id: 'maintenance-forecast-items', title: 'Upcoming maintenance', filters: [], actions: [], sections: [{ id: 'later', title: 'Later', count: 2, items: [
    { id: 'f1', title: 'Tune-up', description: 'Yearly service.', meta: ['Every 12 months'], entityType: 'MAINTENANCE_FORECAST', status: 'PENDING', href: null },
    { id: 'f2', title: 'Flush', description: null, meta: ['Every 12 months'], entityType: 'MAINTENANCE_FORECAST', status: 'PENDING', href: null },
  ] }] } as unknown as SupportedBlock;
  await render(<BlockView block={block} {...props} />);
  expect(screen.getByRole('button', { name: /^Tune-up/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Flush/ })).toBeTruthy();
});
