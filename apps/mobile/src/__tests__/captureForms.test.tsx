import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Alert } from 'react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { buildAnswer, decodeCaptureRequest, editorState, needsSensitiveConsent, saveLabelOf, type CaptureForm } from '../ask/capture';
import { decodeExecution } from '../ask/decode';
import { formatDay } from '../documents/documents';
import catalog from './fixtures/captureCatalog.json';
import fixtures from './fixtures/askResponses.json';

const formOf = (name: keyof typeof fixtures): CaptureForm => {
  const answer = decodeExecution(fixtures[name]);
  if (!answer?.captures[0]) throw new Error(`no form in ${name}`);
  return answer.captures[0];
};

const asRequest = (d: (typeof catalog)[number]) => ({
  requirementId: 'r', captureKey: d.captureKey, classification: 'ENHANCEMENT_ACCURACY', state: 'UNKNOWN', title: d.title,
  question: d.question, helpText: d.helpText, inputSchema: d.inputSchema, allowNotSure: d.allowNotSure, sensitivity: d.sensitivity,
  destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1',
});

test('every form in the capture catalog can be shown and answered on mobile', () => {
  const failed = catalog.filter(d => !decodeCaptureRequest(asRequest(d))).map(d => d.captureKey);
  expect(failed).toEqual([]);
  expect(catalog.length).toBeGreaterThan(70);
});

test('an answer the app cannot render keeps the update notice instead of a form', () => {
  const raw = { ...fixtures.captureGroup, captureRequests: [{ ...fixtures.captureGroup.captureRequests[0], inputSchema: { type: 'SIGNATURE' } }] };
  const answer = decodeExecution(raw)!;
  expect(answer.captures).toEqual([]);
  expect(answer.unsupported.pendingKinds).toEqual(['CONTEXT_CAPTURE']);
  expect(decodeExecution(fixtures.captureGroup)!.unsupported.pendingKinds).toEqual([]);
});

test('answers carry only active fields, numbers as numbers, and leave empty optional fields out', () => {
  const group = formOf('captureGroup');
  if (group.kind !== 'fields') throw new Error('expected fields');
  // Follow-ups are hidden (and not sent) when there is no private outdoor space.
  expect(buildAnswer(group, { hasPrivateOutdoorSpace: false, outdoorSpaceTypes: ['DECK'], landscapingResponsibility: 'OWNER' }))
    .toEqual({ hasPrivateOutdoorSpace: false });
  const value = decodeCaptureRequest(asRequest(catalog.find(d => d.captureKey === 'CORE_BATHROOMS')!))!;
  if (value.kind !== 'fields') throw new Error('expected fields');
  expect(buildAnswer(value, { value: ' 2.5 ' })).toEqual({ value: 2.5 });
  expect(buildAnswer(value, { value: null })).toEqual({ value: null });
  const warranty = formOf('captureSelectCreate');
  if (warranty.kind !== 'select-create') throw new Error('expected select-create');
  expect(buildAnswer(warranty, { providerName: ' AHS ', category: 'APPLIANCE', policyNumber: '', startDate: '2026-01-01', expiryDate: '2027-01-01' }))
    .toEqual({ mode: 'CREATE', values: { providerName: 'AHS', category: 'APPLIANCE', startDate: '2026-01-01', expiryDate: '2027-01-01' } });
});

