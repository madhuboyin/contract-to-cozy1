import { fireEvent, render, screen } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { decodeCaptureRequest, fieldProblem, sharedChoice, wireValue, type CaptureField, type CaptureForm } from '../ask/capture';
import { decodeExecution } from '../ask/decode';
import { isNewHome } from '../home/setup';
import fixtures from './fixtures/askResponses.json';

jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }));

afterEach(() => jest.restoreAllMocks());
const yesNo = { type: 'BOOLEAN', trueLabel: 'Yes', falseLabel: 'No' };
const who = { type: 'SINGLE_SELECT', options: [['OWNER', 'I am responsible'], ['ASSOCIATION', 'My HOA or association'], ['LANDLORD', 'My landlord'], ['SHARED', 'Responsibility is shared'], ['NOT_APPLICABLE', 'Doesn’t apply'], ['UNKNOWN', 'I’m not sure']].map(([value, label]) => ({ value, label })) };
const field = (key: string, label: string, inputSchema: unknown, over = {}) => ({ key, label, required: false, inputSchema, ...over });
const area = (fields: unknown[], over = {}) => ({
  requirementId: 'area-batch-x', captureKey: 'PROPERTY_AREA_BATCH', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', title: 'Safety details', question: 'Add the missing safety details.',
  helpText: 'Fill in what you know and leave the rest blank.', inputSchema: { type: 'GROUP', fields, groups: [{ id: 'g', title: 'Details', fieldKeys: (fields as Array<{ key: string }>).map(f => f.key) }] },
  allowNotSure: true, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1', ...over,
});
const press = async (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const draw = async (request: unknown) => {
  const onAct = jest.fn();
  await render(<CaptureCard form={decodeCaptureRequest(request) as CaptureForm} sheet="closed" onAct={onAct} onCheckAgain={jest.fn()} />);
  await press('Open the form');
  return onAct;
};
const answer = (onAct: jest.Mock) => onAct.mock.calls.at(-1)?.[1].answer;

test.each([1, 2])('at text size %s an area form shows every detail, takes only some of them, and asks for at least one', async fontScale => {
  jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
  const onAct = await draw(area([field('a', 'Smoke detectors', yesNo), field('b', 'Fire extinguisher', yesNo), field('c', 'Security system', yesNo), field('d', 'Sump pump', yesNo), field('e', 'Sump pump backup', yesNo, { when: { fieldKey: 'd', operator: 'EQUALS', value: true } })]));
  expect(screen.queryByText('Additional details')).toBeNull();
  expect(screen.queryByText('I’m not sure')).toBeNull();
  expect(screen.queryByText('Sump pump backup')).toBeNull();
  await press('Continue to review');
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByText('Fill in at least one detail to continue.')).toBeTruthy();
  await fireEvent.press(screen.getAllByRole('radio', { name: 'No' })[0]);
  await fireEvent.press(screen.getAllByRole('radio', { name: 'Yes' })[1]);
  // Pressing an answer again takes it back.
  await fireEvent.press(screen.getAllByRole('radio', { name: 'Yes' })[1]);
  await press('Continue to review');
  expect(answer(onAct)).toEqual({ a: false });
});

test('one press fills in who handles what, and leaves what was answered by hand', async () => {
  const fields = ['Roof', 'Plumbing', 'Snow and ice', 'Pest control'].map((label, i) => field(`r${i}`, label, who));
  expect(sharedChoice(fields.slice(1) as CaptureField[])).toBeNull();
  const onAct = await draw(area(fields, { currentAnswer: { r0: 'LANDLORD' } }));
  expect(screen.queryByRole('radio', { name: 'Doesn’t apply' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'My HOA or association' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'I am responsible' }));
  await press('Continue to review');
  expect(answer(onAct)).toEqual({ r0: 'LANDLORD', r1: 'OWNER', r2: 'OWNER', r3: 'OWNER' });
});

test('sizes can be typed with commas, a lot in acres, and rooms are stepped', async () => {
  const size = field('s', 'Living area', { type: 'INTEGER', min: 0, unit: 'sq ft' }) as CaptureField;
  expect(wireValue(size, '2,400')).toBe(2400);
  expect(fieldProblem(size, '2,400', true)).toBeNull();
  expect(fieldProblem(size, '2,4', true)).toBe('Enter a number.');
  expect(fieldProblem(field('y', 'Year built', { type: 'INTEGER', min: 1600, max: 2028, unit: 'year' }) as CaptureField, '2099', true)).toBe('Enter a year from 1600 to 2028.');
  const onAct = await draw(area([field('lot', 'Lot size', { type: 'DECIMAL', min: 0, unit: 'sq ft' }), field('bath', 'Bathrooms', { type: 'DECIMAL', min: 0, unit: 'bathrooms' }), field('side', 'Siding', { type: 'SHORT_TEXT', maxLength: 200, suggestions: ['Vinyl', 'Brick'] })]));
  await press('Use acres');
  await fireEvent.changeText(screen.getByLabelText('Lot size'), '0.5');
  expect(screen.getByText('21,780 sq ft')).toBeTruthy();
  await press('More: Bathrooms');
  await press('More: Bathrooms');
  await press('More: Bathrooms');
  await fireEvent.press(screen.getByRole('radio', { name: 'Brick' }));
  await press('Continue to review');
  expect(answer(onAct)).toEqual({ lot: 21780, bath: 1.5, side: 'Brick' });
});

test('a review offers its form again only with what was entered', () => {
  const base = Object.values(fixtures as Record<string, { status?: string; confirmation?: unknown }>).find(f => f.status === 'NEEDS_CONFIRMATION' && f.confirmation)!;
  const read = (currentAnswer?: unknown) => decodeExecution({ ...base, captureRequests: [area([field('a', 'City', { type: 'SHORT_TEXT', maxLength: 100 })], { currentAnswer })] })!;
  expect(read().captures).toEqual([]);
  expect(read().unsupported.pendingKinds).toEqual([]);
  const form = read({ a: 'Plainsboro' }).captures[0];
  expect(form.kind === 'fields' && form.initial).toEqual({ a: 'Plainsboro' });
});

test('a home counts as new for two weeks, and not at all when its date is unknown', () => {
  const now = Date.parse('2026-12-30T00:00:00Z');
  expect(isNewHome({ createdAt: '2026-12-20T00:00:00Z' }, now)).toBe(true);
  expect(isNewHome({ createdAt: '2026-12-01T00:00:00Z' }, now)).toBe(false);
  expect(isNewHome({}, now)).toBe(false);
});
