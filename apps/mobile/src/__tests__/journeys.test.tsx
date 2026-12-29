import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Thread } from '../ask/Thread';
import { decodeExecution } from '../ask/decode';
import { ReadInPlaceContext, readJourney, OPEN_FAILED } from '../ask/journeys';
import fixtures from './fixtures/askResponses.json';

const decode = (raw: unknown) => decodeExecution(raw, Date.parse('2026-12-29T15:00:00.000Z'))!;

const show = async (raw: unknown, readInPlace?: jest.Mock) => {
  const answer = decode(raw);
  const onAsk = jest.fn();
  const thread = <Thread header={null} homes={[]} onAsk={onAsk} onCheckAgain={jest.fn()} onRetry={jest.fn()}
    turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} />;
  await render(readInPlace ? <ReadInPlaceContext.Provider value={readInPlace}>{thread}</ReadInPlaceContext.Provider> : thread);
  return { onAsk };
};

test('the journey workspace shows where it stands, the steps, the current step and what is recorded', async () => {
  const { onAsk } = await show(fixtures.journeyWorkspace);
  expect(screen.getByText('Water heater replacement')).toBeTruthy();
  expect(screen.getByText('Step 2 of 4 · 25% done')).toBeTruthy();
  expect(screen.getByRole('progressbar').props.accessibilityValue).toEqual({ min: 0, max: 100, now: 25 });
  expect(screen.getByLabelText('Step 2, Get two quotes, Current step')).toBeTruthy();
  expect(screen.getByLabelText('Step 4, Register the warranty, Not started, optional')).toBeTruthy();
  expect(screen.getByText('Ask two licensed plumbers for written quotes.')).toBeTruthy();
  expect(screen.getByText('Check the unit: Photo · Reported by you')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Add a quote' }));
  expect(onAsk).toHaveBeenLastCalledWith({ message: 'Add a quote for this step.', launchContext: expect.objectContaining({
    surface: 'MOBILE_ASK', sourceExecutionId: 'exec-journey-1', operationId: 'QUOTE_COMPARISON_REVIEW', entityType: 'GUIDANCE_STEP', entityId: 'step-2',
  }) });
  // The missing-detail action sits with the current step; skip and dismiss wait behind "More".
  expect(screen.getByRole('button', { name: 'Add the install year' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Skip this step' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'More journey options' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Skip this step' }));
  expect(onAsk).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Skip this guided journey step.', launchContext: expect.objectContaining({ operationId: 'GUIDANCE_STEP_SKIP', entityId: 'step-2' }) }));
  expect(screen.queryByRole('button', { name: 'Dismiss this journey' })).toBeNull();
});

test('"Open journey" reads the journey in place and shows it in the list card, with a way back', async () => {
  const readInPlace = jest.fn(async () => decode(fixtures.journeyWorkspace));
  const { onAsk } = await show(fixtures.journeyList, readInPlace);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Open journey' })[0]);
  expect(readInPlace).toHaveBeenCalledWith({ message: 'Continue this guided journey.', launchContext: expect.objectContaining({
    operationId: 'GUIDANCE_JOURNEY_CONTINUE', entityType: 'GUIDANCE_JOURNEY', entityId: 'journey-1', sourceExecutionId: 'exec-journeys',
  }) });
  expect(onAsk).not.toHaveBeenCalled();
  expect(await screen.findByText('Water heater replacement')).toBeTruthy();
  expect(screen.getByText('A professional should confirm anything safety-related.')).toBeTruthy();
  // The opened journey's actions name the read that opened it.
  await fireEvent.press(screen.getByRole('button', { name: 'Add a quote' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ sourceExecutionId: 'exec-journey-1' }) }));
  await fireEvent.press(screen.getByRole('button', { name: 'All journeys' }));
  expect(screen.getAllByRole('button', { name: 'Open journey' })).toHaveLength(2);
});

test('a journey no longer available returns to the list with what the server said', async () => {
  const dismissed = { ...fixtures.journeyWorkspace, executionId: 'exec-gone', blocks: [{ type: 'SUMMARY', id: 's', title: 'This journey was dismissed', body: 'It is no longer active.', tone: 'DEFAULT', actions: [] }] };
  const readInPlace = jest.fn(async () => decode(dismissed));
  await show(fixtures.journeyList, readInPlace);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Open journey' })[1]);
  expect(await screen.findByText('This journey was dismissed. Your journeys are listed below.')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Open journey' })).toHaveLength(2);
  expect(readJourney(null)).toEqual({ unavailable: OPEN_FAILED });
});

test('going back while a journey is opening ignores the late result', async () => {
  let finish!: (value: unknown) => void;
  const readInPlace = jest.fn(() => new Promise(resolve => { finish = resolve; }));
  await show(fixtures.journeyList, readInPlace);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Open journey' })[0]);
  expect(screen.getByText('Opening this journey…')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'All journeys' }));
  await act(async () => { finish(decode(fixtures.journeyWorkspace)); });
  expect(screen.queryByText('Water heater replacement')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Open journey' })).toHaveLength(2);
});

test('without an in-place read, "Open journey" is asked as its own turn', async () => {
  const { onAsk } = await show(fixtures.journeyList);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Open journey' })[0]);
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'GUIDANCE_JOURNEY_CONTINUE', entityId: 'journey-1' }) }));
});
