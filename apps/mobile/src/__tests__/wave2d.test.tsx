import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fixtures from './fixtures/askResponses.json';

const mockApi = { monitors: { get: jest.fn(), update: jest.fn() }, push: { refinance: async () => ({ enabled: false }) } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { Thread } = require('../ask/Thread');
const { decodeExecution } = require('../ask/decode');
const { ApiError } = require('../api/errors');
const { setMonitorStatus } = require('../ask/monitor');
const { changeBadge, changeDateHeading, groupChanges } = require('../ask/blocks/wave2dRules');
/* eslint-enable @typescript-eslint/no-require-imports */

const decode = (raw: unknown) => decodeExecution(raw, Date.parse('2026-12-29T15:00:00.000Z'));

const show = async (raw: unknown) => {
  const answer = decode(raw);
  expect(answer.unsupported.blockTypes).toEqual([]);
  const onAsk = jest.fn();
  await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })}><Thread homes={[]} onAsk={onAsk} onCheckAgain={jest.fn()} onRetry={jest.fn()}
    turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} /></QueryClientProvider>);
  return { onAsk, answer };
};

beforeEach(() => {
  mockApi.monitors.get.mockReset();
  mockApi.monitors.update.mockReset();
});

describe('rate monitor', () => {
  test('reads its status fresh, pauses, and stops only after confirming', async () => {
    mockApi.monitors.get.mockResolvedValueOnce({ id: 'monitor-1', status: 'ACTIVE' });
    mockApi.monitors.update.mockResolvedValueOnce({ id: 'monitor-1', status: 'PAUSED' }).mockResolvedValueOnce({ id: 'monitor-1', status: 'STOPPED' });
    const { onAsk } = await show(fixtures.rateMonitor);
    await waitFor(() => expect(mockApi.monitors.get).toHaveBeenCalledWith('monitor-1'));
    expect(screen.getByText('Email · weekly digest')).toBeTruthy();
    expect(screen.getByLabelText('Quiet hours: None')).toBeTruthy();
    // Only the edit action is the producer's; the other declared action is not shown (as on the web).
    expect(screen.queryByRole('button', { name: 'Not shown' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Change the threshold' }));
    expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'REFINANCE_RATE_MONITOR' }) }));

    await fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(screen.getByText('Paused')).toBeTruthy());
    expect(mockApi.monitors.update).toHaveBeenLastCalledWith('monitor-1', 'PAUSE');
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Stop' }));
    expect(mockApi.monitors.update).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Stop this monitor? It will no longer evaluate new rate snapshots.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm stop' }));
    await waitFor(() => expect(screen.getByText('Stopped')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  });

  test('a fresh read showing the monitor is gone hides its controls', async () => {
    mockApi.monitors.get.mockRejectedValueOnce(new ApiError('Rate monitor not found.', 404, 'REFINANCE_RATE_MONITOR_NOT_FOUND'));
    await show(fixtures.rateMonitor);
    expect(await screen.findByText('This monitor is no longer available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  test('a lost response is settled by reading the monitor, and resent once only when it did not change', async () => {
    const lost = () => new ApiError('Network request failed', 'NETWORK');
    // Lost, but it happened.
    mockApi.monitors.update.mockRejectedValueOnce(lost());
    mockApi.monitors.get.mockResolvedValueOnce({ id: 'm', status: 'PAUSED' });
    await expect(setMonitorStatus(mockApi.monitors, 'm', 'PAUSE')).resolves.toEqual({ kind: 'done', status: 'PAUSED' });
    expect(mockApi.monitors.update).toHaveBeenCalledTimes(1);

    // Lost before it arrived: one resend with the same action.
    mockApi.monitors.update.mockReset().mockRejectedValueOnce(new ApiError('Bad gateway', 502)).mockResolvedValueOnce({ id: 'm', status: 'STOPPED' });
    mockApi.monitors.get.mockReset().mockResolvedValueOnce({ id: 'm', status: 'ACTIVE' });
    await expect(setMonitorStatus(mockApi.monitors, 'm', 'STOP')).resolves.toEqual({ kind: 'done', status: 'STOPPED' });
    expect(mockApi.monitors.update.mock.calls).toEqual([['m', 'STOP'], ['m', 'STOP']]);

    // Still unknown after the resend: says so, never a third attempt.
    mockApi.monitors.update.mockReset().mockRejectedValue(lost());
    mockApi.monitors.get.mockReset().mockResolvedValue({ id: 'm', status: 'ACTIVE' });
    await expect(setMonitorStatus(mockApi.monitors, 'm', 'PAUSE')).resolves.toEqual({ kind: 'failed', message: 'We couldn’t confirm the change. Check your connection and try again.' });
    expect(mockApi.monitors.update).toHaveBeenCalledTimes(2);

    // A refusal is reported as the server worded it, with no retry.
    mockApi.monitors.update.mockReset().mockRejectedValueOnce(new ApiError('Invalid monitor action.', 400, 'ASK_INVALID_MONITOR_ACTION'));
    await expect(setMonitorStatus(mockApi.monitors, 'm', 'PAUSE')).resolves.toEqual({ kind: 'failed', message: 'Invalid monitor action.' });
    expect(mockApi.monitors.update).toHaveBeenCalledTimes(1);
  });

  test('a second tap while a change is in flight sends nothing', async () => {
    mockApi.monitors.get.mockResolvedValueOnce({ id: 'monitor-1', status: 'ACTIVE' });
    let finish!: (v: unknown) => void;
    mockApi.monitors.update.mockReturnValueOnce(new Promise(r => { finish = r; }));
    await show(fixtures.rateMonitor);
    const pause = screen.getByRole('button', { name: 'Pause' });
    await act(async () => { fireEvent.press(pause); fireEvent.press(pause); fireEvent.press(pause); });
    await act(async () => { finish({ id: 'monitor-1', status: 'PAUSED' }); });
    expect(mockApi.monitors.update).toHaveBeenCalledTimes(1);
  });
});

test('consecutive changes are one list; rows open in place without desktop links', async () => {
  // The fixture's changes are dated against this day, whatever day the tests run.
  jest.useFakeTimers({ now: new Date('2026-12-29T15:00:00.000Z'), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const { onAsk } = await show(fixtures.homeChanges);
  // An overdue task is a task, not urgent news: it is counted once, under its own heading and filter.
  expect(screen.getByRole('button', { name: 'Tasks due, 1' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Urgent/ })).toBeNull();
  expect(screen.getAllByRole('header').map(h => h.props.children).filter(t => /^(Yesterday|Earlier|Tasks due)$/.test(String(t)))).toEqual(['Yesterday', 'Earlier', 'Tasks due']);
  await fireEvent.press(screen.getByRole('button', { name: 'Important, 1' }));
  expect(screen.queryByText('Furnace filter')).toBeNull();
  expect(screen.getByText('Water heater added')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'All, 3' }));
  expect(screen.getByText('Overdue')).toBeTruthy();
  // A recorded row is dated by when it was recorded, not by the purchase date it carries.
  expect(screen.getByRole("button", { name: /, Recorded Yesterday\./ })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /^Furnace filter, Overdue/ }));
  expect(screen.getByLabelText('Why this matters: It changes what Cozy suggests next.')).toBeTruthy();
  expect(screen.queryByText('View full record')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Review this task' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'MAINTENANCE_TASKS' }) }));
  await fireEvent.press(screen.getByRole('button', { name: 'Show older history' }));
  expect(onAsk).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Show my home timeline.' }));

  const blocks = fixtures.homeChanges.blocks as Array<{ type: string; id: string }>;
  expect(groupChanges(blocks).map((g: { kind: string }) => g.kind)).toEqual(['block', 'changes', 'block']);
  expect(changeBadge({ ...blocks[1], dateLabel: 'Due', summary: 'Due soon', materiality: 'INFORMATIONAL' })).toEqual({ label: 'Due soon', tone: 'CAUTION' });
  expect(changeDateHeading({ ...blocks[1], dateLabel: 'Due', effectiveAt: '2026-12-29T00:00:00.000Z' }, new Date(2026, 11, 29, 20))).toBe('Today');
  jest.useRealTimers();
});

