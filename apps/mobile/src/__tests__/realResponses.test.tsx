import { fireEvent, render, screen } from '@testing-library/react-native';
import { Thread } from '../ask/Thread';
import { IntakeContext } from '../intake/IntakeContext';
import { decodeExecution } from '../ask/decode';
import fixtures from './fixtures/askResponses.json';

// Server-shaped responses (each one passes the backend's AskExecutionResponseSchema; see
// apps/backend/tests/unit/mobileAskFixtures.test.js). This is how this build behaves against what the server
// sends today, including content newer than this build: it shows what it knows and says what it cannot.
const homes = [{ id: 'home-1', label: '12 Elm Street' }, { id: 'home-2', label: 'Lake cabin' }];
const show = async (raw: unknown) => {
  const answer = decodeExecution(raw, Date.parse('2026-12-29T15:00:00.000Z'))!;
  expect(answer).not.toBeNull();
  const onAsk = jest.fn();
  const onAct = jest.fn();
  await render(<Thread homes={homes} onAsk={onAsk} onAct={onAct} onCheckAgain={jest.fn()} onRetry={jest.fn()}
    turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} />);
  return { answer, onAsk, onAct };
};

test('a maintenance list: its workflow button runs in Ask with its operation; the desktop link stays disabled', async () => {
  const { answer, onAsk } = await show(fixtures.maintenanceList);
  expect(answer.unsupported).toEqual({ blockTypes: [], pendingKinds: [] });
  expect(screen.getByText('Replace HVAC filter')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Open maintenance page' }));
  expect(onAsk).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Snooze reminders' }));
  expect(onAsk).toHaveBeenCalledWith({ message: 'Snooze maintenance reminders', launchContext: expect.objectContaining({
    surface: 'MOBILE_ASK', sourceExecutionId: 'exec-maintenance', operationId: 'MAINTENANCE_REMINDER_SNOOZE',
  }) });
  await fireEvent.press(screen.getByRole('button', { name: 'Which of these is most urgent?' }));
  expect(onAsk).toHaveBeenLastCalledWith({ message: 'Which of these is most urgent?', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'exec-maintenance' } });
});

test('blocks newer than this build are counted and announced, and the known ones still render', async () => {
  const { answer } = await show(fixtures.newerServer);
  expect(answer.blocks.map(b => b.type)).toEqual(['SUMMARY', 'METRIC_ROW', 'LIMITATION']);
  expect(answer.unsupported.blockTypes).toEqual(['FUTURE_BLOCK']);
  expect(screen.getByText('$2,400')).toBeTruthy();
  expect(screen.getByText(/Update the app/)).toBeTruthy();
});

test('the Wave 2A cards render; a capability launches inline; created and related records are named, not linked', async () => {
  const { answer, onAsk } = await show(fixtures.wave2ABlocks);
  expect(answer.unsupported.blockTypes).toEqual([]);
  expect(screen.getByText('$1,240')).toBeTruthy();
  // Assumptions are about the answer, so they wait behind a row that names them; a caution stays in view.
  expect(screen.queryByText(/6 kW system/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^About this answer/ }));
  expect(screen.getByText(/6 kW system/)).toBeTruthy();
  expect(screen.getByText('Roof shading was not measured.')).toBeTruthy();
  expect(screen.getByText('Roof inspection.pdf')).toBeTruthy();
  expect(screen.getByText('Get solar quotes')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Explore in Ask' }));
  expect(onAsk).toHaveBeenCalledWith({ message: 'Compare my solar quotes', launchContext: expect.objectContaining({ operationId: 'QUOTE_COMPARISON', capabilityId: 'solar-quotes' }) });
});

test('an emergency boundary renders with its safety text', async () => {
  await show(fixtures.emergencyBoundary);
  expect(screen.getByText(/Get everyone outside/)).toBeTruthy();
});

test('a clarification: an option sends its own option id; free text sends the answer; never mind cancels', async () => {
  const { onAct } = await show(fixtures.needsClarification);
  expect(screen.getByText('Which furnace do you mean?')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Attic furnace' }));
  expect(onAct).toHaveBeenCalledWith('t1', 'exec-clarify', 'clarifications', { clarificationVersion: 1, optionId: 'attic' });
  await fireEvent.press(screen.getByRole('button', { name: 'Or type a specific detail' }));
  await fireEvent.changeText(screen.getByLabelText('Your answer'), '  the old one ');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(onAct).toHaveBeenLastCalledWith('t1', 'exec-clarify', 'clarifications', { clarificationVersion: 1, answer: 'the old one' });
  await fireEvent.press(screen.getByRole('button', { name: 'Never mind' }));
  expect(onAct).toHaveBeenLastCalledWith('t1', 'exec-clarify', 'cancel', {});
});

test('a home question lists the person’s homes', async () => {
  const { onAct } = await show(fixtures.needsProperty);
  await fireEvent.press(screen.getByRole('button', { name: 'Lake cabin' }));
  expect(onAct).toHaveBeenCalledWith('t1', 'exec-property', 'property', { propertyId: 'home-2' });
});

test('an entity question answered by a list is answered from its row buttons, not a second card', async () => {
  const { onAsk } = await show(fixtures.entitySelection);
  expect(screen.queryByText('Which item?')).toBeNull();
  await fireEvent.press(screen.getAllByHintText('Choose')[1]);
  expect(onAsk).toHaveBeenCalledWith({ message: 'Is the tankless unit under warranty?', launchContext: expect.objectContaining({
    operationId: 'WARRANTY_COVERAGE', entityType: 'INVENTORY_ITEM', entityId: 'inv-2', sourceExecutionId: 'exec-entity',
  }) });
});

test('"Which HVAC system?" is a list to pick from, with no typed-answer box beside it', async () => {
  const raw = structuredClone(fixtures.entitySelection);
  raw.blocks[0].id = 'hvac-system-selection';
  const { onAsk } = await show(raw);
  expect(screen.queryByPlaceholderText('Type your answer')).toBeNull();
  await fireEvent.press(screen.getAllByHintText('Choose')[0]);
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'INVENTORY_ITEM', entityId: 'inv-1' }) }));
});

