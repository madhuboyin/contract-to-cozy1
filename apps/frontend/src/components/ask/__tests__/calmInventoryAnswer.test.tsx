import { fireEvent, render, screen, within } from '@testing-library/react';
import { ExecutionCard } from '../workspace/ExecutionCard';
import { CALM_ANSWERS_STORAGE_KEY } from '@/features/ask/calmAnswers';
import type { AskExecutionResponse } from '@/features/ask/types';

// ACUI I-1 (FRD v1.121): the Inventory answer in the calm anatomy.
const item = (id: string, title: string) => ({ id, title, meta: ['Kitchen', 'Brand/model not recorded'], status: 'GOOD', entityType: 'INVENTORY_ITEM', actions: [] });
const blocks = (overrides: { workflow?: boolean } = {}) => [
  { type: 'SUMMARY', id: 'inventory-summary', title: '12 inventory records match this request', headline: '12 items recorded, 5 with missing details.', supportLine: 'Showing the first 10. Each row reflects the canonical inventory record.',
    body: 'Showing the first 10.', tone: 'DEFAULT', chips: [{ label: '12 records', tone: 'DEFAULT' }, { label: '5 records need details', tone: 'CAUTION' }, { label: '0 near end of life', tone: 'DEFAULT' }],
    actions: [{ id: 'open-inventory', label: 'Open home inventory', href: '/dashboard/properties/home/inventory?tab=items', style: 'PRIMARY' }] },
  { type: 'GROUPED_LIST', id: 'inventory-results', title: 'Inventory details', filters: [], presentation: undefined,
    sections: [{ id: 'items', title: 'Living Home Record', count: 12, items: [item('i1', 'Water heater'), item('i2', 'Refrigerator')] }],
    actions: [
      ...(overrides.workflow === false ? [] : [{ id: 'add-inventory-item', label: 'Add an item', interactionType: 'START_WORKFLOW', message: 'Add an item to my home inventory.', operationId: 'INVENTORY_ITEM_CREATE', style: 'PRIMARY' }]),
      { id: 'open-inventory-list', label: 'Open home inventory', href: '/dashboard/properties/home/inventory?tab=items', style: 'SECONDARY' },
    ] },
];
const execution = (list = blocks()) => ({
  sessionId: 'session', executionId: 'execution', question: 'Show my inventory', status: 'ANSWERED', property: { id: 'home', label: 'Main' },
  createdAt: '2026-09-25T19:32:55.000Z', updatedAt: '2026-09-25T19:32:55.000Z', viewState: null, blocks: list,
  captureRequests: [], confirmation: null, clarification: null, correctionCapabilities: { retryResponse: false, intent: false, entity: false, homeRecord: false },
} as unknown as AskExecutionResponse);
const askMock = jest.fn();
const card = (value: AskExecutionResponse) => render(
  <ExecutionCard execution={value} isSuperseded={false} justUpdatedExecutionId={null} updateExecution={jest.fn()} loading={false} ask={askMock} selectedPropertyId="home"
    setInput={jest.fn()} visibleSuggestions={[]} activeSessionRef={{ current: 'session' }} refreshResult={jest.fn()} refreshPending={false} onAccessLost={jest.fn()}
    contextOpen={false} onOpenContext={jest.fn()} />,
);
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); askMock.mockClear(); });

describe('calm Inventory answer', () => {
  it('leads with the producer sentence and chips, and shows no second copy of the summary link', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    const { container } = card(execution());
    expect(await screen.findByRole('heading', { name: '12 items recorded, 5 with missing details.' })).toBeInTheDocument();
    expect(container.querySelector('[data-calm-summary]')).toHaveTextContent('Showing the first 10.');
    expect(screen.getByRole('list', { name: 'At a glance' })).toHaveTextContent('5 records need details');
    // The summary's own action is dropped in an adopted answer; the list carries the one quiet link.
    expect(screen.getAllByText('Open home inventory')).toHaveLength(1);
  });

  it('makes "Add an item" the one dominant step and the full-inventory link quiet text', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    card(execution());
    expect(await screen.findByRole('button', { name: /Add an item/ })).toHaveClass('bg-teal-700');
    expect(screen.getByText('Open home inventory').closest('a')?.className ?? '').not.toContain('bg-teal-700');
  });

  it('has no dominant step for a viewer who cannot add', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    card(execution(blocks({ workflow: false })));
    expect(await screen.findByText('Open home inventory')).toBeInTheDocument();
    expect(document.querySelector('a.bg-teal-700, button.bg-teal-700')).toBeNull();
  });

  it('keeps the previous presentation, with one Open home inventory link, when the setting is off', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '0');
    const { container } = card(execution());
    expect(await screen.findByRole('heading', { name: '12 inventory records match this request' })).toBeInTheDocument();
    expect(container.querySelector('[data-calm-summary]')).toBeNull();
    expect(screen.getAllByText('Open home inventory')).toHaveLength(1);
  });
});

