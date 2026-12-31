import { fireEvent, render, screen } from '@testing-library/react-native';
import { BlockView, formatRecordedDate } from '../ask/blocks/Blocks';
import { decodeExecution } from '../ask/decode';
import fixtures from './fixtures/askResponses.json';

const wave2B = decodeExecution(fixtures.wave2BBlocks)!;
const environment = decodeExecution(fixtures.environmentReport)!;
const blockOf = (answer: typeof wave2B, type: string) => {
  const block = answer.blocks.find(b => b.type === type);
  if (!block) throw new Error(`no ${type}`);
  return block;
};
const show = async (answer: typeof wave2B, type: string, onAsk = jest.fn()) => {
  await render(<BlockView block={blockOf(answer, type)} onAsk={onAsk} executionId={answer.executionId} pendingUnsupported={false} />);
  return onAsk;
};

test('all seven Wave 2B cards are recognised from server-shaped responses', () => {
  expect(wave2B.unsupported.blockTypes).toEqual([]);
  expect(environment.unsupported.blockTypes).toEqual([]);
  expect(wave2B.blocks.map(b => b.type)).toEqual(['TABLE', 'TIMELINE', 'TASK_GUIDE', 'WORKFLOW_PROGRESS', 'PROGRESS', 'PRIORITY_LIST']);
});

test('a table becomes one card per row, skips blank cells and says when rows were left out', async () => {
  await show(wave2B, 'TABLE');
  expect(screen.getByText('Roof')).toBeTruthy();
  expect(screen.getByLabelText('Estimated cost: $14,000')).toBeTruthy();
  expect(screen.getAllByText('Estimated cost')).toHaveLength(1);
  expect(screen.getByText('Showing 2 of 5.')).toBeTruthy();
});

test('a timeline shows dates at their recorded precision and sends row actions with the entry as context', async () => {
  const onAsk = await show(wave2B, 'TIMELINE');
  expect(screen.getByText('Oct 4, 2026 · Maintenance')).toBeTruthy();
  expect(screen.getByText('2019')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Ask about this' }));
  expect(onAsk).toHaveBeenCalledWith({
    message: 'Tell me about the furnace service',
    launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'exec-wave2b', operationId: 'HOME_EVENT_DETAIL', entityType: 'HOME_EVENT', entityId: 'ev-1', actionId: undefined },
  });
});

test('a task guide shows its steps and puts a note’s action in the note, not twice', async () => {
  const onAsk = await show(wave2B, 'TASK_GUIDE');
  expect(screen.getByText('Step 2 of 3')).toBeTruthy();
  expect(screen.getByLabelText('Swap the filter, current step')).toBeTruthy();
  expect(screen.getByLabelText('Check airflow, upcoming, optional')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Find the size' })).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Mark done' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({
    message: 'Mark the furnace filter done', launchContext: expect.objectContaining({ operationId: 'MAINTENANCE_TASK_COMPLETE' }),
  }));
});

test('progress shows the domain’s own figure and basis, with next steps as actionable rows', async () => {
  const onAsk = await show(wave2B, 'PROGRESS');
  expect(screen.getByText('62%')).toBeTruthy();
  expect(screen.getByRole('progressbar').props.accessibilityValue).toEqual({ min: 0, max: 100, now: 62 });
  if (!screen.queryByRole('button', { name: 'Plan it' })) await fireEvent.press(screen.getAllByHintText('Shows what you can do')[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Plan it' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'MAINTENANCE_TASK', entityId: 't1' }) }));
});

test('a workflow in progress says so', async () => {
  await show(wave2B, 'WORKFLOW_PROGRESS');
  expect(screen.getByText('In progress')).toBeTruthy();
  expect(screen.getByLabelText('Requested: Dec 20')).toBeTruthy();
});

test('the priority list sends its review launch and timing filters with the web’s context', async () => {
  const onAsk = await show(wave2B, 'PRIORITY_LIST');
  expect(screen.getByLabelText(/^First, Now, Test the sump pump, Heavy rain/)).toBeTruthy();
  expect(screen.getByText('Showing the top 1.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Review details' }));
  expect(onAsk).toHaveBeenLastCalledWith({
    message: 'Review testing the sump pump',
    launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'exec-wave2b', entityType: 'HOME_ACTION', entityId: 'ha-1', operationId: 'HOME_ACTIONS', actionId: 'ha-1' },
  });
  // The active filter is the current view, so only the other one asks.
  expect(screen.getByRole('button', { name: 'All, 7' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: 'Now, 2' }));
  expect(onAsk).toHaveBeenLastCalledWith({
    message: 'Show home actions due now',
    launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'exec-wave2b', entityType: 'HOME_ACTION_FILTER', entityId: '', operationId: 'HOME_ACTIONS' },
  });
});

test('the environment report shows conditions, what they mean, the checklist and missing sources', async () => {
  const onAsk = await show(environment, 'ENVIRONMENT_REPORT');
  expect(screen.getByText('28°F')).toBeTruthy();
  expect(screen.getByText('Official alert · Act now · Thu night')).toBeTruthy();
  expect(screen.getByText('1 of 3 done · By Thursday')).toBeTruthy();
  expect(screen.getByLabelText('Drain outdoor faucets, done')).toBeTruthy();
  expect(screen.getByText(/may be incomplete/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Plan for the freeze' }));
  // An insight without its own record is its own entity, as on the web.
  expect(onAsk).toHaveBeenLastCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'ENVIRONMENT_INSIGHT', entityId: 'freeze-1' }) }));
  await fireEvent.press(screen.getByRole('button', { name: 'Mark done' }));
  expect(onAsk).toHaveBeenLastCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'MAINTENANCE_TASK', entityId: 'task-2' }) }));
});

test('recorded dates keep their precision and never shift a day across time zones', () => {
  expect(formatRecordedDate('2026-01-01', 'DAY')).toBe('Jan 1, 2026');
  expect(formatRecordedDate('2026-03-01', 'MONTH')).toBe('Mar 2026');
  expect(formatRecordedDate('not a date')).toBe('not a date');
});

test('air quality and drought are said in words, and a question can be answered', async () => {
  const report = environment.blocks.find((b: { type: string }) => b.type === 'ENVIRONMENT_REPORT') as Record<string, any>;
  const onAsk = jest.fn();
  await render(<BlockView executionId="e1" pendingUnsupported={false} onAsk={onAsk} block={{ ...report,
    sections: { ...report.sections, airQuality: { status: 'ok', data: { current: { aqi: 132, pm2_5: 40, pm10: 50, observedAt: null }, history: [] } }, drought: { status: 'ok', data: { current: { date: '2026-12-22', dominantCategory: 'D1', percentArea: 60 }, history: [] } } },
    questions: [{ id: 'q1', insightId: 'freeze-1', field: 'heatingType', prompt: 'What is the primary heating system?', reason: 'It tailors freeze advice.', entityType: 'ENVIRONMENT_QUESTION', entityId: 'heatingType',
      actions: [{ id: 'environment-report-answer-question', label: 'Answer', message: 'Answer this question about my home.', operationId: 'ENVIRONMENT_REPORT_COMMAND', interactionType: 'MUTATE_RECORD', style: 'SECONDARY' }] }] } as never} />);
  expect(screen.getByText('Unhealthy for sensitive groups · AQI 132')).toBeTruthy();
  expect(screen.getByText('Moderate drought')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Answer' }));
  expect(onAsk).toHaveBeenLastCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'ENVIRONMENT_QUESTION', entityId: 'heatingType' }) }));
});
