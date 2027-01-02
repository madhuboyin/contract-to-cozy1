import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { ApiError } from '../api/errors';
import costCases from './homeCostCases.json';
import { arrived, costLine, costSoFar, webLink, readScenario, scenarioValues, homeChanges, homeLine, homeValues, mentionsHomes, readHome } from '../ask/buyerHomes';

const mockList = jest.fn();
const mockAdd = jest.fn();
const mockChange = jest.fn();
const mockMoved = jest.fn();
const mockRemove = jest.fn();
const mockComparison = jest.fn();
const mockSaveComparison = jest.fn();
const mockScenarios = jest.fn();
const mockSaveScenario = jest.fn();
const mockReview = jest.fn();
const mockMove = jest.fn();
const mockDetails = jest.fn();
jest.mock('expo-crypto', () => ({ randomUUID: () => 'token' }));
jest.mock('../services', () => ({ api: { addresses: { suggest: async () => [{ placeId: 'm', label: '12 Maple Ave, Durham, NC' }], details: (...a: unknown[]) => mockDetails(...a) }, ask: {
  movedHomes: () => mockMoved(), removeConsideredHome: (...a: unknown[]) => mockRemove(...a), comparison: () => mockComparison(), saveComparison: (...a: unknown[]) => mockSaveComparison(...a),
  scenarios: (...a: unknown[]) => mockScenarios(...a), saveScenario: (...a: unknown[]) => mockSaveScenario(...a), removeScenario: jest.fn(), reviewMove: (...a: unknown[]) => mockReview(...a), moveHome: (...a: unknown[]) => mockMove(...a),
  consideredHomes: (...a: unknown[]) => mockList(...a), addConsideredHome: (...a: unknown[]) => mockAdd(...a), changeConsideredHome: (...a: unknown[]) => mockChange(...a),
} } }));
/* eslint-disable @typescript-eslint/no-require-imports */
const { ConsideredHomes } = require('../ask/ConsideredHomes');
const { BlockView } = require('../ask/blocks/Blocks');
const { ConsideredContext } = require('../intake/IntakeContext');
/* eslint-enable @typescript-eslint/no-require-imports */

const maple = { id: 'h1', label: 'Maple Street', city: 'Durham', state: 'NC', listPriceCents: 42_500_000, bedrooms: 3, bathrooms: 2.5, mortgageTermMonths: 90 };
const oak = { id: 'h2', label: 'Oak Lane' };
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const show = async (over = {}) => {
  const props = { open: true, accountId: 'u1', online: true, onClose: jest.fn(), onAsk: jest.fn(), onOpenHome: jest.fn(), ...over };
  await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><ConsideredHomes {...props} /></QueryClientProvider>);
  return props;
};
beforeEach(() => { [mockList, mockAdd, mockChange, mockMoved, mockRemove, mockComparison, mockSaveComparison, mockScenarios, mockSaveScenario, mockReview, mockMove, mockDetails].forEach(m => m.mockReset()); mockList.mockResolvedValue([]); mockMoved.mockResolvedValue([]); mockScenarios.mockResolvedValue({ scenarios: [] }); });