// ACUI I-2 (FRD v1.122): declared filters replace the result through the source execution, never through the words of the earlier question.
const filters = (status: 'ALL' | 'INCOMPLETE', category: 'HVAC' | null) => [
  { id: 'status-all', label: 'All items', message: 'Now show all inventory items', active: status === 'ALL' },
  { id: 'status-incomplete', label: 'Missing details', message: 'Only show items with missing details', active: status === 'INCOMPLETE' },
  { id: 'category-all', label: 'All categories', message: 'Now show all inventory categories', active: category === null },
  { id: 'category-hvac', label: 'HVAC', message: 'Only show HVAC items', active: category === 'HVAC' },
  ...(status !== 'ALL' || category ? [{ id: 'clear-all', label: 'Clear filters', message: 'Now show all inventory items with no filters', active: false }] : []),
];
const withFilters = (list: ReturnType<typeof filters>) => { const value = blocks(); (value[1] as { filters: unknown }).filters = list; return execution(value); };

describe('calm Inventory filters', () => {
  it('shows status and category as separate groups, marks the applied ones, and sends the chip through the source execution', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    card(withFilters(filters('INCOMPLETE', 'HVAC')));
    const status = await screen.findByRole('group', { name: 'Inventory status filters' });
    const category = screen.getByRole('group', { name: 'Inventory category filters' });
    expect(within(status).getByRole('button', { name: 'Missing details' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(status).getByRole('button', { name: 'All items' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(category).getByRole('button', { name: 'HVAC' })).toBeDisabled();
    fireEvent.click(within(category).getByRole('button', { name: 'All categories' }));
    expect(askMock).toHaveBeenCalledWith('Now show all inventory categories', undefined, { sourceExecutionId: 'execution' });
  });

  it('offers "Clear filters" only while a filter is applied', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    const { unmount } = card(withFilters(filters('INCOMPLETE', null)));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));
    expect(askMock).toHaveBeenCalledWith('Now show all inventory items with no filters', undefined, { sourceExecutionId: 'execution' });
    unmount();
    card(withFilters(filters('ALL', null)));
    await screen.findByRole('group', { name: 'Inventory status filters' });
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('renders no filter group when the result declares none', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    card(execution());
    await screen.findByRole('button', { name: /Add an item/ });
    expect(screen.queryByRole('group', { name: /Inventory .*filters/ })).toBeNull();
  });

  it('renders ordering filters as a compact Sort select and dispatches the chosen ordering', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    card(withFilters([
      ...filters('ALL', null),
      { id: 'order-recorded', label: 'As recorded', message: 'Now show them in the order recorded', active: true },
      { id: 'order-name', label: 'A to Z', message: 'Now show them by name', active: false },
    ]));
    const select = await screen.findByRole('combobox', { name: 'Sort inventory items' });
    expect(select).toHaveValue('order-recorded');
    fireEvent.change(select, { target: { value: 'order-name' } });
    expect(askMock).toHaveBeenCalledWith('Now show them by name', undefined, { sourceExecutionId: 'execution' });
  });

  it('keeps row action buttons concise while disclosing BICC-ANS-009 effects in accessible text and one table legend', async () => {
    window.localStorage.setItem(CALM_ANSWERS_STORAGE_KEY, '1');
    const list = blocks();
    (list[1] as { sections: Array<{ items: unknown[] }> }).sections[0].items = [
      {
        id: 'i1', title: 'Water heater', meta: ['plumbing', 'Brand/model not recorded', 'Verified record'], status: 'UNKNOWN', entityType: 'INVENTORY_ITEM',
        actions: [
          { id: 'complete-missing-details', label: 'Add missing details · updates a home record after confirmation', message: 'Complete the missing details for this inventory item.', style: 'PRIMARY', interactionType: 'MUTATE_RECORD', operationId: 'INVENTORY_ITEM_CORRECT' },
          { id: 'review-coverage-information', label: 'Review coverage information · reads current records', message: 'Review coverage information for this inventory item.', style: 'SECONDARY', interactionType: 'CONVERSATION_CONTINUE', operationId: 'COVERAGE_GAPS' },
        ],
      },
      {
        id: 'i2', title: 'Oven range', meta: ['Kitchen', 'Brand/model not recorded', 'Verified record'], status: 'ITEM_WARRANTY_LINKED', entityType: 'INVENTORY_ITEM',
        actions: [
          { id: 'complete-missing-details', label: 'Add missing details · updates a home record after confirmation', message: 'Complete the missing details for this inventory item.', style: 'PRIMARY', interactionType: 'MUTATE_RECORD', operationId: 'INVENTORY_ITEM_CORRECT' },
        ],
      },
    ];
    const { container } = card(execution(list));
    const buttons = await screen.findAllByRole('button', { name: /Add missing details/ });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAttribute('title', 'updates a home record after confirmation');
    expect(buttons[0]).toHaveAccessibleName('Add missing details · updates a home record after confirmation');
    const legend = container.querySelector('[data-ask-action-effect-legend]');
    expect(legend).toHaveTextContent('Add missing details updates a home record after confirmation');
    expect(legend).toHaveTextContent('Review coverage information reads current records');
    expect(screen.getByText('Plumbing')).toBeInTheDocument();
  });
});
