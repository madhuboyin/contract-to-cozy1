import { fireEvent, render, screen } from '@testing-library/react-native';
import { arrange, recordsBehind } from '../ask/answerLayout';
import { BlockView } from '../ask/blocks/Blocks';
import { countOf, saysOf } from '../ask/plainIdeas';
import { tucked } from '../ask/formLayout';
import { grouped, wholeFacts, wholeSentences } from '../ask/rowText';

const costs = {
  type: 'TABLE' as const, id: 'ownership-cost-categories', title: 'Cost by category', actions: [],
  columns: [{ key: 'category', label: 'Category' }, { key: 'monthly', label: 'Monthly' }, { key: 'annual', label: 'Annual' }, { key: 'evidence', label: 'Evidence' }],
  rows: [{ id: 'PROPERTY_TAX', values: { category: 'Property tax', monthly: '$500', annual: '$6,000', evidence: 'confirmed' } }, { id: 'INSURANCE', values: { category: 'Home insurance', monthly: '$154', annual: '$1,850', evidence: 'confirmed' } }],
};
const view = (block: object, onAsk = jest.fn()) => <BlockView block={block as never} onAsk={onAsk} executionId="e1" pendingUnsupported={false} />;

test('running costs are read by the month or the year, and each opens what is recorded for it', async () => {
  const onAsk = jest.fn();
  await render(view(costs, onAsk));
  expect(screen.getByText('$154')).toBeTruthy();
  expect(screen.queryByText('$1,850')).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Yearly' }));
  expect(screen.getByText('$1,850')).toBeTruthy();
  expect(screen.queryByText('$154')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'See what is recorded for Home insurance' }));
  expect(onAsk).toHaveBeenCalledWith({ message: 'Show my insurance policies' });
});

test('the workings of a loan scenario stay closed until they are wanted', async () => {
  await render(view({ ...costs, id: 'refinance-scenario-details', title: 'Scenario details and tradeoffs' }));
  expect(screen.queryByText('Property tax')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Scenario details and tradeoffs' }));
  expect(screen.getByText('Property tax')).toBeTruthy();
});

test('no expenses is said once, with both ways to add one beside it', () => {
  const add = { id: 'ownership-cost-expense-add', label: 'Add an expense' }; const scan = { id: 'expense-receipt-scan', label: 'Scan a receipt' };
  const blocks = (items: object[]) => [{ type: 'SUMMARY', id: 'ownership-expenses-summary', title: 'No expenses recorded yet', actions: [scan] },
    { type: 'GROUPED_LIST', id: 'ownership-cost-expenses', title: 'Expenses you recorded', actions: [add], sections: [{ id: 's', items }] }, costs] as never;
  const [intro, next] = arrange(blocks([])).main;
  expect('actions' in intro && intro.actions?.map(a => a.label)).toEqual(['Add an expense', 'Scan a receipt']);
  expect(next.id).toBe('ownership-cost-categories');
  expect(arrange(blocks([{ id: 'x' }])).main[1].id).toBe('ownership-cost-expenses');
});

test('a row ends at a whole sentence or fact', () => {
  expect(wholeSentences('Choice Home. These details come from your warranty record, so they are read from there and cannot be changed here.', 70)).toBe('Choice Home.');
  expect(wholeSentences('Short one. And another.', 70)).toBe('Short one. And another.');
  expect(wholeFacts(['Renews Jun 30, 2027', '$154/month', 'From your insurance policy record and nothing else at all'], 70)).toEqual(['Renews Jun 30, 2027', '$154/month']);
});

test('an amount shows its commas once it is typed, and nothing else changes', () => {
  expect(['6000', '1199.50', '1234567', '850', '$1,199.50', 'about 5000', ''].map(grouped)).toEqual(['6,000', '1,199.50', '1,234,567', '850', '$1,199.50', 'about 5000', '']);
});

test('the Reduce costs rows say where each stands, and say nothing that is not known', () => {
  const none = { rooms: 0, items: 0, materials: 0 };
  expect([countOf('save-costs', { ...none, costsMissing: 5 }), countOf('save-costs', { ...none, costsMissing: 0 }), countOf('save-costs', none)]).toEqual(['5 costs missing', undefined, undefined]);
  expect([countOf('save-expenses', { ...none, expenses: 0 }), countOf('save-expenses', { ...none, expenses: 2 })]).toEqual(['None recorded yet', '2 recorded']);
  expect([countOf('tool-property-tax', { ...none, taxAssessment: 'NOT_MATCHED' }), countOf('tool-property-tax', { ...none, taxAssessment: 'MATCHED' })]).toEqual(['Assessment not matched yet', undefined]);
  expect(saysOf('tool-mortgage-refinance-radar')).toBeTruthy();
});

test('an expense still asks for four things; who was paid, the receipt and the rest wait behind one line', () => {
  const field = (key: string, required = false) => ({ key, label: key, required, helpText: 'Optional', inputSchema: { type: 'SHORT_TEXT' } });
  const needed = ['description', 'category', 'amount', 'transactionDate'];
  const extra = ['merchant', 'receiptIds', 'roomId', 'inventoryItemId', 'notes'];
  const fields = [...needed.map(key => field(key, true)), ...extra.map(key => field(key))] as never;
  expect([...tucked(fields, {})].sort()).toEqual([...extra].sort());
  expect(tucked(fields, { merchant: 'Ace' }).has('merchant')).toBe(false);
});

test('a comparison missing costs waits behind its name; a whole one is open', async () => {
  const strip = (title: string) => ({ type: 'COMPARISON', id: 'sell-hold-rent-comparison', title, actions: [], options: ['Sell', 'Keep'].map((label, i) => ({ id: label, label, actions: [], attributes: [{ label: 'Change from today', value: `$${i + 1},000`, tone: 'DEFAULT' }] })) });
  const { unmount } = await render(view(strip('Illustrative comparison over 5 years')));
  expect(screen.queryByText('Change from today')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Illustrative comparison over 5 years' }));
  expect(screen.getByText('Change from today')).toBeTruthy();
  await unmount();
  await render(view(strip('Over 5 years')));
  expect(screen.getByText('Change from today')).toBeTruthy();
});

test('each cost opens the records it is added up from, never a wider list', () => {
  for (const [row, name] of [['UTILITIES', 'utilities'], ['KNOWN_REPAIR', 'repairs'], ['ROUTINE_MAINTENANCE', 'routine maintenance'], ['RECURRING_HOME_SERVICE', 'home services'], ['PROPERTY_TAX', 'property tax'], ['HOA', 'HOA']]) {
    expect(recordsBehind('ownership-cost-categories', row)).toBe(`Show the records behind my ${name} cost`);
  }
  expect(recordsBehind('another-table', 'UTILITIES')).toBeUndefined();
});