test('a confirmation: shown for review, confirmed with its version; the workflow button behind it waits', async () => {
  const { answer, onAct } = await show(fixtures.needsConfirmation);
  expect(answer.unsupported.pendingKinds).toEqual([]);
  expect(screen.getByText('Clean gutters will be marked done.')).toBeTruthy();
  const buttons = screen.getAllByRole('button', { name: 'Mark done' });
  await fireEvent.press(buttons[buttons.length - 1]);
  expect(onAct).toHaveBeenCalledWith('t1', 'exec-confirm', 'confirm', { confirmationVersion: 1, consentConfirmed: true });
});

test('a destructive confirmation needs its required edit and an explicit tick before it can run', async () => {
  const { onAct } = await show(fixtures.editableConfirmation);
  // One thing to do at a time: nothing to confirm or agree to until the reason has been chosen.
  expect(screen.queryByRole('button', { name: 'Delete task' })).toBeNull();
  expect(screen.queryByLabelText('I understand this cannot be undone.')).toBeNull();
  // Adding it opens the form's own screen; sending it is a server-validated edit, never a write.
  await fireEvent.press(screen.getByRole('button', { name: /^Add / }));
  await fireEvent.press(screen.getByRole('button', { name: 'Back to review' }));
  expect(onAct).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('radio', { name: 'Not needed' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Back to review' }));
  expect(onAct).toHaveBeenCalledWith('t1', 'exec-delete', 'confirm/edit', { confirmationVersion: 3, edits: { reason: 'NOT_NEEDED' } });
  // The edit has not come back as a new version yet.
  expect(screen.queryByRole('button', { name: 'Delete task' })).toBeNull();
  await screen.unmount();
  const chosen = JSON.parse(JSON.stringify(fixtures.editableConfirmation));
  Object.assign(chosen.confirmation, { version: 4 });
  chosen.confirmation.editableFields[0].value = 'NOT_NEEDED';
  const next = await show(chosen);
  const confirm = () => screen.getByRole('button', { name: 'Delete task' });
  expect(confirm().props.accessibilityState.disabled).toBe(true);
  await fireEvent(screen.getByLabelText('I understand this cannot be undone.'), 'valueChange', true);
  await fireEvent.press(confirm());
  expect(next.onAct).toHaveBeenCalledWith('t1', 'exec-delete', 'confirm', { confirmationVersion: 4, consentConfirmed: true });
});

test('an outcome not yet known is checked, never offered as a fresh confirmation', async () => {
  const { onAct } = await show(fixtures.outcomeUnknown);
  expect(screen.queryByRole('button', { name: 'Mark done' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(onAct).toHaveBeenCalledWith('t1', 'exec-running', 'confirm', { confirmationVersion: 1, consentConfirmed: true });
});

test('typed suggested actions replace text suggestions and carry their selection proof', async () => {
  const { onAsk } = await show(fixtures.suggestedActions);
  expect(screen.queryByText('This text suggestion is replaced by the typed action')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Plan for replacement' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({
    message: 'Help me plan for a roof replacement',
    suggestedActionSelection: { suggestedActionId: 'v1.roof_plan_0123456789ab', suggestedActionFromExecutionId: 'exec-suggest', message: 'Help me plan for a roof replacement' },
  }));
});

test('empty and error states render; "Add a warranty" opens the file intake preset to a warranty', async () => {
  const answer = decodeExecution(fixtures.emptyAndError, Date.parse('2026-12-29T15:00:00.000Z'))!;
  const openIntake = jest.fn();
  const onAsk = jest.fn();
  await render(
    <IntakeContext.Provider value={openIntake}>
      <Thread homes={homes} onAsk={onAsk} onCheckAgain={jest.fn()} onRetry={jest.fn()}
        turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} />
    </IntakeContext.Provider>,
  );
  expect(screen.getByText('No warranties yet')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Add a warranty' }));
  expect(openIntake).toHaveBeenCalledWith('WARRANTY');
  expect(onAsk).not.toHaveBeenCalled();
});
