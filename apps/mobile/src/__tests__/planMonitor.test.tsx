import { fireEvent, render, screen } from '@testing-library/react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { decodeCaptureRequest, editorState } from '../ask/capture';
import forms from './fixtures/planForms.json';

// The server's own project and HOA forms (kept current by apps/backend/tests/unit/mobileAskFixtures.test.js).
const show = async (raw: unknown, props: object = {}) => {
  const onAct = jest.fn();
  await render(<CaptureCard form={decodeCaptureRequest(raw)!} onAct={onAct} onCheckAgain={jest.fn()} {...props} />);
  return onAct;
};
type Fields = Extract<NonNullable<ReturnType<typeof decodeCaptureRequest>>, { kind: 'fields' }>;
type Editor = Extract<NonNullable<ReturnType<typeof decodeCaptureRequest>>, { kind: 'editor' }>;

test('a project reopened to change keeps its dates', () => {
  const form = decodeCaptureRequest(forms.project) as Fields;
  expect(form.initial.startDate).toEqual({ precision: 'EXACT_DATE', value: '2026-12-31' });
  expect(form.initial.initialMilestoneDate).toEqual({ precision: 'EXACT_DATE', value: '2027-01-05' });
  const dated = (value: unknown) => (decodeCaptureRequest({ ...forms.project, currentAnswer: { startDate: value } }) as Fields).initial.startDate;
  expect(dated('2026-12-31T12:00:00.000Z')).toEqual({ precision: 'EXACT_DATE', value: '2026-12-31' });
  expect(dated('2026-12')).toEqual({ precision: 'MONTH', value: '2026-12' });
  expect(dated('2026')).toEqual({ precision: 'YEAR', value: '2026' });
  expect(dated({ precision: 'YEAR', value: '2020' })).toEqual({ precision: 'YEAR', value: '2020' });
  expect(dated(null)).toBeNull();
});

test('dues need how often they are paid, and the other way round', () => {
  const form = decodeCaptureRequest(forms.hoa) as Editor;
  const problems = (over: Record<string, string>) => editorState(form, { ...form.initial, name: 'Maple', ...over }).problems;
  expect(problems({ duesAmount: '250' })).toEqual({ duesFrequency: 'Choose how often these dues are paid.' });
  expect(problems({ duesFrequency: 'MONTHLY' })).toEqual({ duesAmount: 'Enter the dues amount, or clear the payment frequency.' });
  expect(problems({ duesAmount: '250', duesFrequency: 'MONTHLY' })).toEqual({});
  expect(problems({})).toEqual({});
});

test('what the server found wrong is on its field, and goes once that answer changes', async () => {
  const message = 'Enter a valid email address.';
  const onAct = await show({ ...forms.hoa, currentAnswer: { ...forms.hoa.currentAnswer, name: 'Maple HOA', contactEmail: 'maple@' }, editor: { ...forms.hoa.editor, errors: { contactEmail: message } } });
  expect(screen.getByText(message)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText(/^Contact email/), 'board@maple.test');
  expect(screen.queryByText(message)).toBeNull();
  expect(onAct).not.toHaveBeenCalled();
});