test('a stale decision says so, and its limitations, trace and preference are there to open', async () => {
  const { onAsk } = await show(fixtures.hvacDecision);
  expect(screen.getByText('Needs refresh')).toBeTruthy();
  expect(screen.getByText(/A recorded fact changed since this recommendation was generated/)).toBeTruthy();
  expect(screen.getByText('Repair for now')).toBeTruthy();
  expect(screen.getByText('unit within typical life')).toBeTruthy();
  expect(screen.queryByText('no efficiency data')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Limitations (2)' }));
  expect(screen.getByText('no efficiency data')).toBeTruthy();

  expect(screen.getByText('Heating season is under way.')).toBeTruthy();
  expect(screen.getByText('repair quote received')).toBeTruthy();
  expect(screen.getByText('This changes the recommendation')).toBeTruthy();
  expect(screen.getByLabelText('Was Replace, now Repair for now')).toBeTruthy();

  expect(screen.getByText('Owner only')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Answer without this preference' }));
  expect(onAsk).toHaveBeenLastCalledWith({ message: 'Should I repair or replace my furnace, ignoring my budget preference?', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'exec-hvac' } });

  expect(screen.queryByText('1. Age')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'How this was decided Show' }));
  expect(screen.getByText('1. Age')).toBeTruthy();
  expect(screen.getByText('Within typical life')).toBeTruthy();
});

test('outcomes show how well each is verified', async () => {
  await show(fixtures.hvacOutcome);
  expect(screen.getByText('Verified')).toBeTruthy();
  expect(screen.getByText('Superseded')).toBeTruthy();
  expect(screen.getByText('Disputed')).toBeTruthy();
  expect(screen.getByText('Cost observed: $950')).toBeTruthy();
  expect(screen.getByText('Outcomes you report are not verified by Cozy.')).toBeTruthy();
});

test('a proactive insight names its source, subject and timing, and lists its notification controls', async () => {
  const { onAsk } = await show(fixtures.proactiveInsight);
  expect(screen.getByText('Cozy noticed this')).toBeTruthy();
  expect(screen.getByLabelText('Source and freshness: National Weather Service · observation time unavailable')).toBeTruthy();
  expect(screen.getByLabelText('Affected home: 12 Oak St')).toBeTruthy();
  expect(screen.getByText('Notification controls available: dismiss, remind later, already handled.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Plan freeze prep' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Help me prepare for the freeze.' }));
});
