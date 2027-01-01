import { fireEvent, render, screen } from '@testing-library/react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { decodeCaptureRequest, editorState, formProblems } from '../ask/capture';
import { editorTucked, IN_VIEW, tucked } from '../ask/formLayout';
import { countOf } from '../ask/plainIdeas';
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

test('a new project asks for a few things, and the rest waits', async () => {
  const form = decodeCaptureRequest(forms.projectNew) as Fields;
  const away = tucked(form.fields, form.initial, IN_VIEW.PROJECT_TRACKER_CREATE_INPUTS);
  expect([...away].sort()).toEqual(['contractDocumentIds', 'hoaApplicability', 'hoaApplicabilityBasis', 'permitApplicability', 'permitApplicabilityBasis']);
  const problems = (over: object) => formProblems(form.fields, { ...form.initial, name: 'Deck', startDate: { precision: 'EXACT_DATE', value: '2027-03-01' }, ...over }, false);
  expect(problems({})).toEqual({});
  expect(problems({ expectedEndDate: { precision: 'EXACT_DATE', value: '2027-03-01' } })).toEqual({});
  expect(problems({ expectedEndDate: { precision: 'EXACT_DATE', value: '2027-02-27' } })).toEqual({ expectedEndDate: expect.stringMatching(/^Choose .*March 1, 2027 or later|^Choose .*Mar 1, 2027 or later/) });
});

test('a permit answer already given stays in view with how it is known', () => {
  const form = decodeCaptureRequest({ ...forms.projectNew, currentAnswer: { ...forms.projectNew.currentAnswer, permitApplicability: 'REQUIRED', permitApplicabilityBasis: 'City office' } }) as Fields;
  const away = tucked(form.fields, form.initial, IN_VIEW.PROJECT_TRACKER_CREATE_INPUTS);
  expect(away.has('permitApplicability')).toBe(false);
  expect(away.has('permitApplicabilityBasis')).toBe(false);
});

test('milestone ideas follow the kind of project, and one is filled in when tapped', async () => {
  await show({ ...forms.projectNew, currentAnswer: { ...forms.projectNew.currentAnswer, projectType: 'DECK_PATIO' } }, { sheet: 'closed' });
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  await fireEvent.press(screen.getByText('Base or frame finished'));
  expect(screen.getByLabelText('First milestone').props.value).toBe('Base or frame finished');
});

test('dues are in view when an association is added', () => {
  const form = decodeCaptureRequest(forms.hoa) as Editor;
  const away = editorTucked(form.editor, form.initial, 'HOA_ASSOCIATION');
  for (const key of ['name', 'duesAmount', 'duesFrequency', 'nextDueDate']) expect(away.has(key)).toBe(false);
  expect(away.has('contactEmail')).toBe(true);
});

test('a long name is given the full width once it is typed, and short ones stay on one line', async () => {
  await show({ ...forms.hoa, currentAnswer: { ...forms.hoa.currentAnswer, name: 'Maple' }, editor: { ...forms.hoa.editor, original: { ...forms.hoa.editor.original, name: 'Maple' } } });
  const field = () => screen.getByLabelText(/^Association name/);
  const before = !!field().props.multiline;
  await fireEvent.changeText(field(), 'Maple Ridge Estates Homeowners Association');
  await fireEvent(field(), 'blur');
  expect(before).toBe(false);
  expect(field().props.multiline).toBe(true);
});

test('a new project in its own sheet leaves permits and documents for later', async () => {
  await show(forms.projectNew, { sheet: 'closed' });
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  expect(screen.queryByText('Permit')).toBeNull();
  expect(screen.getByText(/Additional details/)).toBeTruthy();
  expect(screen.getByText('Planned start *')).toBeTruthy();
});

test('the menu says what is under way and the next date', () => {
  const year = new Date().getFullYear();
  const counts = { rooms: 0, items: 0, materials: 0, projects: 2, projectDate: { title: 'Old deck removed', date: `${year}-03-04`, overdue: false }, diyProjects: 1, openFindings: 1, hoaDues: { title: 'HOA dues', date: `${year + 1}-04-01`, overdue: false } };
  expect(countOf('tool-project-tracker', counts)).toBe('2 under way · Old deck removed due Mar 4');
  expect(countOf('maintain-diy', counts)).toBe('1 under way');
  expect(countOf('tool-inspection-hub', counts)).toBe('1 open finding');
  expect(countOf('tool-hoa-compliance', counts)).toBe(`Dues due Apr 1, ${year + 1}`);
  expect(countOf('tool-hoa-compliance', { ...counts, hoaDues: { title: 'HOA dues', date: `${year}-01-02`, overdue: true } })).toBe('Dues date passed Jan 2');
  const none = { rooms: 0, items: 0, materials: 0 };
  for (const id of ['tool-project-tracker', 'maintain-diy', 'tool-inspection-hub', 'tool-hoa-compliance']) expect(countOf(id, none)).toBeUndefined();
});