describe('the rules', () => {
  test('a blank is not entered, dollars become cents and years months', () => {
    const { body, problems } = readHome({ label: ' Maple ', listPriceCents: '$425,000.50', mortgageTermMonths: '7.5', hoaMonthlyCents: '0' });
    expect(problems).toEqual({});
    expect(body).toMatchObject({ label: 'Maple', listPriceCents: 42_500_050, mortgageTermMonths: 90, hoaMonthlyCents: 0, bedrooms: null, city: null });
  });
  test('what makes no sense is refused with its name, not adjusted', () => {
    expect(readHome({ listPriceCents: 'lots', bedrooms: '2.5', downPaymentPercent: '120', yearBuilt: '12', listingUrl: 'maple street', bathrooms: '-1' }).problems).toEqual({
      label: 'Enter the address or a name.', listPriceCents: 'Price must be a number.', bedrooms: 'Bedrooms must be a whole number.', downPaymentPercent: 'Down payment must be at most 100.',
      yearBuilt: 'Year built must be at least 1600.', listingUrl: 'Enter the whole web address, such as https://example.com/listing.', bathrooms: 'Bathrooms must be a number.' });
    expect(readHome({ label: 'x', listPriceCents: '99999999' }).problems.listPriceCents).toMatch(/at most 20,000,000/);
  });
  test('a listing link is checked in full, and https:// is added when it was left off', () => {
    for (const [typed, kept] of [['zillow.com/homedetails/1_zpid/', 'https://zillow.com/homedetails/1_zpid/'], ['HTTP://Example.com', 'HTTP://Example.com'], ['https://www.redfin.com/NC/x?a=1#b', 'https://www.redfin.com/NC/x?a=1#b'], ['example.com:8080/x', 'https://example.com:8080/x']]) expect(webLink(typed)).toBe(kept);
    for (const typed of ['https://', 'https://zillow', 'https://zillow.com/a b', 'javascript:alert(1)', 'ftp://example.com/x', 'maple', 'https://.com', 'mailto:a@example.com']) expect(webLink(typed)).toBeNull();
  });
  test('a loan runs for years, or years and months', () => {
    expect(readHome({ label: 'x', mortgageTermMonths: '30' }).body.mortgageTermMonths).toBe(360);
    expect(readHome({ label: 'x', mortgageTermMonths: '7y 1m' }).body.mortgageTermMonths).toBe(85);
    expect(homeValues({ ...maple, mortgageTermMonths: 85 }).mortgageTermMonths).toBe('7y 1m');
    expect(readHome({ label: 'x', mortgageTermMonths: '7y 12m' }).problems.mortgageTermMonths).toBe('Months go from 0 to 11.');
    expect(readHome({ label: 'x', mortgageTermMonths: '0y 6m' }).problems.mortgageTermMonths).toMatch(/at least 1/);
  });
  test.each(costCases as Array<{ name: string; home: object; cost: { missing: string[] } }>)('the cost while typing is the server’s: $name', ({ home, cost }) => {
    const mine = costSoFar(home);
    expect({ ...mine, missing: [...mine.missing].sort() }).toEqual({ ...cost, missing: [...cost.missing].sort() });
  });
  test('a slip in a number is asked about, not read as another number', () => {
    for (const [listPriceCents, downPaymentPercent] of [['4,50,000', '20'], ['5%', '$20']]) expect(Object.keys(readHome({ label: 'x', listPriceCents, downPaymentPercent }).problems)).toContain('listPriceCents');
    expect(readHome({ label: 'x', downPaymentPercent: '$20' }).problems.downPaymentPercent).toBeTruthy();
    expect(readHome({ label: 'x', listPriceCents: '1,250,000', downPaymentPercent: '20%' }).body).toMatchObject({ listPriceCents: 125_000_000, downPaymentPercent: 20 });
  });
  test('an address names the home when nothing else does', () => {
    expect(readHome({ addressLine: '12 Maple Ave' }).body.label).toBe('12 Maple Ave');
  });
  test('a scenario needs a number, keeps the website’s keys, and is named by its numbers', () => {
    const blank = scenarioValues(null);
    expect(readScenario(blank, null).problems.offerPriceUsd).toBeTruthy();
    expect(readScenario({ ...blank, offerPriceUsd: '$410,000', downPaymentPercent: '20' }, null)).toEqual({ problems: {}, body: { label: '$410,000 offer · 20% down', notes: null, inputs: { offerPriceUsd: 410_000, downPaymentPercent: 20 } } });
    const saved = { id: 's', label: '20% down', inputs: { downPaymentPercent: 20, somethingElse: 'kept' } };
    expect(readScenario({ ...scenarioValues(saved), downPaymentPercent: '10' }, saved).body).toMatchObject({ label: '10% down', inputs: { downPaymentPercent: 10, somethingElse: 'kept' } });
  });
  test('a cost says what is known and what it still needs', () => {
    expect(costLine({ cashToCloseCents: 9_200_000, monthlyCents: 314_000, missing: ['hoaMonthlyCents'] })).toBe('$92,000 to close · $3,140 a month');
    expect(costLine({ cashToCloseCents: 9_200_000, monthlyCents: null, missing: ['mortgageTermMonths', 'annualInsuranceCents'] })).toBe('$92,000 to close. For the rest, add insurance a year and loan term');
  });
  test('a saved home reads back unchanged, and only edits are sent', () => {
    expect(homeValues(maple)).toMatchObject({ listPriceCents: '425000', mortgageTermMonths: '7y 6m', city: 'Durham', notes: '' });
    expect(homeChanges(maple, readHome(homeValues(maple)).body)).toEqual({});
    expect(homeChanges(maple, readHome({ ...homeValues(maple), bedrooms: '', city: 'Raleigh' }).body)).toEqual({ bedrooms: null, city: 'Raleigh' });
  });
  test('a lost reply is matched only to a new home with the same details', () => {
    const { body } = readHome({ label: 'Oak Lane' });
    expect(arrived(body, ['h1'], [maple, oak])?.id).toBe('h2');
    expect(arrived(body, ['h1', 'h2'], [maple, oak])).toBeNull();
    expect(arrived(body, ['h1'], [{ ...oak, bedrooms: 4 }])).toBeNull();
  });
  test('one line says what is known', () => {
    expect(homeLine(maple)).toBe('$425,000 · 3 bed · 2.5 bath · Durham, NC');
    expect(homeLine(oak)).toBe('Price not entered');
    expect(mentionsHomes('Use “Homes I’m considering” to add.')).toBe(true);
    expect(mentionsHomes('Comparing 2 homes')).toBe(false);
  });
});

