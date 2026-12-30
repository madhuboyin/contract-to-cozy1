import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import { BlockView, UpdateNotice } from '../ask/blocks/Blocks';
import { Thread } from '../ask/Thread';
import { decodeExecution } from '../ask/decode';

const props = { onAsk: jest.fn(), executionId: 'e1', pendingUnsupported: false };

test('summary renders text and a workflow action; links, and file intake outside the Ask screen, are disabled with a reason', async () => {
  const onAsk = jest.fn();
  await render(<BlockView onAsk={onAsk} executionId="e1" pendingUnsupported={false} block={{
    type: 'SUMMARY', id: 's', title: 'Roof', body: 'Your roof is 18 years old.', tone: 'CAUTION',
    actions: [
      { id: 'a1', label: 'What does replacement cost?', style: 'PRIMARY', interactionType: 'START_WORKFLOW', operationId: 'ROOF_COST', message: 'What does a roof replacement cost?' },
      { id: 'a2', label: 'Open roof page', style: 'SECONDARY', href: '/dashboard/roof' },
      { id: 'a3', label: 'Add a warranty', style: 'SECONDARY', interactionType: 'OPEN_FILE_INTAKE', intakeKind: 'WARRANTY' },
    ],
  }} />);
  expect(screen.getByText('Your roof is 18 years old.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'What does replacement cost?' }));
  expect(onAsk).toHaveBeenCalledWith({ message: 'What does a roof replacement cost?', launchContext: expect.objectContaining({ surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'ROOF_COST' }) });
  expect(screen.getByText('Available on the website')).toBeTruthy();
  expect(screen.getByText('Not available here')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Open roof page' }));
  expect(onAsk).toHaveBeenCalledTimes(1);
});

test('an action that would only ask one thing first asks it in a sheet, and the pick opens the form', async () => {
  jest.useFakeTimers();
  const onAsk = jest.fn();
  const choice = (label: string, entityId: string) => ({ label, description: 'About ' + label, message: `Start a ${label}.`, entityType: 'KIND', entityId });
  await render(<BlockView onAsk={onAsk} executionId="e1" pendingUnsupported={false} block={{
    type: 'SUMMARY', id: 's', title: 'Reviews', body: 'None yet.', tone: 'DEFAULT',
    actions: [{ id: 'start', label: 'Start a review', style: 'PRIMARY', interactionType: 'START_WORKFLOW', operationId: 'START', message: 'Start a review.', choices: [choice('quote', 'Q'), choice('claim', 'C')] }],
  }} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Start a review' }));
  expect(onAsk).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'claim · About claim' }));
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(onAsk).toHaveBeenCalledTimes(1);
  expect(onAsk).toHaveBeenCalledWith({ message: 'Start a claim.', launchContext: expect.objectContaining({ surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'START', entityType: 'KIND', entityId: 'C' }) });
  jest.useRealTimers();
});

test('grouped list shows the first items and expands', async () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ id: 'i' + i, title: 'Task ' + i, meta: ['Due soon'] }));
  await render(<BlockView {...props} block={{
    type: 'GROUPED_LIST', id: 'g', title: 'Maintenance', actions: [], filters: [],
    sections: [{ id: 'sec', title: 'Upcoming', count: 7, items }],
  }} />);
  expect(screen.getByText('Task 4')).toBeTruthy();
  expect(screen.queryByText('Task 6')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show 2 more' }));
  expect(screen.getByText('Task 6')).toBeTruthy();
});

