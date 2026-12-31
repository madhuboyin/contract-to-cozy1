import { nudged } from '../ask/WhatIfResult';
import { UploadHomeContext } from '../ask/UploadHome';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Dimensions } from 'react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { buildAnswer, decodeCaptureRequest, editorState, firstEndDay, formProblems, needsSensitiveConsent, saveLabelOf, stepOf, titleWithout, type CaptureForm } from '../ask/capture';
import { decodeExecution } from '../ask/decode';
import { editorTucked, saysNothingNew, tucked } from '../ask/formLayout';
import { ConfirmationCard } from '../ask/Interactions';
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
  const existing = screen.getByRole('button', { name: 'AHS home plan · Ends Mar 1, 2027' });
  expect(existing.props.accessibilityState.disabled).toBe(true);
  await fireEvent(screen.getByLabelText('I confirm this warranty can be saved to the home record.'), 'valueChange', true);
  await fireEvent.press(screen.getByRole('button', { name: 'AHS home plan · Ends Mar 1, 2027' }));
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
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByText('Nothing has changed yet.')).toBeTruthy();
  // The date comes from a calendar: up to the year, then the month and the day.
  await fireEvent.press(screen.getByRole('button', { name: 'Expiry date' }));
  await fireEvent.press(screen.getByRole('button', { name: /, change month and year$/ }));
  await fireEvent.press(screen.getByRole('button', { name: /, change year$/ }));
  await fireEvent.press(screen.getByRole('button', { name: '2028' }));
  await fireEvent.press(screen.getByRole('button', { name: 'March 2028' }));
  await fireEvent.press(screen.getByRole('button', { name: 'March 1, 2028' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({
    captureKey: 'WARRANTY_UPDATE_INPUTS',
    answer: { providerName: 'AHS', category: 'HOME_WARRANTY_PLAN', expiryDate: '2028-03-01', cost: '540.00', purchasedOn: 'YEAR|2024', planName: 'ShieldPlus' },
  }));
});

test('the record editor blocks a malformed value and opens the part that holds it', async () => {
  const onAct = jest.fn();
  await render(<CaptureCard form={formOf('captureEditor')} onAct={onAct} onCheckAgain={jest.fn()} />);
  expect(screen.queryByLabelText('Cost')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  await fireEvent.changeText(screen.getByLabelText('Cost'), '12abc');
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByText('Enter an amount in dollars, such as 850 or 850.50.')).toBeTruthy();
});