test('a group form shows its follow-up questions only when they apply, and saves the active answers', async () => {
  const onAct = jest.fn();
  await render(<CaptureCard form={formOf('captureGroup')} onAct={onAct} onCheckAgain={jest.fn()} />);
  expect(screen.queryByText('Who handles landscaping? *')).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save and update answer' }));
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByText('Fill in the marked details to continue.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Deck' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'I am responsible' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save and update answer' }));
  expect(onAct).toHaveBeenCalledWith('captures', {
    requirementId: 'req-outdoor_space_profile', captureKey: 'OUTDOOR_SPACE_PROFILE', expectedContextVersion: 'ctx-1',
    answer: { hasPrivateOutdoorSpace: true, outdoorSpaceTypes: ['DECK'], landscapingResponsibility: 'OWNER' },
  });
});

test('financial details need the tick before an existing record is picked or a new one is saved', async () => {
  const onAct = jest.fn();
  await render(<CaptureCard form={formOf('captureSelectCreate')} onAct={onAct} onCheckAgain={jest.fn()} />);
  const existing = screen.getByRole('button', { name: 'AHS home plan · Ends March 1, 2027' });
  expect(existing.props.accessibilityState.disabled).toBe(true);
  await fireEvent(screen.getByLabelText('I confirm this warranty can be saved to the home record.'), 'valueChange', true);
  await fireEvent.press(screen.getByRole('button', { name: 'AHS home plan · Ends March 1, 2027' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({
    captureKey: 'WARRANTY_SELECT_OR_CREATE', answer: { mode: 'SELECT', entityId: 'war-1' }, sensitiveDataConfirmed: true,
  }));
});

test('a skippable question can be skipped without saving anything', async () => {
  const onAct = jest.fn();
  await render(<CaptureCard form={formOf('captureSkippable')} onAct={onAct} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Skip for now' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({ answer: { $skip: true } }));
  expect(onAct.mock.calls[0][1]).not.toHaveProperty('sensitiveDataConfirmed');
});

test('the record editor sends the whole record, blanks hidden fields, and waits for a change', async () => {
  const form = formOf('captureEditor');
  if (form.kind !== 'editor') throw new Error('expected editor');
  // A category without a plan name hides that field, and it is sent blank (web RecordEditor).
  expect(editorState(form, { ...form.initial, category: 'APPLIANCE' }).normalized.planName).toBe('');
  const onAct = jest.fn();
  await render(<CaptureCard form={form} onAct={onAct} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Review changes' }));
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByText('Nothing has changed yet.')).toBeTruthy();
  // The date comes from a calendar: up to the year, then the month and the day.
  await fireEvent.press(screen.getByRole('button', { name: 'Expiry date' }));
  await fireEvent.press(screen.getByRole('button', { name: /, change month and year$/ }));
  await fireEvent.press(screen.getByRole('button', { name: /, change year$/ }));
  await fireEvent.press(screen.getByRole('button', { name: '2028' }));
  await fireEvent.press(screen.getByRole('button', { name: 'March 2028' }));
  await fireEvent.press(screen.getByRole('button', { name: 'March 1, 2028' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Review changes' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({
    captureKey: 'WARRANTY_UPDATE_INPUTS',
    answer: { providerName: 'AHS', category: 'HOME_WARRANTY_PLAN', expiryDate: '2028-03-01', cost: '540.00', purchasedOn: 'YEAR|2024', planName: 'ShieldPlus' },
  }));
});

test('the record editor blocks a malformed value and opens the section that holds it', async () => {
  const onAct = jest.fn();
  await render(<CaptureCard form={formOf('captureEditor')} onAct={onAct} onCheckAgain={jest.fn()} />);
  expect(screen.queryByLabelText('Cost')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Coverage terms' }));
  await fireEvent.changeText(screen.getByLabelText('Cost'), '12abc');
  await fireEvent.press(screen.getByRole('button', { name: 'Coverage terms' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Review changes' }));
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByText('Enter an amount in dollars, such as 850 or 850.50.')).toBeTruthy();
});

test('a long form opens in its own sheet, keeps what was typed when put aside, and asks before discarding', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const onAct = jest.fn();
  await render(<CaptureCard form={formOf('captureSelectCreate')} sheet="closed" onAct={onAct} onCheckAgain={jest.fn()} />);
  expect(screen.queryByTestId('form-sheet')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  expect(screen.getByTestId('form-sheet')).toBeTruthy();
  await fireEvent.changeText(screen.getAllByLabelText(/provider/i)[0], 'AHS');
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(alert).toHaveBeenCalledWith('Leave this form?', 'Nothing has been saved.', expect.anything());
  expect(onAct).not.toHaveBeenCalled();
  const discard = (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find(b => b.text === 'Discard')!;
  await act(async () => discard.onPress!());
  expect(onAct).toHaveBeenCalledWith('cancel', {});
  alert.mockRestore();
});

test('a form that has just arrived opens by itself; one question stays on the page', async () => {
  jest.useFakeTimers();
  await render(<CaptureCard form={formOf('captureSelectCreate')} sheet="open" onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(screen.getByTestId('form-sheet')).toBeTruthy();
  jest.useRealTimers();
  await screen.unmount();
  await render(<CaptureCard form={formOf('captureSkippable')} sheet="open" onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  expect(screen.queryByRole('button', { name: 'Open the form' })).toBeNull();
});

test('a what-if that says nothing is saved asks for no consent to save', () => {
  const what = (over: object) => decodeCaptureRequest({
    requirementId: 'r', captureKey: 'REPAIR_REPLACE_WHAT_IF_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Try different numbers for Dryer', question: 'Which numbers would you like to change?',
    helpText: 'This is a what-if: nothing is saved.', inputSchema: { type: 'GROUP', fields: [{ key: 'a', label: 'Next repair cost ($)', required: false, inputSchema: { type: 'NUMBER' } }] },
    allowNotSure: false, sensitivity: 'FINANCIAL', destinationLabel: 'Used for this what-if only; nothing is saved', confirmationText: null, expectedContextVersion: 'v1', ...over,
  })!.request;
  expect(needsSensitiveConsent(what({}))).toBe(false);
  expect(saveLabelOf(what({}))).toBe('See the difference');
  // One that is saved still asks.
  expect(needsSensitiveConsent(what({ helpText: null, destinationLabel: 'Saved to your financing profile' }))).toBe(true);
});

test('pressing the main button goes to the first detail that needs attention', async () => {
  const at = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined).mockClear();
  const onAct = jest.fn();
  const fields = ['Name', 'Provider', 'Amount'].map((label, i) => ({ key: label.toLowerCase(), label, required: i > 0, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } }));
  const form = decodeCaptureRequest({
    requirementId: 'r', captureKey: 'K', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Check a quote', question: 'q', helpText: null, inputSchema: { type: 'GROUP', fields },
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1',
  })!;
  jest.useFakeTimers();
  try {
    await render(<CaptureCard form={form} sheet="open" onAct={onAct} onCheckAgain={jest.fn()} />);
    await act(async () => { jest.advanceTimersByTime(500); });
    await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
    const focused = () => at.mock.calls.filter(call => call[1] === 'focus').map(call => call[0]);
    expect(focused()).toHaveLength(1);
    expect(onAct).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Provider'), 'Acme');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
    expect(focused()).toHaveLength(2);
    expect(focused()[1]).not.toBe(focused()[0]);
  } finally { jest.useRealTimers(); }
});

test('a day with no time stays that day west of Greenwich', () => {
  expect(formatDay('2026-12-15T00:00:00.000Z')).toBe('Dec 15, 2026');
  expect(formatDay(null)).toBe('Not recorded');
});

test('the next step of a form starts clean, and what is settled is one line with a way to change it', async () => {
  const type = (over: object) => ({ key: 'category', label: 'Type', kind: 'SELECT', section: 'm', required: true, options: ['Paint', 'Tile', 'Door'].map(label => ({ label, value: label.toUpperCase() })), ...over });
  const step = (fields: object[], original: object) => decodeCaptureRequest({
    requirementId: 'material-spec-inputs', captureKey: 'MATERIAL_SPEC_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Record a material', question: 'q', helpText: null,
    inputSchema: { type: 'GROUP', fields: [{ key: 'category', label: 'Type', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } }] }, allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1',
    editor: { recordLabel: 'Record a material', mode: 'add', saveLabel: 'Continue', sections: [{ id: 'm', title: 'Material' }], fields, original },
  })!;
  const onAct = jest.fn();
  const card = (form: CaptureForm) => <CaptureCard form={form} onAct={onAct} onCheckAgain={jest.fn()} />;
  const { rerender } = await render(card(step([type({})], { category: '' })));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Paint' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(onAct).toHaveBeenCalledTimes(1);
  await rerender(card(step([type({ disabledReason: 'Chosen in the previous step.' }), { key: 'label', label: 'Name', kind: 'TEXT', section: 'm', required: true, maxLength: 120 }], { category: 'PAINT', label: '' })));
  expect(screen.queryByText(/is required/)).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Tile' })).toBeNull();
  expect(screen.getByText('Paint')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Change' }));
  expect(onAct.mock.calls[1]).toEqual(['captures', expect.objectContaining({ answer: { category: '' } })]);
});