test('boundary suggestions are asked; the update notice explains unsupported parts', async () => {
  const onAsk = jest.fn();
  await render(<BlockView onAsk={onAsk} executionId="e1" pendingUnsupported={false} block={{
    type: 'BOUNDARY', id: 'b', title: 'Call a pro', body: 'A wiring fault needs a person.', severity: 'CAUTION', suggestions: ['Who do I call?'],
  }} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Who do I call?' }));
  expect(onAsk).toHaveBeenCalledWith({ message: 'Who do I call?', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1' } });
  await render(<UpdateNotice blockTypes={['CHART']} pendingKinds={['CONFIRMATION']} />);
  expect(screen.getByText(/can’t be shown in this version of the app/)).toBeTruthy();
});

test('thread shows answers, lost responses and refusals with the right recovery', async () => {
  const answer = decodeExecution({ executionId: 'e', sessionId: 's', question: 'Q1', status: 'ANSWERED', suggestions: [],
    blocks: [{ type: 'EMPTY_STATE', id: 'x', title: 'Nothing yet', body: 'No records.', actions: [] }] })!;
  const onCheckAgain = jest.fn();
  const onRetry = jest.fn();
  await render(<Thread onAsk={jest.fn()} onCheckAgain={onCheckAgain} onRetry={onRetry} turns={[
    { id: '1', question: 'Q1', state: 'answer', answer },
    { id: '2', question: 'Q2', state: 'pending', input: { operationId: '2', sessionId: 's', message: 'Q2', propertyId: 'p' } },
    { id: '3', question: 'Q3', state: 'rejected', message: 'Not allowed.' },
  ]} />);
  expect(screen.getByText('No records.')).toBeTruthy();
  expect(screen.getByText(/wasn’t sent twice/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
  expect(onCheckAgain).toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Ask again' }));
  expect(onRetry).toHaveBeenCalledWith('Q3');
});

test('only a ready capability launches; one that is not ready explains why and offers no button', async () => {
  const onAsk = jest.fn();
  const capability = (id: string, readiness: string, readinessLabel: string | null) => ({
    id, label: id, description: 'd', expectedOutput: 'o', href: '/dashboard/x', inlineBoundary: 'b', readinessLabel, readinessReasons: [], releaseStage: 'ACTIVE',
    readiness, inlineLaunch: { interactionType: 'CONVERSATION_CONTINUE', operationId: 'OP_' + id, message: 'Run ' + id },
  });
  await render(<BlockView onAsk={onAsk} executionId="e1" pendingUnsupported={false} block={{
    type: 'CAPABILITY_LIST', id: 'c', title: 'Tools',
    capabilities: [capability('ready', 'READY', null), capability('off', 'UNAVAILABLE', 'Not available yet'), capability('home', 'NEEDS_PROPERTY', 'Add a home first')],
  } as never} />);
  expect(screen.getAllByRole('button', { name: 'Explore in Ask' })).toHaveLength(1);
  expect(screen.getByText('Not available yet')).toBeTruthy();
  expect(screen.getByText('Add a home first')).toBeTruthy();
  expect(screen.queryByText('Needs an app update')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Explore in Ask' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Run ready' }));
});

test('a task row says each fact once, in words, and a long section says what is left out', async () => {
  const task = { id: 't', title: 'Clean gutters', status: 'OVERDUE', timingLabel: 'Was due Aug 26, 2026', amountLabel: 'Est. $25', tone: 'CRITICAL', meta: ['Roof', 'Was due Aug 26, 2026', 'high priority', 'Estimated cost $25'] };
  await render(<BlockView {...props} block={{ type: 'GROUPED_LIST', id: 'g', title: 'Maintenance', actions: [], filters: [], sections: [{ id: 's', title: 'Overdue', count: 60, offset: 0, items: [task] }] } as never} />);
  expect(screen.getByText('Was due Aug 26, 2026 · Est. $25 · Roof · High priority')).toBeTruthy();
  expect(screen.getByText('59 more not shown here')).toBeTruthy();
});

describe('the latest question comes into view', () => {
  const answered = (id: string) => ({ id, question: 'Q ' + id, state: 'pending', input: {} }) as never;
  const sending = (id: string) => ({ id, question: 'Q ' + id, state: 'sending' }) as never;
  const noop = () => undefined;
  const thread = (turns: never[], focusId: string | null = null) => <Thread turns={turns} focusId={focusId} onAsk={noop} onCheckAgain={noop} onRetry={noop} />;
  let scroll: jest.SpyInstance;
  beforeEach(() => { scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(noop); });
  afterEach(() => scroll.mockRestore());
  const list = () => screen.getByTestId('conversation');
  const resized = () => fireEvent(list(), 'contentSizeChange', 300, 2000);
  const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  const laidOut = async () => { await resized(); await wait(90); };
  const drag = () => fireEvent(list(), 'scrollBeginDrag', {});

  test('on opening a conversation, on asking, and when the answer arrives', async () => {
    const view = await render(thread([answered('a'), answered('b')]));
    await laidOut();
    expect(scroll).toHaveBeenLastCalledWith({ index: 1, viewOffset: 0, animated: false });
    await laidOut();
    expect(scroll).toHaveBeenCalledTimes(1);
    await view.rerender(thread([answered('a'), answered('b'), sending('c')]));
    await laidOut();
    expect(scroll).toHaveBeenLastCalledWith({ index: 2, viewOffset: 0, animated: false });
    await view.rerender(thread([answered('a'), answered('b'), answered('c')]));
    await laidOut();
    expect(scroll).toHaveBeenCalledTimes(3);
  });

  test('only once the size is quiet, so rows have their new places; a drag before that cancels it', async () => {
    await render(thread([answered('a'), answered('b')]));
    await resized();
    expect(scroll).not.toHaveBeenCalled();
    await wait(30);
    await resized();
    await wait(40);
    expect(scroll).not.toHaveBeenCalled();
    await wait(50);
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockClear();
    await screen.rerender(thread([answered('a'), answered('b'), sending('c')]));
    await resized();
    await drag();
    await wait(90);
    expect(scroll).not.toHaveBeenCalled();
  });

  test('another conversation gets a fresh list, even one that shares its first answers; asking does not', async () => {
    const view = await render(thread([answered('a'), answered('b')]));
    await laidOut();
    const used = () => scroll.mock.contexts[scroll.mock.contexts.length - 1];
    const first = used();
    await view.rerender(thread([answered('a'), answered('b'), sending('c')]));
    await laidOut();
    expect(used()).toBe(first);
    await view.rerender(thread([answered('a'), answered('b'), answered('restored-c')]));
    await laidOut();
    expect(used()).not.toBe(first);
    expect(scroll).toHaveBeenLastCalledWith({ index: 2, viewOffset: 0, animated: false });
  });

  test('not for someone who scrolled away while waiting; the next question follows again', async () => {
    const view = await render(thread([answered('a'), sending('b')]));
    await laidOut();
    await drag();
    await view.rerender(thread([answered('a'), answered('b')]));
    await laidOut();
    expect(scroll).toHaveBeenCalledTimes(1);
    await view.rerender(thread([answered('a'), answered('b'), sending('c')]));
    await laidOut();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  test('a link’s own answer comes first, then new questions follow', async () => {
    const view = await render(thread([answered('a'), answered('b'), answered('c')], 'b'));
    await laidOut();
    expect(scroll.mock.calls).toEqual([[{ index: 1, viewOffset: 0, animated: false }]]);
    await view.rerender(thread([answered('a'), answered('b'), answered('c'), sending('d')], 'b'));
    await laidOut();
    expect(scroll).toHaveBeenLastCalledWith({ index: 3, viewOffset: 0, animated: false });
  });
});

test('a note that says to call 911 has the button for it; another note does not', async () => {
  const note = (body: string) => ({ type: 'BOUNDARY' as const, id: 'b', title: 'Safety first', body, severity: 'CAUTION' as const, suggestions: [] });
  await render(<BlockView onAsk={jest.fn()} executionId="e1" pendingUnsupported={false} block={note('If anyone may be in danger, call 911 now.')} />);
  expect(screen.getByRole('button', { name: 'Call 911' })).toBeTruthy();
  await render(<BlockView onAsk={jest.fn()} executionId="e1" pendingUnsupported={false} block={note('A wiring fault needs a person.')} />);
  expect(screen.queryByRole('button', { name: 'Call 911' })).toBeNull();
});
