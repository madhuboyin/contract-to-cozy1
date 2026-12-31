import { fireEvent, render, screen } from '@testing-library/react-native';
import { SummaryBlock } from '../ask/blocks/Blocks';
import { ChangeSummaryList } from '../ask/blocks/Wave2D';
import { changeSays } from '../ask/blocks/wave2dRules';
import { saveLabelOf } from '../ask/capture';
import { IN_VIEW } from '../ask/formLayout';
import { askedText, journeyWords } from '../ask/plainWords';

const change = (over: object) => ({
  type: 'CHANGE_SUMMARY', id: 'c1', title: 'Clean the dryer vent', summary: 'A new home priority was identified.', whyItMatters: 'Fire risk.', source: 'Home', materiality: 'MEANINGFUL',
  detectedAt: new Date().toISOString(), effectiveAt: null, dateLabel: 'Changed', actions: [], reviewAction: null, ...over,
}) as never;

test('a question sent by a button reads as what was pressed; anything typed stays as typed', () => {
  expect(askedText('Show my coverage review status')).toBe('What should I ask my insurer?');
  expect(askedText('Continue this guided journey.')).toBe('Continue this guide.');
  expect(askedText('Show my guided journeys')).toBe('Show my guides');
  expect(askedText('How was my journey?')).toBe('How was my journey?');
  expect(journeyWords('Dismiss this journey')).toBe('Dismiss this guide');
});

test('a change says nothing twice', () => {
  expect(changeSays(change({}), 'Today')).toEqual({ badge: false, summary: true, date: false });
  expect(changeSays(change({ materiality: 'URGENT' }), 'Earlier')).toEqual({ badge: true, summary: true, date: true });
  expect(changeSays(change({ dateLabel: 'Due', summary: 'This task is overdue.', effectiveAt: '2020-01-02T00:00:00.000Z' }), 'Tasks due')).toEqual({ badge: true, summary: false, date: true });
});

test('a row under Today leaves the day to its heading', async () => {
  await render(<ChangeSummaryList blocks={[change({})]} executionId="e" pendingUnsupported={false} onAsk={jest.fn()} />);
  expect(screen.getByText('Today')).toBeTruthy();
  expect(screen.queryByText('Changed Today')).toBeNull();
  expect(screen.queryByText('meaningful')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^Clean the dryer vent, Changed Today/ }));
  expect(screen.getByText('Fire risk.')).toBeTruthy();
});

test('what a coverage review asks for is in view, and choosing what a warranty covers only continues', () => {
  expect(IN_VIEW.INSURANCE_POLICY_INPUTS).toEqual(['dwellingLimit', 'liabilityLimit']);
  expect(saveLabelOf({ captureKey: 'CAPTURE_WARRANTY_TARGET', classification: 'WORKFLOW_INPUT' } as never)).toBe('Continue');
});

test('the town website comes before the other steps', async () => {
  const block = { type: 'SUMMARY', id: 'community-summary', title: 'Cozy has no alerts feed for Metuchen yet', body: 'Check there.', tone: 'DEFAULT', actions: [{ id: 'community-events', label: 'Community events', message: 'Show community events', style: 'SECONDARY', interactionType: 'START_WORKFLOW', operationId: 'COMMUNITY_UPDATES' }] } as never;
  await render(<SummaryBlock block={block} executionId="e" pendingUnsupported={false} onAsk={jest.fn()} />);
  expect(screen.getAllByRole('button').map(b => b.props.accessibilityLabel)).toEqual(['Find my town’s website', 'Community events']);
});
