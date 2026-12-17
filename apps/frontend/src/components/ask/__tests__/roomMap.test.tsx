import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useMemo } from 'react';
import { BlockView } from '../blocks/registry';
import { AskBlockActionContext } from '../blocks/context';
import { RoomResultList } from '../RoomResultList';
import { ResultViewContext, useResultView } from '@/features/ask/useResultView';
import { floorLabel, roomFloors } from '@/features/ask/displayPatterns';
import type { AskExecutionResponse, AskPresentationBlock } from '@/features/ask/types';
import { getRoomInsights, type RoomInsightsDTO } from '@/app/(dashboard)/dashboard/inventory/inventoryApi';
import { api } from '@/lib/api/client';
import type { InventoryItem } from '@/types';

// ASK_COZY_INLINE_WORKSPACE_FRD §11.10 IW-PRES-019 (FRD v1.79): the home record's rooms as a room map. Rooms keep
// their own component in both layouts, so a tile opens the same live room detail inline with its corrections.

jest.mock('@/app/(dashboard)/dashboard/inventory/inventoryApi', () => ({ getRoomInsights: jest.fn() }));
const mockedGetRoomInsights = getRoomInsights as jest.MockedFunction<typeof getRoomInsights>;

type Block = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
const rename = { id: 'rename-room', label: 'Rename room', message: 'Rename this room.', style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'ROOM_RENAME' };
// Adding an item is its own server declaration on the room (review 2026-12-16), never inferred from the rename action.
const addItem = (label = 'Add an item') => ({ id: 'add-inventory-item', label, message: 'Add an item to my home inventory.', style: 'PRIMARY' as const, interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'INVENTORY_ITEM_CREATE' });
const room = (id: string, title: string, floorLevel: number | null, countLabel: string, badgeLabel?: string) => ({
  id, title, entityType: 'INVENTORY_ROOM', description: null, status: null, href: null, floorLevel, countLabel,
  ...(badgeLabel ? { badgeLabel, tone: 'CAUTION' as const } : {}), meta: [title, countLabel, ...(badgeLabel ? [badgeLabel] : []), 'Updated Sep 1, 2026'], actions: [addItem(), rename],
});
const block: Block = {
  type: 'GROUPED_LIST', id: 'property-rooms', title: 'Rooms', filters: [], presentation: { pattern: 'ROOM_MAP' },
  description: 'Select a room to inspect its current canonical details without leaving Ask Cozy.',
  sections: [{ id: 'rooms', title: 'Recorded rooms', count: 4, items: [
    room('kitchen', 'Kitchen', 0, '7 items', '2 open tasks'),
    room('den', 'Den', 0, '3 items'),
    room('primary', 'Primary bedroom', 1, '5 items'),
    room('garage', 'Garage', null, '1 item', '1 open task'),
  ] }],
  actions: [{ id: 'open-rooms', label: 'Open Rooms', href: '/dashboard/properties/home/rooms', style: 'SECONDARY' }],
};

function Harness({ onItemAction = jest.fn() }: { onItemAction?: jest.Mock }) {
  const response = useMemo(() => ({ sessionId: 'session', executionId: 'execution', property: { id: 'home', label: 'Home' }, blocks: [block], updatedAt: '2026-09-24T12:00:00.000Z',
    viewState: { resultId: 'property-summary', revision: 1, domainScopePhrase: null, dateScopePhrase: null, statusFilter: 'ALL', selectedTaskId: null } } as AskExecutionResponse), []);
  const controls = useResultView(response);
  return <ResultViewContext.Provider value={controls}>
    <BlockView block={block} executionId="execution" propertyId="home" onItemAction={onItemAction} itemActionsDisabled={false} onFilterClick={() => undefined} onCollectionPage={() => undefined} onAccessLost={() => undefined} />
  </ResultViewContext.Provider>;
}

