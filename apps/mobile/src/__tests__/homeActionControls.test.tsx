import { act, fireEvent, render, screen } from '@testing-library/react-native';
import fixtures from './fixtures/askResponses.json';

const mockApi = { homeActions: { command: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { ApiError } = require('../api/errors');
const { BlockView } = require('../ask/blocks/Blocks');
const { commandBody, offersCommand, reminderAt, reminderChoices } = require('../ask/homeActionCommand');
/* eslint-enable @typescript-eslint/no-require-imports */

const HOUR = 3_600_000;
type Control = { command: 'ACKNOWLEDGE' | 'DEFER' | 'SNOOZE'; label: string };
const show = async (controls: Control[], windowEnd: string | null = null) => {
  const block = JSON.parse(JSON.stringify(fixtures.wave2BBlocks.blocks.find(b => b.type === 'PRIORITY_LIST')));
  block.items[0].presentation = {
    kind: 'WEATHER', tone: 'TIME_BOUND', variant: 'WEATHER_ALERT', eyebrow: null, summary: 's', whyItMatters: 'w', recommendedAction: 'r', expectedOutcome: 'e',
    detailLabel: 'd', timing: { windowStart: null, windowEnd, rationale: 't' }, keyFacts: [], source: null, controls,
  };
  block.items[0].inlineLaunch = { label: 'Open the checklist', message: 'Open it', operationId: 'HOME_ACTIONS' };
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
  expect(screen.getByRole('button', { name: 'Remind me later' }).props.accessibilityState.disabled).toBe(true);
});

describe('a reminder', () => {
  // A Tuesday, so tomorrow and this weekend are different days.
  beforeEach(() => { jest.useFakeTimers({ now: Date.parse('2026-12-29T15:00:00.000Z') }); });
  const tomorrow = async () => { await press('Remind me later'); await press('Tomorrow'); };
  const review = () => screen.getByRole('button', { name: 'Open the checklist' });
  afterEach(() => { jest.useRealTimers(); });
  const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

  test('says when it comes, and Undo takes it back before anything is sent', async () => {
    await show(both);
    await tomorrow();
    expect(screen.getByText(/^We’ll remind you tomorrow at \d+:\d\d [AP]M\.$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
    // Its review would be cut short by the reminder, so it waits too.
    expect(review().props.accessibilityState.disabled).toBe(true);
    await press('Undo reminder');
    expect(review().props.accessibilityState.disabled).toBe(false);
    await wait(20_000);
    expect(mockApi.homeActions.command).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remind me later' }).props.accessibilityState.disabled).toBe(false);
  });

  test('is sent once after the wait, for the time shown, and its review is no longer offered', async () => {
    mockApi.homeActions.command.mockResolvedValue({});
    await show(both);
    const steps = screen.getAllByRole('button').length;
    const shownAt = Date.now();
    await tomorrow();
    await wait(6_000);
    expect(mockApi.homeActions.command.mock.calls).toEqual([['home-1', 'ha-1', { command: 'DEFER', nextTriggerAt: new Date(shownAt + 24 * HOUR).toISOString(), consequenceAcknowledged: true }]]);
    expect(screen.getByText(/^Reminder set for tomorrow at/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo reminder' })).toBeNull();
    // The two answers and the review that would only say it is no longer active.
    expect(screen.queryAllByRole('button').length).toBe(steps - 3);
  });

  test('is still sent when the answer goes away while it waits', async () => {
    mockApi.homeActions.command.mockResolvedValue({});
    await show(both);
    await tomorrow();
    await screen.unmount();
    expect(mockApi.homeActions.command).toHaveBeenCalledTimes(1);
    await wait(20_000);
    expect(mockApi.homeActions.command).toHaveBeenCalledTimes(1);
  });

  test('that cannot be confirmed is not sent again on its own; the next tap is the retry', async () => {
    mockApi.homeActions.command.mockRejectedValueOnce(new ApiError('Network', 'NETWORK')).mockResolvedValueOnce({});
    await show(both);
    await tomorrow();
    await wait(20_000);
    expect(mockApi.homeActions.command).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/couldn’t confirm that/)).toBeTruthy();
    expect(review().props.accessibilityState.disabled).toBe(false);
    await tomorrow();
    await wait(6_000);
    expect(mockApi.homeActions.command).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/^Reminder set for/)).toBeTruthy();
  });

  test('can be for the weekend or a chosen day, at nine in the morning', async () => {
    mockApi.homeActions.command.mockResolvedValue({});
    await show(both);
    await press('Remind me later');
    await press('This weekend');
    await wait(6_000);
    expect(mockApi.homeActions.command.mock.calls[0][2].nextTriggerAt).toBe(new Date(2027, 0, 2, 9).toISOString());
    await screen.unmount();
    await show(both);
    await press('Remind me later');
    await press('Reminder date');
    expect(screen.queryByRole('button', { name: /^Today,/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'December 29, 2026' }).props.accessibilityState.disabled).toBe(true);
    await press('December 31, 2026');
    await wait(6_000);
    expect(mockApi.homeActions.command.mock.calls[1][2].nextTriggerAt).toBe(new Date(2026, 11, 31, 9).toISOString());
  });
});

test('only times that leave an hour before the window closes are offered', () => {
  const tuesday = new Date(2026, 11, 29, 15).getTime();
  const until = (hours: number) => reminderChoices(new Date(tuesday + hours * HOUR).toISOString(), tuesday);
  const labels = (c: { quick: Array<{ label: string }> }) => c.quick.map(q => q.label);
  expect(reminderChoices(null, tuesday)).toMatchObject({ quick: [{ label: 'Tomorrow' }, { label: 'This weekend' }], days: { min: '2026-12-30', max: '2027-12-28' } });
  expect(labels(until(6))).toEqual(['Today at 8:00 PM']);
  expect(until(6).days).toBeNull();
  expect(until(48).days).toEqual({ min: '2026-12-30', max: '2026-12-31' });
  expect(labels(until(48))).toEqual(['Tomorrow']);
  // From Friday on, this weekend is tomorrow or already here.
  for (const day of [1, 2, 3]) expect(reminderChoices(null, new Date(2027, 0, day, 15).getTime()).quick[1]).toEqual({ label: 'Next weekend', at: new Date(2027, 0, 9, 9).toISOString() });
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
  expect(screen.queryByRole('button', { name: 'Remind me later' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeTruthy();
});

test('an action that is no longer on the list says so', async () => {
  mockApi.homeActions.command.mockRejectedValueOnce(new ApiError('Home action was not found', 404));
  await show(both);
  await press('Acknowledge');
  expect(screen.getByText('This is no longer on your list.')).toBeTruthy();
});

test('work that is a maintenance task is marked done from its card, as that task; the review is second', async () => {
  const block = JSON.parse(JSON.stringify(fixtures.wave2BBlocks.blocks.find(b => b.type === 'PRIORITY_LIST')));
  block.items = [{ ...block.items[0], doneTaskId: 'task-9', inlineLaunch: { label: 'Why this work?', message: 'What should I do next?', operationId: 'HOME_ACTIONS' } }];
  const onAsk = jest.fn();
  await render(<BlockView block={block} onAsk={onAsk} executionId="e" pendingUnsupported={false} />);
  expect(screen.getByRole('button', { name: 'See what to do' })).toBeTruthy();
  await press('Mark done');
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({
    message: 'Complete this maintenance task.', launchContext: expect.objectContaining({ operationId: 'MAINTENANCE_TASK_COMPLETE', entityType: 'MAINTENANCE_TASK', entityId: 'task-9' }),
  }));
});