test('a form nothing was entered in closes without asking, also after its answer was refreshed', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  alert.mockClear();
  const onAct = jest.fn();
  const card = () => <CaptureCard form={formOf('captureSelectCreate')} sheet="closed" onAct={onAct} onCheckAgain={jest.fn()} />;
  await render(card());
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  await screen.rerender(card());
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(alert).not.toHaveBeenCalled();
  // The form's own sheet goes first; the card is dropped once it has.
  expect(onAct).not.toHaveBeenCalled();
  await waitFor(() => expect(onAct).toHaveBeenCalledWith('cancel', {}));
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
  // The form's own sheet goes first; the card is dropped once it has.
  expect(onAct).not.toHaveBeenCalled();
  await waitFor(() => expect(onAct).toHaveBeenCalledWith('cancel', {}));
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

test('a what-if the server says saves nothing asks for no consent to save', () => {
  const what = (over: object) => decodeCaptureRequest({
    requirementId: 'r', captureKey: 'REPAIR_REPLACE_WHAT_IF_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Try different numbers for Dryer', question: 'Which numbers would you like to change?',
    helpText: 'This is a what-if: nothing is saved.', inputSchema: { type: 'GROUP', fields: [{ key: 'a', label: 'Next repair cost ($)', required: false, inputSchema: { type: 'NUMBER' } }] },
    allowNotSure: false, sensitivity: 'FINANCIAL', saves: 'NOTHING', destinationLabel: 'Used for this what-if only', confirmationText: null, expectedContextVersion: 'v1', ...over,
  })!.request;
  expect(needsSensitiveConsent(what({}))).toBe(false);
  expect(saveLabelOf(what({}))).toBe('See the difference');
  // One that is saved still asks.
  expect(needsSensitiveConsent(what({ saves: 'NOW' }))).toBe(true);
});

test('the page moves to the first detail that needs attention: typing starts in a text field, and any other control is pointed out', async () => {
  /* eslint-disable-next-line @typescript-eslint/no-require-imports */
  const typing = (require('@react-native/jest-preset/jest/MockNativeMethods').default.focus as jest.Mock).mockClear();
  const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => undefined).mockClear();
  const at = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined).mockClear();
  const onAct = jest.fn();
  const fields = ['Name', 'Provider', 'Covered'].map((label, i) => ({ key: label.toLowerCase(), label, required: i > 0, inputSchema: i < 2 ? { type: 'SHORT_TEXT', maxLength: 80 } : { type: 'BOOLEAN', trueLabel: 'Yes', falseLabel: 'No' } }));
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
    expect(typing).toHaveBeenCalledTimes(1);
    expect(said).toHaveBeenCalledWith('Fill this in.', { queue: true });
    expect(focused()).toHaveLength(0);
    expect(screen.getAllByTestId('field-problem-mark')).toHaveLength(2);
    expect(onAct).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Provider'), 'Acme');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
    expect(typing).toHaveBeenCalledTimes(1);
    expect(focused()).toHaveLength(1);
    expect(screen.getAllByTestId('field-problem-mark')).toHaveLength(1);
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

const sheetForm = (over: object) => decodeCaptureRequest({
  requirementId: 'r', captureKey: 'K', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Add an item', question: 'Which item would you like to add?', helpText: null,
  allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1', ...over,
})!;
const openSheet = async (form: CaptureForm) => {
  const onAct = jest.fn();
  await render(<CaptureCard form={form} sheet="closed" onAct={onAct} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  return onAct;
};
const words = (key: string, label: string, over: object = {}) => ({ key, label, required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 }, ...over });

test('a longer form asks for what it needs, and keeps the rest behind Additional details', async () => {
  const onAct = await openSheet(sheetForm({
    inputSchema: { type: 'GROUP', fields: [words('name', 'Item name', { required: true }), words('brand', 'Brand', { helpText: 'Optional.' }), words('model', 'Model'),
      words('serial', 'Serial number', { helpText: 'Optional: on the back.' }), words('notes', 'Notes'), words('room', 'Room')] },
    currentAnswer: { room: 'Kitchen' },
  }));
  // The title and the fields already ask it.
  expect(screen.queryByText('Which item would you like to add?')).toBeNull();
  expect(screen.getByLabelText('Item name')).toBeTruthy();
  // What is filled in already is never tucked away.
  expect(screen.getByLabelText('Room').props.value).toBe('Kitchen');
  expect(screen.queryByLabelText('Brand')).toBeNull();
  expect(screen.getByText('Brand, Model, Serial number and 1 more')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  expect(screen.queryByText('Optional.')).toBeNull();
  expect(screen.getByText('On the back.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Brand'), 'Bosch');
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  await fireEvent.changeText(screen.getByLabelText('Item name'), 'Dishwasher');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  // Closing it again loses nothing.
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({ answer: { name: 'Dishwasher', brand: 'Bosch', room: 'Kitchen' } }));
});

test('a mistake in a tucked field opens it again when saving', async () => {
  const onAct = await openSheet(sheetForm({ inputSchema: { type: 'GROUP', fields: [words('name', 'Item name', { required: true }), words('a', 'Brand'), words('b', 'Model'),
    { key: 'cost', label: 'Cost', required: false, inputSchema: { type: 'NUMBER', min: 0, max: 100 } }] }, currentAnswer: { name: 'Dishwasher' } }));
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  await fireEvent.changeText(screen.getByLabelText('Cost'), '900');
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Cost')).toBeTruthy();
});

test('a new warranty: no question about choosing one, both dates on one line, the tick last', async () => {
  const before = Dimensions.get('window');
  const form = decodeCaptureRequest(asRequest(catalog.find(d => d.captureKey === 'WARRANTY_SELECT_OR_CREATE')!))!;
  // Large text gets a line for each date.
  Dimensions.set({ window: { ...before, width: 393, fontScale: 2 } });
  await openSheet(form);
  expect(screen.getAllByText('Choose')).toHaveLength(3);
  await screen.unmount();
  Dimensions.set({ window: { ...before, width: 393, fontScale: 1 } });
  await openSheet(form);
  expect(screen.queryByText('Which warranty should this claim use?')).toBeNull();
  expect(screen.getAllByText('Choose').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByRole('button', { name: 'Coverage start date' })).toBeTruthy();
  const page = JSON.stringify(screen.toJSON());
  expect(page.indexOf('Coverage expiry date')).toBeLessThan(page.indexOf('I confirm this information'));
  expect(page).toContain('I confirm this information');
  Dimensions.set({ window: before });
});

test('many questions with the same few answers are one list, a line each', async () => {
  const levels = ['Beginner', 'Intermediate', 'Advanced'].map(label => ({ label, value: label.toUpperCase() }));
  const onAct = await openSheet(sheetForm({
    title: 'How comfortable are you?', inputSchema: { type: 'GROUP', fields: ['Plumbing', 'Electrical', 'Painting', 'Flooring'].map(label => ({ key: label.toLowerCase(), label, required: false, inputSchema: { type: 'SINGLE_SELECT', options: levels } })) },
    currentAnswer: { painting: 'ADVANCED' },
  }));
  expect(screen.getAllByText('Choose')).toHaveLength(3);
  expect(screen.queryByRole('radio', { name: 'Beginner' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Plumbing' }));
  expect(screen.queryByLabelText('Search Plumbing')).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Beginner' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({ answer: { plumbing: 'BEGINNER', painting: 'ADVANCED' } }));
});

test('only a question the fields already ask is left out; a follow-up stays with its question', () => {
  expect(saysNothingNew('What did the provider quote?')).toBe(true);
  for (const q of ['What price did you accept from Bright Electric?', 'How much a month? The plan suggests $300.', 'Enter the figures exactly as shown.', 'What replaces "Tile"?']) expect(saysNothingNew(q)).toBe(false);
  const f = (key: string, over: object = {}) => ({ key, label: key, required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 9 }, ...over }) as never;
  const all = [f('a', { required: true }), f('b'), f('c'), f('d'), f('e', { when: { fieldKey: 'd', operator: 'EQUALS', value: 'x' } })];
  expect([...tucked(all, {})]).toEqual(['b', 'c', 'd', 'e']);
  expect([...tucked(all.slice(1), {})]).toEqual([]);
  expect([...tucked([...all, f('g', { required: true, when: { fieldKey: 'b', operator: 'EQUALS', value: 'x' } })], {})]).toEqual(['c', 'd', 'e']);
});

test('a form about a recorded item names it once, above the fields, and says which step this is', async () => {
  await openSheet(sheetForm({ title: 'Record warranty for Kitchen Dishwasher', question: 'Which warranty covers your Kitchen Dishwasher?', about: { name: 'Kitchen Dishwasher', detail: 'BOSCH · Kitchen' },
    inputSchema: { type: 'GROUP', fields: [words('p', 'Provider', { required: true }), words('n', 'Number')] } }));
  expect(screen.getByLabelText('Kitchen Dishwasher, BOSCH · Kitchen')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Record warranty' })).toBeTruthy();
  expect(screen.queryByText('Which warranty covers your Kitchen Dishwasher?')).toBeNull();
  expect(screen.getByLabelText('Step 1 of 2')).toBeTruthy();
});

test('a step is counted only when a review is known to follow; a title never loses its meaning with the name', () => {
  const fields = [words('a', 'A', { required: true }), words('b', 'B')];
  const group = (over: object) => stepOf(sheetForm({ inputSchema: { type: 'GROUP', fields }, ...over }));
  expect(group({})).toEqual({ at: 1, of: 2 });
  expect(group({ captureKey: 'REPAIR_REPLACE_WHAT_IF_INPUTS' })).toBeNull();
  expect(group({ classification: 'ENHANCEMENT_ACCURACY' })).toBeNull();
  const material = (saveLabel: string) => stepOf(sheetForm({ captureKey: 'MATERIAL_SPEC_INPUTS', inputSchema: { type: 'GROUP', fields }, editor: { recordLabel: 'm', mode: 'add', saveLabel, sections: [], fields: [], original: {} } }));
  expect([material('Continue'), material('Continue to review')]).toEqual([{ at: 1, of: 3 }, { at: 2, of: 3 }]);
  expect(titleWithout('Try different numbers for Dryer', 'Dryer')).toBe('Try different numbers');
  expect(titleWithout('Is coverage worth it for Dryer?', 'Dryer')).toBe('Is coverage worth it?');
  expect(titleWithout('Edit Dryer', 'Dryer')).toBe('Edit details');
  expect(titleWithout('Complete Dryer details', 'Dryer')).toBe('Complete details');
  expect(titleWithout('Dryer', 'Dryer')).toBe('Dryer');
  expect(titleWithout('Add a note', 'Dryer')).toBe('Add a note');
});

test('the related record list puts what fits the chosen service first, keeps a pick that does not, and still has the rest', async () => {
  const o = (label: string, value: string) => ({ label, value });
  await openSheet(sheetForm({ inputSchema: { type: 'GROUP', fields: [
    { key: 'serviceCategory', label: 'Service', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [o('Plumbing', 'PLUMBING'), o('HVAC', 'HVAC'), o('Moving', 'MOVING')] } },
    { key: 'linked', label: 'Related', required: false, inputSchema: { type: 'SINGLE_SELECT', options: [o('None', 'NO'), o('Item: Sofa', 's'), o('Item: Furnace', 'f')],
      narrowing: { by: 'serviceCategory', suits: { w: ['PLUMBING'], f: ['HVAC'] }, older: [o('Item: Water heater', 'w')] } } },
  ] } }));
  const open = () => fireEvent.press(screen.getByRole('button', { name: 'Related' }));
  const listed = () => screen.queryAllByRole('radio').map(r => r.props.accessibilityLabel).filter(l => /^(Item|None)/.test(l));
  await open();
  expect(listed()).toEqual(['None', 'Item: Sofa', 'Item: Furnace', 'Item: Water heater']);
  await fireEvent.press(screen.getByRole('radio', { name: 'Item: Sofa' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Plumbing' }));
  await open();
  expect(listed()).toEqual(['None', 'Item: Sofa', 'Item: Water heater']);
  await fireEvent.press(screen.getByRole('button', { name: 'Show all 3' }));
  expect(listed()).toHaveLength(4);
});

test('trying numbers up and down moves by round amounts and stays in range', () => {
  expect([nudged('400', true, { max: 1e7 }), nudged('432', true, { max: 1e7 }), nudged('432', false, { max: 1e7 }), nudged('1800', true, { max: 1e7 }), nudged('1000', false, { max: 1e7 })]).toEqual(['450', '450', '400', '2000', '950']);
  expect([nudged('6', false, { max: 40 }), nudged('40', true, { max: 40 }), nudged('0', false, { max: 40 }), nudged('', true, { max: 40 })]).toEqual(['5', '40', '0', '1']);
});

test('the repair or replace form shows what the numbers come to as they change, and can start over', async () => {
  const { api } = jest.requireActual('../services') as typeof import('../services');
  const from = { verdict: 'Repair and monitor', annualRepairRiskCents: 22000, breakEvenMonths: 90 };
  const ask = jest.spyOn(api.ask, 'repairWhatIf').mockImplementation(async (_p, _i, answer) => ({ from, recorded: true, result: answer.repair === 400 ? null : { verdict: 'Replace soon', annualRepairRiskCents: 40000, breakEvenMonths: 12 } }));
  const form = sheetForm({ captureKey: 'REPAIR_REPLACE_WHAT_IF_INPUTS', about: { name: 'Dryer', itemId: 'i1' }, currentAnswer: { repair: 400 },
    inputSchema: { type: 'GROUP', fields: [{ key: 'repair', label: 'Next repair cost', required: false, inputSchema: { type: 'NUMBER', min: 0, max: 100000 } }, { key: 'cash', label: 'Cash', required: false, inputSchema: { type: 'NUMBER', min: 0, max: 100000 } }] } });
  jest.useFakeTimers();
  try {
    await render(<UploadHomeContext.Provider value="p1"><CaptureCard form={form} sheet="open" onAct={jest.fn()} onCheckAgain={jest.fn()} /></UploadHomeContext.Provider>);
    const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(1500); });
    await settle();
    await settle();
    expect(screen.getByText('Recorded now')).toBeTruthy();
    expect(screen.getByText('Repair and monitor')).toBeTruthy();
    const more = screen.getByRole('button', { name: 'More: Next repair cost' });
    await fireEvent.press(more);
    await fireEvent.press(more);
    await settle();
    expect(ask.mock.calls.map(c => c[2])).toEqual([{ repair: 400 }, { repair: 500 }]);
    expect(screen.getByText('Replace soon')).toBeTruthy();
    expect(screen.getByText('Changed from: Repair and monitor')).toBeTruthy();
    expect(screen.getByText('Replacing pays back in: 12 months (was 7.5 years)')).toBeTruthy();
    ask.mockRejectedValueOnce(new Error('offline'));
    await fireEvent.press(more);
    await settle();
    expect(screen.getByText('This could not be updated just now. Your numbers are kept.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start over with the recorded numbers' }));
    await settle();
    expect(screen.getByText('Recorded now')).toBeTruthy();
  } finally { jest.useRealTimers(); ask.mockRestore(); }
});

const itemEditor = (original: object, over: object = {}) => sheetForm({
  title: 'Edit item', captureKey: 'INVENTORY_ITEM_COMPLETE_DETAILS', inputSchema: { type: 'GROUP', fields: [] }, ...over,
  editor: { recordLabel: 'Kitchen Dishwasher', sections: [{ id: 'a', title: 'Item and location' }, { id: 'b', title: 'Product details' }, { id: 'c', title: 'Dates and costs' }],
    fields: [
      { key: 'name', label: 'Name', kind: 'TEXT', section: 'a', required: true, maxLength: 120 },
      { key: 'condition', label: 'Condition', kind: 'SELECT', section: 'a', required: false, options: ['New', 'Good', 'Fair', 'Poor', 'Unknown'].map(label => ({ label, value: label.toUpperCase() })) },
      { key: 'brand', label: 'Brand', kind: 'TEXT', section: 'b', required: false, maxLength: 80 }, { key: 'model', label: 'Model', kind: 'TEXT', section: 'b', required: false, maxLength: 80 },
      { key: 'purchasedOn', label: 'Purchase date', kind: 'DATE', section: 'c', required: false }, { key: 'cost', label: 'Purchase cost', kind: 'MONEY', section: 'c', required: false },
    ],
    original: { name: 'Kitchen Dishwasher', condition: 'UNKNOWN', brand: '', model: '', purchasedOn: '', cost: '', ...original } },
});

test('editing a record shows what it holds; what is empty waits behind one line that names it', async () => {
  const onAct = await openSheet(itemEditor({ brand: 'BOSCH' }));
  expect(screen.getByLabelText('Kitchen Dishwasher')).toBeTruthy();
  expect(screen.getAllByRole('header', { name: 'Edit item' }).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('Step 1 of 2')).toBeTruthy();
  expect(screen.getByLabelText('Brand').props.value).toBe('BOSCH');
  for (const hidden of ['Model', 'Purchase cost', 'Condition']) expect(screen.queryByLabelText(hidden)).toBeNull();
  expect(screen.getByText('Condition, Model, Purchase date and 1 more')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  // More than four choices are one line that opens a list.
  expect(screen.queryByRole('radio', { name: 'Good' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Condition' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Good' }));
  expect(screen.getByText('Changed')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({ answer: expect.objectContaining({ name: 'Kitchen Dishwasher', brand: 'BOSCH', condition: 'GOOD', model: '' }) }));
});

test('a field the server sent back with a problem is never tucked away, and a closed section waits with its defaults', () => {
  const form = itemEditor({});
  if (form.kind !== 'editor') throw new Error('expected editor');
  expect([...editorTucked(form.editor, form.initial)]).toEqual(['condition', 'brand', 'model', 'purchasedOn', 'cost']);
  expect(editorTucked({ ...form.editor, errors: { model: 'Too long.' } }, form.initial).has('model')).toBe(false);
  const closed = { ...form.editor, sections: [{ id: 'a', title: 'A', collapsed: true }], fields: form.editor.fields.slice(0, 2) };
  expect([...editorTucked(closed, { name: 'Set', condition: 'GOOD' })]).toEqual(['name', 'condition']);
  // Something that has to be filled in is never out of sight.
  expect([...editorTucked(closed, { name: '', condition: 'GOOD' })]).toEqual(['condition']);
});

test('a form where nothing is required asks a few things at once, with one line about leaving things blank', async () => {
  const labels = ['Install date', 'Brand', 'Model', 'Serial number', 'Cost', 'Notes'];
  const onAct = await openSheet(sheetForm({ title: 'Complete details', captureKey: 'INVENTORY_ITEM_COMPLETE_DETAILS', allowNotSure: true, inputSchema: { type: 'GROUP', fields: labels.map(l => words(l, l)) }, currentAnswer: Object.fromEntries(labels.map(l => [l, null])) }));
  expect(screen.getByLabelText('Model')).toBeTruthy();
  expect(screen.queryByLabelText('Serial number')).toBeNull();
  expect(screen.queryByText(/not sure\. Choose/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'I’m not sure' })).toBeNull();
  expect(screen.getByText('Leave anything you’re not sure about blank.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Brand'), 'Bosch');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct.mock.calls[0][1].answer.Brand).toBe('Bosch');
});

test('a form in groups keeps its optional fields for later too', async () => {
  await openSheet(sheetForm({ inputSchema: { type: 'GROUP', fields: [words('n', 'Name', { required: true }), words('x', 'Extra one'), words('y', 'Extra two'), words('z', 'Extra three')],
    groups: [{ id: 'g', title: 'First', fieldKeys: ['n', 'x'] }, { id: 'h', title: 'Second', fieldKeys: ['y', 'z'] }] } }));
  expect(screen.getByRole('header', { name: 'First' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: 'Second' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Additional details' }));
  for (const label of ['Extra one', 'Extra two', 'Extra three']) expect(screen.getAllByLabelText(label)).toHaveLength(1);
});

test('a review is the last step, and what can be corrected is corrected together', async () => {
  const onAct = jest.fn();
  const confirmation = { confirmationId: 'c', version: 2, title: 'Finish this task?', description: 'd', confirmLabel: 'Save', consentText: 'ok', expiresAt: '2999-01-01T00:00:00.000Z', fields: [], editableFields: [
    { key: 'method', label: 'Method', type: 'TEXT', value: 'Replaced' }, { key: 'costCents', label: 'Cost', type: 'MONEY', value: '20.00', optional: true }] };
  await render(<ConfirmationCard confirmation={confirmation as never} answer={{} as never} homes={[]} step={2} onAct={onAct} onCheckAgain={jest.fn()} />);
  expect(screen.getByLabelText('Step 2 of 2')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Change details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Back to review' }));
  expect(screen.getByText('Nothing has changed yet.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Cost'), '');
  await fireEvent.press(screen.getByRole('button', { name: 'Back to review' }));
  expect(screen.getByText('Fill this in.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Cost'), '35');
  await fireEvent.changeText(screen.getByLabelText('Method'), 'Repaired');
  await fireEvent.press(screen.getByRole('button', { name: 'Back to review' }));
  expect(onAct).toHaveBeenCalledWith('confirm/edit', { confirmationVersion: 2, edits: { method: 'Repaired', costCents: '35' } });
});

test('a form that could not go on says why inside the form, until something is changed', async () => {
  await render(<CaptureCard form={formOf('captureGroup')} notice="Choose a room for this item." onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  expect(screen.getByText('Choose a room for this item.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: 'Yes' }));
  expect(screen.queryByText('Choose a room for this item.')).toBeNull();
});

test('adding an item in a home with no rooms: the new room is described in the form and what was typed stays', async () => {
  const onAct = jest.fn();
  const o = (label: string, value: string) => ({ label, value });
  const when = { fieldKey: 'roomId', operator: 'EQUALS', value: 'NEW_ROOM' };
  const form = decodeCaptureRequest({
    requirementId: 'inventory-create-inputs', captureKey: 'INVENTORY_ITEM_CREATE_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Add an item', question: 'Which item?', helpText: null,
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'name', label: 'Item name', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 120 } },
      { key: 'category', label: 'Category', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [o('Appliance', 'APPLIANCE')] } },
      { key: 'roomId', label: 'Room', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [o('Add a new room', 'NEW_ROOM'), { ...o('No room (whole home)', 'NONE'), notFor: { field: 'category', values: ['APPLIANCE'], why: 'Needs a room.' } }] } },
      { key: 'newRoomType', label: 'New room type', required: true, when, inputSchema: { type: 'SINGLE_SELECT', options: [o('Kitchen', 'KITCHEN'), o('Office', 'OFFICE')] } },
      { key: 'newRoomName', label: 'New room name', required: false, when, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
    ] },
    currentAnswer: { name: 'Fridge', category: 'APPLIANCE', roomId: null, newRoomType: null, newRoomName: null },
  })!;
  await render(<CaptureCard form={form} onAct={onAct} onCheckAgain={jest.fn()} />);
  expect(screen.queryByText('New room type *')).toBeNull();
  expect(screen.queryByRole('radio', { name: 'No room (whole home)' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Add a new room' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Kitchen' }));
  if (form.kind !== 'fields') throw new Error('expected fields');
  await fireEvent.press(screen.getByRole('button', { name: saveLabelOf(form.request) }));
  expect(onAct.mock.calls[0][1].answer).toMatchObject({ name: 'Fridge', category: 'APPLIANCE', roomId: 'NEW_ROOM', newRoomType: 'KITCHEN' });
});

test('an end date is held to the day after the start, in its own words, and clears once it is right', () => {
  const day = (key: string, label: string) => ({ key, label, required: true, inputSchema: { type: 'APPROXIMATE_DATE' as const, allowedPrecisions: ['EXACT_DATE' as const] } });
  const fields = [day('startDate', 'Start date'), day('expiryDate', 'Expiration date')];
  const values = (end: string) => ({ startDate: { precision: 'EXACT_DATE', value: '2026-12-31' }, expiryDate: { precision: 'EXACT_DATE', value: end } }) as never;
  expect(formProblems(fields, values('2026-12-30'), false)).toEqual({ expiryDate: 'Choose a date after Dec 31, 2026.' });
  expect(formProblems(fields, values('2026-12-31'), false)).toEqual({ expiryDate: 'Choose a date after Dec 31, 2026.' });
  expect(formProblems(fields, values('2027-12-31'), false)).toEqual({});
  expect(firstEndDay('expiryDate', () => '2026-12-31')).toBe('2027-01-01');
  expect(firstEndDay('expiryDate', () => undefined)).toBeUndefined();
  expect(firstEndDay('startDate', () => '2026-12-31')).toBeUndefined();
});

test('a detail left empty says what to do about it, and an amount may be typed the way it is written', async () => {
  const { fieldProblem, isMissing } = require('../ask/capture');
  const field = (label: string, inputSchema: unknown) => ({ key: 'k', label, required: true, inputSchema });
  const amount = field('Amount ($)', { type: 'NUMBER', min: 0.01, max: 1000000 });
  expect(fieldProblem(amount, '', false)).toBe('Enter an amount.');
  expect(fieldProblem(amount, '$1,199.50', false)).toBeNull();
  expect(isMissing(amount, '')).toBe(true);
  expect(isMissing(amount, 'abc')).toBe(false);
  expect(fieldProblem(field('Category', { type: 'SINGLE_SELECT', options: [] }), undefined, false)).toBe('Choose an answer.');
  expect(fieldProblem(field('Date paid', { type: 'APPROXIMATE_DATE', allowedPrecisions: ['EXACT_DATE'] }), { precision: 'EXACT_DATE', value: '' }, false)).toBe('Choose a date.');
});

test('a description has the full width and grows; a short name stays on its label’s line', async () => {
  const { TextRow, RowName } = require('../ask/FormRows');
  const { LIGHT } = require('../ui/theme');
  const theme = LIGHT ?? require('../ui/theme').light;
  await render(<TextRow theme={theme} first short name={<RowName theme={theme} label="What it was for" />} label="What it was for" value="New fence" onChange={() => {}} multiline grows maxLength={300} />);
  expect(screen.getByLabelText('What it was for').props.multiline).toBe(true);
  expect(screen.queryByText('9 / 300')).toBeNull();
});
