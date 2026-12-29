import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Thread } from '../ask/Thread';
import { decodeExecution } from '../ask/decode';
import { chartGeometry, collectionNote, comparisonLeaders, insightBars, lifespanOrder, lifespanScaleMax } from '../ask/blocks/wave2cRules';
import fixtures from './fixtures/askResponses.json';

const decode = (raw: unknown) => decodeExecution(raw, Date.parse('2026-12-29T15:00:00.000Z'))!;

const show = async (raw: unknown) => {
  const answer = decode(raw);
  expect(answer.unsupported.blockTypes).toEqual([]);
  const onAsk = jest.fn();
  await render(<Thread header={null} homes={[]} onAsk={onAsk} onCheckAgain={jest.fn()} onRetry={jest.fn()}
    turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} />);
  return { onAsk, answer };
};

// The fixtures are JSON; the cards' own types are checked by the decoder, so the test reads blocks loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const block = (raw: { blocks: unknown[] }, i = 0): any => raw.blocks[i];

test('a comparison shows every option side by side, with only the server’s leading marks', async () => {
  const { onAsk } = await show(fixtures.refinanceComparison);
  expect(screen.getByLabelText('Option 1 of 2, Keep current loan')).toBeTruthy();
  expect(screen.getByLabelText('Monthly payment: $1,890, leads')).toBeTruthy();
  expect(screen.getByLabelText('Monthly payment: $2,140')).toBeTruthy();
  expect(screen.getByText('Lowest payment')).toBeTruthy();
  const glance = screen.getByLabelText('At a glance');
  expect(within(glance).getByLabelText('Closing costs: Keep current loan leads')).toBeTruthy();
  expect(within(glance).getByLabelText('Monthly payment: Refinance, 30-year leads')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Save this scenario' }));
  expect(onAsk).toHaveBeenCalledWith({ message: 'Save this refinance scenario.', launchContext: expect.objectContaining({ operationId: 'REFINANCE_COMMAND', sourceExecutionId: 'exec-refi-compare' }) });
  const comparison = block(fixtures.refinanceComparison);
  expect(comparisonLeaders({ ...comparison, options: [comparison.options[0]] })).toEqual([]);
});

test('a scenario comparison says which way it moves the recommendation', async () => {
  const { onAsk } = await show(fixtures.hvacScenario);
  expect(screen.getByText('This scenario shifts the recommendation toward replacing.')).toBeTruthy();
  expect(screen.getByText('REPAIR')).toBeTruthy();
  expect(screen.getByText('REPLACE')).toBeTruthy();
  expect(screen.getByText('• repair cost high share of replacement')).toBeTruthy();
  expect(screen.getByLabelText('Repair cost: $3,000')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Try different numbers' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ operationId: 'HVAC_DECISION_SCENARIO' }) }));
});

test('lifespan bars run furthest-through-life first on one scale, and items with no age get their action', async () => {
  const { onAsk } = await show(fixtures.applianceLifespan);
  const bars = screen.getAllByRole('image').map(el => el.props.accessibilityLabel);
  expect(bars).toEqual([
    'Water heater: 13 yrs old; typical life 8 to 12 years',
    'Furnace: 14.5 yrs old; typical life 15 to 20 years',
    'Dishwasher: 4 yrs old; typical life 9 to 12 years',
  ]);
  expect(screen.getByText('Past typical life')).toBeTruthy();
  expect(screen.getByText('Tank, gas')).toBeTruthy();
  expect(screen.getByText('No age recorded yet for this item')).toBeTruthy();
  expect(screen.getByText('Showing 4 of 6.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Add the purchase year' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'INVENTORY_ITEM', entityId: 'item-fridge' }) }));
  expect(lifespanScaleMax(block(fixtures.applianceLifespan).items)).toBe(20);
  expect(lifespanOrder([{ id: 'a', ageYears: 3, typicalLifeYears: { max: 0 } }, { id: 'b', ageYears: 30, typicalLifeYears: { max: 10 } }]).map(i => i.id)).toEqual(['a', 'b']);
});

