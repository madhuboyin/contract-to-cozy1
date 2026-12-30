import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { IntakeContext } from '../intake/IntakeContext';
import { ChoiceField } from '../ask/ChoiceField';
import { decodeExecution } from '../ask/decode';
import { barsFor, dollars } from '../ask/figures';
import { rowDetails } from '../ask/rowDetails';
import { tableShape } from '../ask/answerLayout';
import { dateShortcuts } from '../ui/dateShortcuts';
import fixtures from './fixtures/askResponses.json';

jest.mock('../services', () => ({ api: {} }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { CaptureCard, scanFor } = require('../ask/CaptureForms');
/* eslint-enable @typescript-eslint/no-require-imports */
const props = { onAsk: jest.fn(), executionId: 'e', pendingUnsupported: false };

test('only plain dollar figures are compared, on a scale that includes zero', () => {
  expect([dollars('$1,240'), dollars('-$12,300'), dollars('$1.2K'), dollars('$80–$120'), dollars('$80 a month'), dollars('Unknown'), dollars(null)]).toEqual([1240, -12300, 1200, null, null, null, null]);
  expect(barsFor(['$100', '$50'])).toEqual({ zero: null, bars: [{ left: 0, width: 100, below: false }, { left: 0, width: 50, below: false }] });
  expect(barsFor(['$100', '-$100'])).toEqual({ zero: 50, bars: [{ left: 50, width: 50, below: false }, { left: 0, width: 50, below: true }] });
  expect(barsFor(['$100', 'Unknown'])).toBeNull();
  expect(barsFor(['$0', '$0'])).toBeNull();
});

const month = (title: string, amount: string) => ({ id: 'm-' + title, title, description: `Routine ${amount}`, meta: [], status: amount, proportionPercent: 10, actions: [] });
const budget = (months: object[]) => ({ type: 'GROUPED_LIST', id: 'budget-forecast-items', title: 'Where the upkeep budget goes', filters: [], actions: [],
  presentation: { pattern: 'BUDGET_BREAKDOWN', plan: { headline: 'Plan on setting aside about $195 each month', guidance: 'Keep some back for October.', peakDelta: '', topDrivers: [] } },
  sections: [
    { id: 'budget-forecast-categories', title: 'By category', count: 1, items: [{ id: 'c1', title: 'HVAC', amountLabel: '$586 a year', proportionPercent: 25, meta: ['Filters'], status: '25%', actions: [] }] },
    { id: 'budget-forecast-months', title: 'By month', count: months.length, items: months },
  ] });

test('the budget leads with what to set aside; its months are a chart that can be read tap by tap or as numbers', async () => {
  await render(<BlockView block={budget([month('January', '$180'), month('February', '$140'), month('October', '$420')])} {...props} />);
  screen.getByText('Plan on setting aside about $195 each month');
  screen.getByText('October · your most expensive month');
  await fireEvent.press(screen.getByRole('button', { name: 'February, $140' }));
  screen.getByText('February');
  await fireEvent.press(screen.getByRole('button', { name: 'Show the numbers' }));
  screen.getByText('$180');
  screen.getByText('$586 a year');
});

test('a month without a readable amount leaves numbers, not a chart with a gap', async () => {
  await render(<BlockView block={budget([month('January', '$180'), month('February', 'Unknown'), month('March', '$90')])} {...props} />);
  expect(screen.queryByRole('button', { name: 'Show the numbers' })).toBeNull();
  screen.getByText('Unknown');
});

test('monthly beside yearly compares by the year', () => {
  const table = (columns: string[]) => ({ columns: ['Category', ...columns].map(label => ({ key: label, label })), rows: [{ id: 'a', values: { Category: 'Tax', [columns[0]]: '$100', [columns[1]]: '$1,200' } }, { id: 'b', values: { Category: 'HOA', [columns[0]]: '$50', [columns[1]]: '$600' } }] });
  const read = tableShape as unknown as (t: object) => ReturnType<typeof tableShape>;
  expect(read(table(['Monthly', 'Annual']))).toMatchObject({ money: 'Annual', share: { a: 1, b: 0.5 } });
  expect(read(table(['Low', 'High']))).toMatchObject({ money: null, share: {} });
});

test('a row starts with when it was due, and does not repeat its own button', () => {
  const item = { id: 'w', title: 'Clean the gutters', description: null, status: 'Accepted', meta: ['Task', 'Was due Dec 3, 2026', 'Next: Start or schedule this'], actions: [{ id: 's', label: 'Start or schedule this', message: 'x' }] };
  const read = rowDetails as unknown as (i: object) => string[];
  expect(read(item)).toEqual(['Was due Dec 3, 2026', 'Accepted', 'Task']);
  expect(read({ ...item, meta: ['Task', 'Due Jan 9, 2027'] })).toEqual(['Due Jan 9, 2027', 'Accepted', 'Task']);
  // Nothing dated: the order is the server's.
  expect(read({ ...item, meta: ['Task', 'Due date not recorded'] })[0]).toBe('Accepted');
});

const options = Array.from({ length: 12 }, (_, i) => ({ value: 'v' + i, label: ['Café table', 'Oven', 'Water heater'][i] ?? 'Item ' + i }));
test('a long list is searched, and choosing one closes it', async () => {
  const onToggle = jest.fn();
  await render(<ChoiceField label="Kind" options={options} chosen={[]} onToggle={onToggle} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Kind' }));
  await fireEvent.changeText(screen.getByLabelText('Search Kind'), 'cafe');
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  await fireEvent.press(screen.getByRole('radio', { name: 'Café table' }));
  expect(onToggle).toHaveBeenCalledWith('v0');
});

test('several can be chosen up to the limit; the rest say no', async () => {
  await render(<ChoiceField multiple max={2} label="Files" options={options} chosen={['v1', 'v2']} onToggle={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Files' }));
  screen.getByText('You can choose up to 2.');
  expect(screen.getByRole('checkbox', { name: 'Café table' }).props.accessibilityState).toEqual({ checked: false, disabled: true });
  expect(screen.getByRole('checkbox', { name: 'Oven' }).props.accessibilityState).toEqual({ checked: true, disabled: false });
});

test('date shortcuts follow what is asked for, and never offer a day the form refuses', () => {
  const now = new Date(2027, 0, 31, 23, 30);
  const read = (label: string, past?: boolean) => dateShortcuts(label, past, now).map(s => `${s.label} ${s.value}`);
  expect(read('Purchase date')).toEqual(['Today 2027-01-31', 'Yesterday 2027-01-30', 'A week ago 2027-01-24']);
  expect(read('Due date')).toEqual(['Today 2027-01-31', 'Tomorrow 2027-02-01', 'In a week 2027-02-07', 'In a month 2027-02-28']);
  expect(read('Policy expires')).toEqual(['In a year 2028-01-31', 'In 2 years 2029-01-31']);
  expect(read('Due date', true)).toEqual(['Today 2027-01-31', 'Yesterday 2027-01-30', 'A week ago 2027-01-24']);
  expect(read('Policy starts')).toEqual(['Today 2027-01-31']);
});

test('adding something that can be photographed offers the scan first; changing a record does not', async () => {
  const form = decodeExecution(fixtures.captureSelectCreate)!.captures[0];
  expect(scanFor(form)?.kind).toBe('WARRANTY');
  expect(scanFor({ ...form, request: { ...form.request, title: 'Change this warranty' } })).toBeNull();
  const open = jest.fn();
  jest.useFakeTimers();
  await render(<IntakeContext.Provider value={open}><CaptureCard form={form} onAct={jest.fn()} onCheckAgain={jest.fn()} /></IntakeContext.Provider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Scan the warranty instead' }));
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(open).toHaveBeenCalledWith('WARRANTY');
  jest.useRealTimers();
});
