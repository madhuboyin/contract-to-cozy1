import { act, fireEvent, render, screen } from '@testing-library/react-native';
import fixtures from './fixtures/askResponses.json';

const mockApi = { homeActions: { command: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { ApiError } = require('../api/errors');
const { BlockView } = require('../ask/blocks/Blocks');
const { commandBody, offersCommand, reminderAt } = require('../ask/homeActionCommand');
/* eslint-enable @typescript-eslint/no-require-imports */

const HOUR = 3_600_000;
type Control = { command: 'ACKNOWLEDGE' | 'DEFER' | 'SNOOZE'; label: string };
const show = async (controls: Control[], windowEnd: string | null = null) => {
  const block = JSON.parse(JSON.stringify(fixtures.wave2BBlocks.blocks.find(b => b.type === 'PRIORITY_LIST')));
  block.items[0].presentation = {
    kind: 'WEATHER', tone: 'TIME_BOUND', variant: 'WEATHER_ALERT', eyebrow: null, summary: 's', whyItMatters: 'w', recommendedAction: 'r', expectedOutcome: 'e',
    detailLabel: 'd', timing: { windowStart: null, windowEnd, rationale: 't' }, keyFacts: [], source: null, controls,
  };
  await render(<BlockView block={block} onAsk={jest.fn()} executionId="e" pendingUnsupported={false} />);
};
const both: Control[] = [{ command: 'ACKNOWLEDGE', label: 'Acknowledge' }, { command: 'DEFER', label: 'Remind tomorrow' }];
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };

beforeEach(() => { mockApi.homeActions.command.mockReset(); });

test('acknowledge runs on the Home Actions route once, even on a double tap, and then is done', async () => {
  let finish!: (value: unknown) => void;
  mockApi.homeActions.command.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await show(both);
  const button = screen.getByRole('button', { name: 'Acknowledge' });
  await act(async () => { void fireEvent.press(button); void fireEvent.press(button); });
  await act(async () => { finish({}); });
  expect(mockApi.homeActions.command.mock.calls).toEqual([['home-1', 'ha-1', { command: 'ACKNOWLEDGE', nextTriggerAt: null, consequenceAcknowledged: false }]]);
  expect(screen.getByText('Acknowledged.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remind tomorrow' }).props.accessibilityState.disabled).toBe(true);
});

test('a reminder that cannot be confirmed is not sent again on its own; the next tap is the retry', async () => {
  mockApi.homeActions.command.mockRejectedValueOnce(new ApiError('Network', 'NETWORK')).mockResolvedValueOnce({});
  await show(both);
  await press('Remind tomorrow');
  expect(mockApi.homeActions.command).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/couldn’t confirm that/)).toBeTruthy();
  await press('Remind tomorrow');
  expect(mockApi.homeActions.command).toHaveBeenLastCalledWith('home-1', 'ha-1', { command: 'DEFER', nextTriggerAt: expect.any(String), consequenceAcknowledged: true });
  expect(screen.getByText('Reminder updated.')).toBeTruthy();
});

test('reminders follow the web’s window rule', async () => {
  const now = Date.parse('2026-12-29T12:00:00.000Z');
  const at = (hours: number) => new Date(now + hours * HOUR).toISOString();
  expect(reminderAt(null, now)).toBe(at(24));
  expect(reminderAt(at(10), now)).toBe(at(9));
  expect(reminderAt(at(1), now)).toBe(at(1));
  expect(offersCommand('SNOOZE', at(2), now)).toBe(false);
  expect(offersCommand('SNOOZE', at(3), now)).toBe(true);
  expect(offersCommand('ACKNOWLEDGE', at(0), now)).toBe(true);
  expect(commandBody('SNOOZE', null, now)).toEqual({ command: 'SNOOZE', nextTriggerAt: at(24), consequenceAcknowledged: false });
  await show(both, new Date(Date.now() + HOUR).toISOString());
  expect(screen.queryByRole('button', { name: 'Remind tomorrow' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeTruthy();
});

test('an action that is no longer on the list says so', async () => {
  mockApi.homeActions.command.mockRejectedValueOnce(new ApiError('Home action was not found', 404));
  await show(both);
  await press('Acknowledge');
  expect(screen.getByText('This is no longer on your list.')).toBeTruthy();
});