const canonicalRoom = (): RoomInsightsDTO => ({
  room: { id: 'kitchen', name: 'Kitchen', type: 'KITCHEN', profile: null },
  stats: { itemCount: 7, replacementTotalCents: 1250000, coverageGapsCount: 1, appliancesCount: 4, docsLinkedCount: 3 },
  items: [
    { id: 'oven', name: 'Oven Range', category: 'APPLIANCE', condition: 'GOOD' },
    { id: 'dishwasher', name: 'Dishwasher', category: 'APPLIANCE', condition: null },
  ],
  itemsTruncated: false,
  healthScore: { score: 82, band: 'GOOD', label: 'Good', evaluationState: 'SCORED', badges: [], improvements: [] },
  kitchen: { missingAppliances: [], quickWins: [] },
} as RoomInsightsDTO);

const canonicalItem = (): InventoryItem => ({
  id: 'oven', propertyId: 'home', roomId: 'kitchen', itemWarrantyId: null, insurancePolicyId: null,
  name: 'Oven Range', category: 'APPLIANCE' as InventoryItem['category'], condition: 'GOOD' as InventoryItem['condition'],
  brand: 'Samsung', model: 'NX60', serialNo: 'OVEN-1', installedOn: '2022-01-15T00:00:00.000Z', purchasedOn: '2022-01-10T00:00:00.000Z',
  lastServicedOn: null, purchaseCostCents: 85000, replacementCostCents: 120000, currency: 'USD', notes: 'Gas range in the kitchen.',
  tags: [], sourceHash: null, coverageNotRequired: false, isVerified: true, documents: [], warranty: null,
  createdAt: '2022-01-15T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
} as InventoryItem);

beforeEach(() => { window.sessionStorage.clear(); jest.restoreAllMocks(); jest.clearAllMocks(); });

test('floor labels follow Ask\'s floor convention: ground floor is 0, below zero is below ground', () => {
  expect([-2, -1, 0, 1, 3].map(floorLabel)).toEqual(['Basement level 2', 'Basement', 'Ground floor', 'Floor 1', 'Floor 3']);
  expect(roomFloors(block.sections[0].items).map((floor) => [floor.label, floor.items.map((item) => item.id)])).toEqual([
    ['Ground floor', ['kitchen', 'den']], ['Floor 1', ['primary']], ['Other', ['garage']],
  ]);
});

test('the room map shows every room by default and keeps floor filters with counts and badges', async () => {
  render(<Harness />);
  const all = await screen.findByRole('list', { name: 'All rooms, 4 rooms' });
  expect(within(all).getAllByRole('button')).toHaveLength(4);
  expect(screen.getByRole('button', { name: 'All rooms (4)' })).toHaveAttribute('aria-pressed', 'true');
  const kitchen = within(all).getByRole('button', { name: /Kitchen/ });
  expect(kitchen).toHaveTextContent('7 items');
  expect(kitchen).toHaveTextContent('2 open tasks');
  fireEvent.click(screen.getByRole('button', { name: /^Ground floor/ }));
  expect(within(screen.getByRole('list', { name: 'Ground floor, 2 rooms' })).getAllByRole('button')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: /^Other/ }));
  expect(within(screen.getByRole('list', { name: 'Other, 1 room' })).getByRole('button', { name: /Garage/ })).toHaveTextContent('1 open task');
});