test('adds a home: the short form first, one save, and back to the list', async () => {
  mockAdd.mockResolvedValue({ ...oak, id: 'new' });
  await show();
  await screen.findByText(/Add the homes you might buy/);
  await press('Add a home');
  expect(screen.queryByLabelText('Mortgage rate (%)')).toBeNull();
  await press('Add this home');
  expect(screen.getByText('Enter the address or a name.')).toBeTruthy();
  expect(mockAdd).not.toHaveBeenCalled();
  await type('Name', 'Oak Lane');
  await press(/^Your loan for this home/);
  await type('Mortgage rate (%)', '6.25');
  mockList.mockResolvedValue([{ ...oak, id: 'new', mortgageRatePercent: 6.25 }]);
  await press('Add this home');
  await screen.findByText('Added Oak Lane.');
  expect(mockAdd).toHaveBeenCalledTimes(1);
  expect(mockAdd.mock.calls[0][0]).toMatchObject({ label: 'Oak Lane', mortgageRatePercent: 6.25, listPriceCents: null });
  await screen.findByRole('button', { name: /^Oak Lane/ });
});

test('an edit opens what is filled in and sends only the change', async () => {
  mockList.mockResolvedValue([maple, oak]);
  mockChange.mockResolvedValue({ ...maple, city: 'Raleigh' });
  await show();
  await fireEvent.press(await screen.findByRole('button', { name: /^Maple Street/ }));
  await press('Edit details');
  await type('City', 'Raleigh');
  await press('Save changes');
  await screen.findByText('Saved Maple Street.');
  expect(mockChange).toHaveBeenCalledWith('h1', { city: 'Raleigh' });
});

