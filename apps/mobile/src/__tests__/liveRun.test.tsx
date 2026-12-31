import { Linking } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BlockView } from '../ask/blocks/Blocks';
import type { SupportedBlock } from '../ask/decode';
import { displayTitle, isFacts, listed, sentences, splitChips, withoutLead } from '../ask/rowText';
import { dateWords, monthWeeks } from '../ui/DateField';
import { iconFor } from '../ui/Icon';

const show = async (block: unknown) => {
  const onAsk = jest.fn();
  await render(<BlockView onAsk={onAsk} executionId="e1" pendingUnsupported={false} block={block as SupportedBlock} />);
  return onAsk;
};
const ask = (id: string, label: string) => ({ id, label, style: 'SECONDARY', interactionType: 'ASK_FOLLOW_UP', message: label + ' please' });
const row = (id: string, title: string, over = {}) => ({ id, title, description: null, meta: [], status: null, href: null, actions: [], ...over });
const list = (items: unknown[], over = {}) => ({ type: 'GROUPED_LIST', id: 'l', title: 'Items', filters: [], actions: [], sections: [{ id: 's', title: 'Kitchen', count: items.length, items }], ...over });

test('file names read as words; ordinary titles are untouched', () => {
  expect(displayTitle('manual_refrigerator_lg.pdf')).toBe('Manual refrigerator lg');
  expect(displayTitle('Roof report v1.2')).toBe('Roof report v1.2');
  expect(displayTitle('Furnace')).toBe('Furnace');
});

test('a paragraph splits at its sentences, not at abbreviations', () => {
  expect(sentences('Leave now. Call 911, e.g. From outside. Do not go back in.')).toEqual(['Leave now.', 'Call 911, e.g. From outside.', 'Do not go back in.']);
});

test('only text written as a list becomes one', () => {
  expect(listed('First:\n1. Unplug it\n2. Wait')).toEqual({ lead: ['First:'], points: [{ mark: '1', text: 'Unplug it' }, { mark: '2', text: 'Wait' }] });
  expect(listed('Costs run 1. to 2. times more.')).toBeNull();
});

test('a body loses a headline said again, and nothing else', () => {
  expect(withoutLead('You have 7 appliances. Two are old.', 'You have 7 appliances.')).toBe('Two are old.');
  expect(withoutLead('You have 7 appliances.', 'You have 7 appliances')).toBeNull();
  expect(withoutLead('You have 70 appliances.', 'You have 7')).toBe('You have 70 appliances.');
});

test('ways to order a list are apart from ways to narrow it; figures are told from records', () => {
  const { narrow, order } = splitChips(['All', 'Unverified', 'As recorded', 'A to Z', 'Oldest first', 'By system', 'Clear filters'].map(label => ({ label })));
  expect(narrow.map(f => f.label)).toEqual(['All', 'Unverified', 'Clear filters']);
  expect(order.map(f => f.label)).toEqual(['As recorded', 'A to Z', 'Oldest first', 'By system']);
  expect(isFacts([row('a', 'Balance', { description: '$312,000' }), row('b', 'Rate', { description: '6.5%' })])).toBe(true);
  expect(isFacts([row('a', 'Oven', { description: 'Kitchen' }), row('b', 'Sink', { description: 'Bath' })])).toBe(false);
});

test('a row holds its buttons in a sheet, says each fact once, and drops an unknown state', async () => {
  const onAsk = await show(list([
    row('a', 'Oven', { status: 'UNKNOWN', meta: ['Unverified', 'unverified', 'Kitchen'], actions: [ask('x', 'Correct this item')] }),
    row('b', 'Fridge', { actions: [ask('y', 'Correct this item')] }),
  ]));
  expect(screen.queryByRole('button', { name: 'Correct this item' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Oven, Unverified' }));
  expect(screen.getByRole('button', { name: 'Correct this item' })).toBeTruthy();
  expect(onAsk).not.toHaveBeenCalled();
});

test('an emergency is numbered steps with a call for help, and its advice is not a button', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
  await show({ type: 'BOUNDARY', id: 'emergency-boundary', severity: 'EMERGENCY', title: 'Treat this as an immediate safety issue',
    body: 'Leave the home right away. From outside, call 911.', suggestions: ['Follow instructions from emergency responders.'] });
  expect(screen.getByLabelText('Step 1: Leave the home right away.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Follow instructions from emergency responders.' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Once outside, call 911' }));
  expect(open).toHaveBeenCalledWith('tel:911');
});

test('dates are said in words, and a month is laid out in whole weeks', () => {
  expect(dateWords('2028-03-01')).toBe('Mar 1, 2028');
  expect(dateWords('2028-03-01', true)).toBe('March 1, 2028');
  expect(dateWords('2028-03')).toBe('Mar 2028');
  expect(dateWords('soon')).toBe('soon');
  const weeks = monthWeeks(2028, 1);
  expect(weeks.flat().filter(Boolean)).toHaveLength(29);
  expect(weeks[0].indexOf(1)).toBe(2);
});

test('pictures match the things named', () => {
  expect([iconFor('Range oven'), iconFor('Refrigerator'), iconFor('HVAC System'), iconFor('Monthly payment'), iconFor('Septic tank')]).toEqual(['stove', 'fridge', 'flame', 'money', 'drop']);
});