test('the rate chart reads out its series, switches rates, inspects a point and lists every value', async () => {
  await show(fixtures.rateHistoryChart);
  const chart = screen.getByLabelText(/^Mortgage rates, last 5 weeks\./);
  expect(chart.props.accessibilityLabel).toBe('Mortgage rates, last 5 weeks. 30-year fixed ends at 6.620%; 15-year fixed ends at 5.880%. 5-week low 6.620%. Review below 6.50%; Your rate 7.25%. 1 historical opportunity window.');
  // The 7.25% line is above the drawn range, so it is said in words.
  expect(screen.getByText('↑ Your rate 7.25%: above the chart’s range')).toBeTruthy();

  await fireEvent(chart, 'layout', { nativeEvent: { layout: { width: 340, height: 180 } } });
  await fireEvent(chart, 'responderGrant', { nativeEvent: { locationX: 330 } });
  expect(screen.getByText('12/25')).toBeTruthy();
  expect(screen.getByText('30-year fixed: 6.620%')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '30-year' }));
  expect(screen.queryByText(/15-year fixed \(/)).toBeNull();
  expect(screen.getByLabelText(/^Mortgage rates, last 5 weeks\./).props.accessibilityLabel).not.toContain('15-year');

  await fireEvent.press(screen.getByRole('button', { name: 'Show the numbers' }));
  expect(screen.getByLabelText('11/27: 30-year fixed 6.810%')).toBeTruthy();
});

test('a currency chart keeps zero in view and shows its marker', async () => {
  const { onAsk } = await show(fixtures.breakEvenChart);
  expect(screen.getByText('● Break-even, year 3')).toBeTruthy();
  expect(screen.getByText('($95K)')).toBeTruthy();
  const g = chartGeometry(block(fixtures.breakEvenChart), block(fixtures.breakEvenChart).series);
  expect([g.min, g.max]).toEqual([0, 118000]);
  await fireEvent.press(screen.getByRole('button', { name: 'Show 10-year horizon' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ message: 'Show my home break-even analysis for a 10-year horizon.' }));
});

test('a FIT chart pads its range by 12%', () => {
  const g = chartGeometry(block(fixtures.rateHistoryChart), [{ id: 's', label: 's', style: 'SOLID', tone: 'DEFAULT', values: [5, 5, 6, 6, 7] }]);
  expect(g.min).toBeCloseTo(4.76);
  expect(g.max).toBeCloseTo(7.24);
});

test('a chart whose series do not match its categories is not drawn', () => {
  const raw = structuredClone(fixtures.breakEvenChart);
  (raw.blocks[0] as { series: Array<{ values: number[] }> }).series[0].values.pop();
  expect(decode(raw).unsupported.blockTypes).toEqual(['TREND_CHART']);
});

test('an insight board draws each section in its declared layout', async () => {
  const { onAsk } = await show(fixtures.doNothingBoard);
  expect(screen.getByLabelText('Roof leak: $4,000–$12,000')).toBeTruthy();
  expect(screen.getByText('High')).toBeTruthy();
  expect(screen.getByLabelText('Step 2')).toBeTruthy();
  expect(screen.queryByText('5-year horizon')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show the 2 assumptions Show' }));
  expect(screen.getByText('5-year horizon')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Plan a fix' }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ launchContext: expect.objectContaining({ entityType: 'HOME_ISSUE', entityId: 'moisture' }) }));
  expect(insightBars([{ id: 'a', title: 'a', range: { min: 1, max: 4 } }, { id: 'b', title: 'b', range: { min: 0, max: 0.1 } }, { id: 'c', title: 'c' }]))
    .toEqual([{ id: 'a', low: 25, high: 100 }, { id: 'b', low: 0, high: 4 }, { id: 'c', low: 0, high: 0 }]);
});

test('the collection note matches the web', () => {
  expect(collectionNote(undefined)).toBeNull();
  expect(collectionNote({ sourceTotal: null, fetchedCount: 9, deliveredCount: 5, nextPageAvailable: false, deliveryTruncated: true })).toBe('Showing 5 of the 9 found.');
  expect(collectionNote({ sourceTotal: 5, fetchedCount: 5, deliveredCount: 5, nextPageAvailable: false, deliveryTruncated: false })).toBeNull();
});
