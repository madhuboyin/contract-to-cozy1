import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { suggested, withSuggestion, type CaptureForm } from '../ask/capture';
import { ConfirmationCard } from '../ask/Interactions';
import { titleUnder } from '../ask/rowText';
import { countOf, partsOf } from '../ask/plainIdeas';
import { askedText } from '../ask/plainWords';
import { changesPeriod, foldFilters, sameList } from '../ask/refine';

const text = (key: string, label: string, more: object = {}) => ({ key, label, required: false, inputSchema: { type: 'SHORT_TEXT' as const, maxLength: 120, ...more } });
const dollars = (key: string, label: string) => ({ key, label, required: false, inputSchema: { type: 'DECIMAL' as const, unit: 'USD', min: 0 } });
const form = (captureKey: string, fields: object[], initial = {}): CaptureForm => ({
  kind: 'fields', shape: 'GROUP', groups: [], initial, fields,
  request: { requirementId: 'r', captureKey, classification: 'WORKFLOW_INPUT', title: 'A form', question: 'What?', helpText: null, allowNotSure: false, sensitivity: 'STANDARD', confirmationText: null, destinationLabel: null, expectedContextVersion: 'v', skippable: false, currentAnswer: null },
}) as unknown as CaptureForm;

test('an agreed price asks for its prices up front and keeps the terms behind Additional details', async () => {
  await render(<CaptureCard form={form('PRICE_FINALIZATION_START', [{ ...text('vendorName', 'Vendor'), required: true }, dollars('quotePrice', 'Quoted price ($)'), dollars('acceptedPrice', 'Accepted price ($)'), text('scopeSummary', 'Scope of work'),
    text('paymentTerms', 'Payment terms'), text('warrantyTerms', 'Warranty'), text('timelineTerms', 'Timeline'), text('notes', 'Notes')])} sheet="closed" onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  expect(screen.getByLabelText('Accepted price ($)')).toBeTruthy();
  expect(screen.getByLabelText('Quoted price ($)')).toBeTruthy();
  expect(screen.queryByLabelText('Payment terms')).toBeNull();
});

test('what was wrong with the last answer goes once it is changed', async () => {
  await render(<CaptureCard form={form('NEGOTIATION_SHIELD_START_INPUTS', [dollars('priorPremium', 'Previous premium ($)'), dollars('newPremium', 'New premium ($)')])} sheet="closed"
    work={{ state: 'error', message: 'Enter at least one detail.' } as never} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  expect(screen.getByText('Enter at least one detail.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('New premium ($)'), '2100');
  expect(screen.queryByText('Enter at least one detail.')).toBeNull();
});

test('the usual jobs follow the service chosen', () => {
  const schema = { type: 'SHORT_TEXT' as const, maxLength: 120, suggestionsBy: { field: 'serviceCategory', values: { ROOFING: ['Repair', 'Full replacement'] } } };
  expect(suggested(schema, { serviceCategory: 'ROOFING' })).toEqual(['Repair', 'Full replacement']);
  expect(suggested(schema, { serviceCategory: 'MOVING' })).toEqual([]);
  expect(suggested(schema, {})).toEqual([]);
  expect(suggested({ type: 'SHORT_TEXT', maxLength: 9, suggestions: ['A'] }, {})).toEqual(['A']);
});

test('another number of years changes the answer in place, also when the conversation is read back', () => {
  const answer = (years: number) => ({ property: { id: 'p1' }, blocks: [{ type: 'TREND_CHART', id: 'break-even-chart', actions: [{ id: `rerun-break-even-${years === 10 ? 5 : 10}`, label: 'x', message: `Over ${years === 10 ? 5 : 10} years` }] }] }) as never;
  expect(changesPeriod(answer(10), 'Over 5 years')).toBe(true);
  expect(changesPeriod(answer(10), 'Something else')).toBe(false);
  expect(sameList(answer(10), answer(5))).toBe(true);
  const turns = [{ id: 'a', question: 'When will I break even?', state: 'answer', answer: answer(10) }, { id: 'b', question: 'Over 5 years', state: 'answer', answer: answer(5) }] as never;
  const folded = foldFilters(turns);
  expect(folded).toHaveLength(1);
  expect(folded[0].question).toBe('When will I break even?');
});

test('Compare and decide is grouped by what is being decided', () => {
  const ids = ['tool-negotiation-shield', 'tool-home-digital-twin', 'tool-service-price-radar', 'tool-price-finalization', 'tool-do-nothing-simulator', 'tool-break-even', 'tool-sell-hold-rent'];
  const parts = partsOf({ id: 'DECIDE', label: '', description: '', capabilityIds: [], prompts: ids.map(id => ({ id, question: id, categoryId: 'DECIDE' })) } as never);
  expect(parts.map(p => [p.title, p.prompts.length])).toEqual([['Quotes and contractors', 3], ['Repairs and improvements', 2], ['Long-term decisions', 2]]);
  expect(countOf('tool-home-digital-twin', { rooms: 0, items: 0, materials: 0, upgradeOptions: 13 })).toBe('13 options');
  expect(askedText('Show my negotiation shield cases')).toBe('Help me negotiate');
});

test('an insurer chosen from the home’s policies brings its price, which a different choice takes back and typing never loses', () => {
  const field = { key: 'insurerName', label: 'Insurer', required: false, inputSchema: { type: 'SHORT_TEXT' as const, maxLength: 120, suggestions: ['State Farm', 'Neptune'], suggestionFills: { 'State Farm': [{ field: 'priorPremium', value: '1800' }] } } } as never;
  expect(withSuggestion(field, 'State Farm', {})).toEqual({ insurerName: 'State Farm', priorPremium: '1800' });
  expect(withSuggestion(field, 'State Farm', { priorPremium: '1500' })).toEqual({ insurerName: 'State Farm', priorPremium: '1500' });
  expect(withSuggestion(field, 'Another', { priorPremium: '1500' })).toEqual({ insurerName: 'Another', priorPremium: '1500' });
  expect(withSuggestion(field, 'Neptune', { insurerName: 'State Farm', priorPremium: '1800' })).toEqual({ insurerName: 'Neptune', priorPremium: '' });
});

test('a review opens what was entered from an Edit button beside its title', async () => {
  const onEdit = jest.fn();
  const confirmation = { confirmationId: 'c', version: 1, title: 'Save this draft?', description: 'd', confirmLabel: 'Save draft', consentText: 'ok', expiresAt: '2999-01-01T00:00:00.000Z', fields: [{ label: 'Increase', value: '$300' }], editableFields: [] };
  await render(<ConfirmationCard confirmation={confirmation as never} answer={{} as never} homes={[]} onEdit={onEdit} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
  expect(onEdit).toHaveBeenCalledTimes(1);
});

test('the form beside a review is opened by the review, and shows no button of its own', async () => {
  const opener: { current: (() => void) | null } = { current: null };
  await render(<CaptureCard form={form('NEGOTIATION_SHIELD_START_INPUTS', [dollars('priorPremium', 'Previous premium ($)'), dollars('newPremium', 'New premium ($)')])} sheet="beside" opener={opener} onAct={jest.fn()} onCheckAgain={jest.fn()} />);
  expect(screen.queryByRole('button', { name: 'Change these details' })).toBeNull();
  await act(async () => opener.current?.());
  expect(screen.getByLabelText('New premium ($)')).toBeTruthy();
});

test('an option under its system’s heading isn’t named after it again, and Explore says where each stands', () => {
  expect(titleUnder('Replace Roof', 'Roof')).toBe('Replace');
  expect(titleUnder('Roof', 'Roof')).toBe('Roof');
  const counts = { rooms: 0, items: 0, materials: 0 };
  expect(countOf('tool-service-price-radar', { ...counts, quoteChecks: 0 })).toBe('None checked yet');
  expect(countOf('tool-do-nothing-simulator', { ...counts, repairEstimate: 'OUT_OF_DATE' })).toBe('Estimate needs updating');
  expect(countOf('tool-do-nothing-simulator', { ...counts, repairEstimate: 'CURRENT' })).toBeUndefined();
  expect(countOf('tool-price-finalization', counts)).toBeUndefined();
});