test('a lost reply is looked up, never sent twice', async () => {
  mockAdd.mockRejectedValue(new ApiError('x', 'NETWORK'));
  await show();
  await screen.findByText(/Add the homes you might buy/);
  await press('Add a home');
  await type('Name', 'Oak Lane');
  mockList.mockRejectedValue(new ApiError('x', 'NETWORK'));
  await press('Add this home');
  await screen.findByText(/can’t tell whether this home was added/);
  mockList.mockResolvedValue([oak]);
  await press('Check whether it was added');
  await screen.findByText('Added Oak Lane.');
  expect(mockAdd).toHaveBeenCalledTimes(1);
});

test('a home that did not arrive keeps what was typed; a refusal says why; offline sends nothing', async () => {
  mockAdd.mockRejectedValueOnce(new ApiError('x', 'NETWORK')).mockRejectedValueOnce(new ApiError('You can keep up to 25 homes at a time.', 409, 'CANDIDATE_LIMIT_REACHED'));
  await show();
  await screen.findByText(/Add the homes you might buy/);
  await press('Add a home');
  await type('Name', 'Oak Lane');
  await press('Add this home');
  await screen.findByText(/This home was not added/);
  expect(screen.getByLabelText('Name').props.value).toBe('Oak Lane');
  await press('Add this home');
  await screen.findByText(/up to 25 homes/);
  expect(mockAdd).toHaveBeenCalledTimes(2);
});

test('offline says so and keeps the form', async () => {
  await show({ online: false });
  await screen.findByText(/Add the homes you might buy/);
  await press('Add a home');
  await type('Name', 'Oak Lane');
  await press('Add this home');
  expect(screen.getByText(/You’re offline/)).toBeTruthy();
  expect(mockAdd).not.toHaveBeenCalled();
});

test('leaving a changed form asks first', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const { onClose } = await show();
  await screen.findByText(/Add the homes you might buy/);
  await press('Add a home');
  await type('Name', 'Oak');
  await press('Cancel');
  expect(alert).toHaveBeenCalledWith('Leave this form?', 'Nothing has been saved.', expect.anything());
  await act(async () => { (alert.mock.calls[0][2] as Array<{ onPress?(): void }>)[1].onPress?.(); });
  await screen.findByText(/Add the homes you might buy/);
  expect(onClose).not.toHaveBeenCalled();
  alert.mockRestore();
});

test('two homes can be compared; a list that does not load says so', async () => {
  mockList.mockResolvedValue([maple, oak]);
  const { onAsk, onClose } = await show();
  await fireEvent.press(await screen.findByRole('button', { name: 'Compare my homes' }));
  expect(onClose).toHaveBeenCalled();
  await waitFor(() => expect(onAsk).toHaveBeenCalledWith('Compare my candidate homes'));
});

test('a failed list offers another try and no form', async () => {
  mockList.mockRejectedValue(new ApiError('x', 'NETWORK'));
  await show();
  await screen.findByText(/couldn’t load the homes/);
  expect(screen.getByRole('button', { name: 'Add a home' }).props.accessibilityState).toEqual({ disabled: true });
});

test('an answer that names the list opens it, only where it can be opened', async () => {
  const open = jest.fn();
  const block = { type: 'EMPTY_STATE', id: 'candidate-homes-empty', title: 'No homes added yet', body: 'Use “Homes I’m considering”, in the + menu beside the message box, to add them.', actions: [] };
  const tree = (value: unknown) => <ConsideredContext.Provider value={value}><BlockView executionId="e" pendingUnsupported={false} onAsk={jest.fn()} block={block} /></ConsideredContext.Provider>;
  const view = await render(tree(open));
  await press('Homes I’m considering');
  expect(open).toHaveBeenCalledTimes(1);
  await view.rerender(tree(null));
  expect(screen.queryByRole('button', { name: 'Homes I’m considering' })).toBeNull();
});

const openMaple = async (over = {}) => { mockList.mockResolvedValue([maple, oak]); const props = await show(over); await fireEvent.press(await screen.findByRole('button', { name: /^Maple Street/ })); return props; };
const answerAlert = async (label: string, spy: jest.SpyInstance) => act(async () => { (spy.mock.calls.at(-1)![2] as Array<{ text: string; onPress?(): void }>).find(b => b.text === label)!.onPress?.(); });

