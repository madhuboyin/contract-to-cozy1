import { fireEvent, render, screen } from '@testing-library/react-native';
import { Thread } from '../ask/Thread';
import { decodeExecution } from '../ask/decode';
import fixtures from './fixtures/askResponses.json';

// Server-shaped responses (each one passes the backend's AskExecutionResponseSchema; see
// apps/backend/tests/unit/mobileAskFixtures.test.js). This is how this build behaves against what the server
// sends today, including content newer than this build: it shows what it knows and says what it cannot.
const show = async (raw: unknown, onPrompt = jest.fn()) => {
  const answer = decodeExecution(raw)!;
  expect(answer).not.toBeNull();
  await render(<Thread header={null} onPrompt={onPrompt} onCheckAgain={jest.fn()} onRetry={jest.fn()}
    turns={[{ id: answer.executionId, question: answer.question, state: 'answer', answer }]} />);
  return answer;
};

test('a maintenance list renders its rows, and its workflow and link actions stay disabled', async () => {
  const onPrompt = jest.fn();
  const answer = await show(fixtures.maintenanceList, onPrompt);
  expect(answer.unsupported).toEqual({ blockTypes: [], pendingKinds: [] });
  expect(screen.getByText('Replace HVAC filter')).toBeTruthy();
  expect(screen.getByText('Maintenance schedule')).toBeTruthy();
  // Real follow-up buttons are START_WORKFLOW actions (the server never sends a bare message action). They
  // need the Phase 2 workflow handlers, so this build disables them; plain-text suggestions still work.
  await fireEvent.press(screen.getByRole('button', { name: 'Snooze reminders' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Open maintenance page' }));
  expect(onPrompt).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Which of these is most urgent?' }));
  expect(onPrompt).toHaveBeenCalledWith('Which of these is most urgent?');
});

test('blocks newer than this build are counted and announced, and the known ones still render', async () => {
  const answer = await show(fixtures.newerServer);
  expect(answer.blocks.map(b => b.type)).toEqual(['SUMMARY']);
  expect(answer.unsupported.blockTypes).toEqual(['METRIC_ROW', 'TIMELINE', 'LIMITATION']);
  expect(screen.getByText('About $3,100 a month, mostly mortgage.')).toBeTruthy();
  expect(screen.getByText(/update/i)).toBeTruthy();
});

test('an emergency boundary renders as an alert with its safety text', async () => {
  await show(fixtures.emergencyBoundary);
  expect(screen.getByText(/Get everyone outside/)).toBeTruthy();
});

test('empty and error states render; file intake waits for Phase 2', async () => {
  const answer = await show(fixtures.emptyAndError);
  expect(answer.unsupported.blockTypes).toEqual([]);
  expect(screen.getByText('No warranties yet')).toBeTruthy();
  expect(screen.getByText('Recalls unavailable')).toBeTruthy();
});

test('an answer that needs a confirmation is shown, and its confirm action cannot be pressed', async () => {
  const onPrompt = jest.fn();
  const answer = await show(fixtures.needsConfirmation, onPrompt);
  expect(answer.unsupported.pendingKinds).toEqual(['CONFIRMATION']);
  await fireEvent.press(screen.getByRole('button', { name: 'Mark done' }));
  expect(onPrompt).not.toHaveBeenCalled();
});