test('a tile opens the live room detail inline, with its corrections', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(canonicalRoom());
  const onItemAction = jest.fn();
  render(<Harness onItemAction={onItemAction} />);
  fireEvent.click(await screen.findByRole('button', { name: /Kitchen/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  await waitFor(() => expect(within(detail).getByText('Oven Range')).toBeInTheDocument());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(within(detail).getByText('Dishwasher')).toBeInTheDocument();
  // Ask never links to a desktop page (owner rule 2026-10-10).
  expect(within(detail).queryByRole('link')).not.toBeInTheDocument();
  expect(mockedGetRoomInsights).toHaveBeenCalledWith('home', 'kitchen');
  fireEvent.click(within(detail).getByRole('button', { name: /Rename room/ }));
  expect(onItemAction).toHaveBeenCalledWith('INVENTORY_ROOM', 'kitchen', 'Rename this room.', 'ROOM_RENAME', 'MUTATE_RECORD');
});

test('a room item opens the shared canonical item detail, exposes governed edits, and returns to the room', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(canonicalRoom());
  jest.spyOn(api, 'getInventoryItem').mockResolvedValueOnce({ success: true, data: { item: canonicalItem() } } as Awaited<ReturnType<typeof api.getInventoryItem>>);
  const onItemAction = jest.fn();
  render(<Harness onItemAction={onItemAction} />);

  fireEvent.click(await screen.findByRole('button', { name: /Kitchen/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  expect(await within(detail).findAllByText('Editing available')).toHaveLength(2);
  fireEvent.click(within(detail).getByRole('button', { name: 'View details for Oven Range' }));

  expect(await within(detail).findByText('Gas range in the kitchen.')).toBeInTheDocument();
  expect(api.getInventoryItem).toHaveBeenCalledWith('home', 'oven');
  fireEvent.click(within(detail).getByRole('button', { name: /^Edit item/ }));
  expect(onItemAction).toHaveBeenCalledWith('INVENTORY_ITEM', 'oven', 'Edit this inventory item.', 'INVENTORY_ITEM_CORRECT', 'MUTATE_RECORD');
  expect(within(detail).getByText('Attach a document')).toBeInTheDocument();

  fireEvent.click(within(detail).getByRole('button', { name: 'Back to Kitchen' }));
  expect(await within(detail).findByRole('button', { name: 'View details for Oven Range' })).toBeInTheDocument();
});

test('a viewer can inspect a room item but receives no inventory write or evidence controls', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(canonicalRoom());
  jest.spyOn(api, 'getInventoryItem').mockResolvedValueOnce({ success: true, data: { item: canonicalItem() } } as Awaited<ReturnType<typeof api.getInventoryItem>>);
  const viewer: Block = { ...block, sections: block.sections.map((section) => ({ ...section, items: section.items.map((item) => ({ ...item, actions: undefined })) })) };
  render(<RoomResultList block={viewer} propertyId="home" onAction={jest.fn()} onAccessLost={() => {}} link={(href, content) => <a href={href}>{content}</a>} layout="MAP" />);

  fireEvent.click(await screen.findByRole('button', { name: /Kitchen/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  expect(await within(detail).findAllByText('View only')).toHaveLength(2);
  fireEvent.click(within(detail).getByRole('button', { name: 'View details for Oven Range' }));

  expect(await within(detail).findByText('Gas range in the kitchen.')).toBeInTheDocument();
  expect(within(detail).queryByRole('button', { name: /^Edit item/ })).not.toBeInTheDocument();
  expect(within(detail).queryByText('Attach a document')).not.toBeInTheDocument();
});

test('the focused room answer removes duplicate chrome and keeps room and add actions inside Ask', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(canonicalRoom());
  const invoke = jest.fn();
  const onAction = jest.fn();
  const focused: Block = {
    ...block,
    presentation: { pattern: 'ROOM_MAP', focused: true },
    actions: [{ id: 'add-room', label: 'Add a room', interactionType: 'START_WORKFLOW', message: 'Add a room to my home record.', operationId: 'ROOM_CREATE', style: 'PRIMARY' }],
  };
  render(<AskBlockActionContext.Provider value={{ disabled: false, invoke }}><RoomResultList block={focused} propertyId="home" onAction={onAction} onAccessLost={() => {}} link={(href, content) => <a href={href}>{content}</a>} layout="MAP" onChooseLayout={() => {}} /></AskBlockActionContext.Provider>);

  expect(screen.queryByRole('heading', { name: 'Rooms' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'List' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Open Rooms/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Add a room/ }));
  expect(invoke).toHaveBeenCalledWith(focused.actions[0]);

  fireEvent.click(screen.getByRole('button', { name: /Kitchen/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  expect(await within(detail).findByText('Oven Range')).toBeInTheDocument();
  fireEvent.click(within(detail).getByRole('button', { name: 'Add an item to Kitchen' }));
  expect(onAction).toHaveBeenCalledWith('INVENTORY_ROOM', 'kitchen', 'Add an item to my home inventory.', 'INVENTORY_ITEM_CREATE', 'CONVERSATION_CONTINUE');
});

test('the Room map / List switch keeps the rooms component: the list shows the counts and opens the same detail inline', async () => {
  // Switching back to the map keeps the open room and re-reads it live, so every read gets an answer.
  mockedGetRoomInsights.mockResolvedValue(canonicalRoom());
  const { container } = render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: 'List' }));
  expect(container.querySelector('[data-display-pattern="room_map"]')).toBeNull();
  expect(screen.getByText('7 items · 2 open tasks')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Kitchen' }));
  await waitFor(() => expect(screen.getByText('Oven Range')).toBeInTheDocument());
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Room map' }));
  expect(container.querySelector('[data-display-pattern="room_map"]')).toBeInTheDocument();
  await waitFor(() => expect(container.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

// Review 2026-12-16: "Which rooms have no items?" told the person to open a room to add items, and the opened room offered no way to.
const emptyRoom = (id: string, title: string, actions: Block['sections'][number]['items'][number]['actions']) => ({
  id, title, entityType: 'INVENTORY_ROOM', description: null, status: null, href: null, floorLevel: null, countLabel: 'No items yet', meta: [title, 'No items yet'], actions,
});
const emptyRoomsBlock = (actions: Block['sections'][number]['items'][number]['actions']): Block => ({
  type: 'GROUPED_LIST', id: 'property-rooms', title: 'Empty rooms', filters: [], presentation: { pattern: 'ROOM_MAP', focused: true },
  description: 'Choose a room to add its first item.',
  sections: [{ id: 'rooms', title: 'Empty rooms', count: 1, items: [emptyRoom('office', 'Home Office', actions)] }],
  actions: [],
});
const emptyOffice = (): RoomInsightsDTO => ({ ...canonicalRoom(), room: { id: 'office', name: 'Home Office', type: 'OFFICE', profile: null }, stats: { ...canonicalRoom().stats, itemCount: 0 }, items: [] });

test('an empty room a contributor can add to offers "Add first item" on its tile and a room-prefilled add inside its detail', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(emptyOffice());
  const onAction = jest.fn();
  render(<RoomResultList block={emptyRoomsBlock([addItem('Add first item')])} propertyId="home" onAction={onAction} onAccessLost={() => {}} link={(href, content) => <a href={href}>{content}</a>} layout="MAP" />);

  fireEvent.click(screen.getByRole('button', { name: 'Add first item to Home Office' }));
  expect(onAction).toHaveBeenLastCalledWith('INVENTORY_ROOM', 'office', 'Add an item to my home inventory.', 'INVENTORY_ITEM_CREATE', 'CONVERSATION_CONTINUE');

  fireEvent.click(screen.getByRole('button', { name: /^Home Office/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  fireEvent.click(await within(detail).findByRole('button', { name: 'Add the first item to Home Office' }));
  expect(onAction).toHaveBeenLastCalledWith('INVENTORY_ROOM', 'office', 'Add an item to my home inventory.', 'INVENTORY_ITEM_CREATE', 'CONVERSATION_CONTINUE');
  expect(within(detail).queryByText('Room settings')).not.toBeInTheDocument();
  expect(within(detail).queryByText(/Only an owner or contributor/)).not.toBeInTheDocument();
});

test('a viewer sees why an empty room cannot be added to, instead of a silently missing button', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(emptyOffice());
  render(<RoomResultList block={emptyRoomsBlock([])} propertyId="home" onAction={jest.fn()} onAccessLost={() => {}} link={(href, content) => <a href={href}>{content}</a>} layout="MAP" />);
  expect(screen.queryByRole('button', { name: /Add first item/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Home Office/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  expect(await within(detail).findByText('Only an owner or contributor can add items.')).toBeInTheDocument();
  expect(within(detail).queryByRole('button', { name: /Add/ })).not.toBeInTheDocument();
});

test('room corrections alone never grant the add-item button', async () => {
  mockedGetRoomInsights.mockResolvedValueOnce(emptyOffice());
  render(<RoomResultList block={emptyRoomsBlock([rename])} propertyId="home" onAction={jest.fn()} onAccessLost={() => {}} link={(href, content) => <a href={href}>{content}</a>} layout="MAP" />);
  fireEvent.click(screen.getByRole('button', { name: /^Home Office/ }));
  await waitFor(() => expect(document.querySelector('[data-inline-room-detail]')).toBeInTheDocument());
  const detail = document.querySelector('[data-inline-room-detail]') as HTMLElement;
  expect(await within(detail).findByText('Room settings')).toBeInTheDocument();
  expect(within(detail).queryByRole('button', { name: /Add .*item/ })).not.toBeInTheDocument();
});