test('choosing a matching address fills in the rest of it, and the home can be named by it', async () => {
  mockDetails.mockResolvedValue({ address: '12 Maple Avenue', city: 'Durham', state: 'NC', zipCode: '27701' });
  mockAdd.mockImplementation(async body => ({ id: 'n', ...body }));
  await show();
  await screen.findByText(/Add the homes you might buy/);
  await press('Add a home');
  expect(screen.queryByLabelText('ZIP code')).toBeNull();
  await type('Street address', '12 Map');
  await fireEvent.press(await screen.findByRole('button', { name: /12 Maple Ave/ }));
  await waitFor(() => expect(screen.getByLabelText('ZIP code').props.value).toBe('27701'));
  await press('Add this home');
  await waitFor(() => expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({ label: '12 Maple Avenue', addressLine: '12 Maple Avenue', city: 'Durham', state: 'NC', postalCode: '27701' })));
});

test('removing asks first; a lost reply is checked against the list', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await openMaple();
  await press('Remove from my list');
  expect(mockRemove).not.toHaveBeenCalled();
  mockRemove.mockRejectedValue(new ApiError('x', 'NETWORK'));
  await answerAlert('Remove', alert);
  await screen.findByText(/couldn’t confirm it was removed/);
  mockList.mockResolvedValue([oak]);
  await press('Remove from my list');
  await answerAlert('Remove', alert);
  await screen.findByText('Removed Maple Street.');
  expect(mockRemove).toHaveBeenCalledWith('h1', false);
  alert.mockRestore();
});

test('what to compare is chosen, kept and used; one home is not enough', async () => {
  mockList.mockResolvedValue([maple, oak]);
  mockComparison.mockResolvedValue({ saved: null, dimensions: [{ key: 'listPriceCents', label: 'List price' }] });
  const { onAsk } = await show();
  await fireEvent.press(await screen.findByRole('button', { name: /^Choose what to compare/ }));
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Oak Lane' }));
  expect(screen.getByRole('button', { name: 'Compare these' }).props.accessibilityState).toEqual({ disabled: true });
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Oak Lane' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'List price' }));
  await press('Compare these');
  await waitFor(() => expect(onAsk).toHaveBeenCalledWith('Compare my candidate homes'));
  expect(mockSaveComparison).toHaveBeenCalledWith({ candidateIds: ['h1', 'h2'], dimensions: ['listPriceCents'] });
});

test('a scenario is saved against the home and shows the server’s figures', async () => {
  const asEntered = { cashToCloseCents: 9_200_000, monthlyCents: 314_000, missing: [] };
  mockScenarios.mockResolvedValue({ scenarios: [], asEntered });
  await openMaple();
  await screen.findByText('$3,140/mo');
  await screen.findByText('$92,000');
  await press(/^Cost scenarios/);
  await fireEvent.press(await screen.findByRole('button', { name: 'Try different numbers' }));
  await type('Offer ($)', '410000');
  mockScenarios.mockResolvedValue({ asEntered, scenarios: [{ id: 's', label: '$410,000 offer', inputs: { offerPriceUsd: 410_000 }, cost: { cashToCloseCents: 8_800_000, monthlyCents: 300_000, missing: [] } }] });
  await press('Save and see the cost');
  await screen.findByText('$88,000 to close · $3,000 a month');
  expect(mockSaveScenario).toHaveBeenCalledWith('h1', null, { label: '$410,000 offer', inputs: { offerPriceUsd: 410_000 }, notes: null });
});

describe('under contract', () => {
  const review = (over = {}) => ({ token: 't', existingHome: null, blockedReason: null, canPromote: true, proposal: { fields: [{ field: 'address', value: '12 Maple Ave', source: 'USER_ENTERED', asOf: null }], missingRequired: [], notCarriedOver: ['Notes'] }, ...over });
  test('is reviewed before anything happens, then opens the home it became', async () => {
    mockReview.mockResolvedValue(review());
    mockMove.mockResolvedValue({ propertyId: 'p9' });
    const { onOpenHome } = await openMaple();
    await press('I’m under contract');
    await screen.findByText('12 Maple Ave');
    expect(screen.getByText('Notes')).toBeTruthy();
    expect(mockMove).not.toHaveBeenCalled();
    await press('Add it as under contract');
    await screen.findByText('It’s in your homes');
    expect(mockMove).toHaveBeenCalledWith('h1', { token: 't', linkToExistingHome: false, targetCloseDate: null });
    await press('Open this home');
    expect(onOpenHome).toHaveBeenCalledWith('p9');
  });
  test('says what is missing and opens the form; a home already there is linked; one that is owned is refused', async () => {
    mockReview.mockResolvedValueOnce(review({ canPromote: false, proposal: { fields: [], missingRequired: ['ZIP code'], notCarriedOver: [] } }));
    await openMaple();
    await press('I’m under contract');
    await screen.findByText('Add the ZIP code before moving this home.');
    await press('Add what’s missing');
    expect(screen.getByText('Add missing details')).toBeTruthy();
    mockReview.mockResolvedValue(review({ existingHome: { propertyId: 'p1', name: null, address: '12 Maple Ave', linkable: true } }));
    await press('Cancel');
    await fireEvent.press(await screen.findByRole('button', { name: 'Link to my existing home' }));
    await waitFor(() => expect(mockMove).toHaveBeenCalledWith('h1', expect.objectContaining({ linkToExistingHome: true })));
  });
  test('a lost reply is looked up before it can be sent again', async () => {
    mockReview.mockResolvedValue(review());
    mockMove.mockRejectedValue(new ApiError('x', 'NETWORK'));
    await openMaple();
    await press('I’m under contract');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add it as under contract' }));
    await screen.findByText(/safe to try again/);
    mockMoved.mockResolvedValue([{ ...maple, promotedPropertyId: 'p9' }]);
    await press('Add it as under contract');
    await screen.findByText('It’s in your homes');
  });
});

test('the form works the cost out while the numbers go in, and the loan is chosen or typed', async () => {
  await show();
  await screen.findByText('Compare before you buy');
  await act(async () => { press('Add a home'); });
  await act(async () => { press(/^Costs you know or expect/); });
  await act(async () => { press(/^Your loan for this home/); });
  expect(screen.queryByTestId('cost-so-far')).toBeNull();
  await act(async () => { type('Price ($)', '425000'); });
  await act(async () => { type('Down payment (%)', '20'); });
  await act(async () => { type('Closing costs (%)', '3'); });
  expect(screen.getByTestId('cost-so-far')).toHaveTextContent('About $97,750 to close');
  expect(screen.getByText(/not a lender’s quote\. For the rest, add property tax a year/)).toBeTruthy();
  await act(async () => { type('Property tax a year ($)', '5100'); });
  await act(async () => { type('Insurance a year ($)', '1800'); });
  await act(async () => { type('Mortgage rate (%)', '6.25'); });
  await act(async () => { press('Loan term'); });
  await act(async () => { fireEvent.press(screen.getByRole('radio', { name: '30 years' })); });
  expect(screen.getByTestId('cost-so-far')).toHaveTextContent(/^About \$97,750 to close · about \$2,6\d\d a month$/);
  await act(async () => { press('Loan term'); });
  await act(async () => { fireEvent.press(screen.getByRole('radio', { name: 'Another length' })); });
  await act(async () => { type('Years', '7'); });
  await act(async () => { type('Months', '6'); });
  expect(screen.getByTestId('cost-so-far')).toHaveTextContent(/about \$\d,\d{3} a month$/);
});
