import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { ApiError } from '../api/errors';
import { arrived, homeChanges, homeLine, homeValues, mentionsHomes, readHome } from '../ask/buyerHomes';

const mockList = jest.fn();
const mockAdd = jest.fn();
const mockChange = jest.fn();
jest.mock('../services', () => ({ api: { ask: {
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
  const props = { open: true, accountId: 'u1', online: true, onClose: jest.fn(), onAsk: jest.fn(), ...over };
  await render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><ConsideredHomes {...props} /></QueryClientProvider>);
  return props;
};
beforeEach(() => { [mockList, mockAdd, mockChange].forEach(m => m.mockReset()); mockList.mockResolvedValue([]); });

describe('the rules', () => {
  test('a blank is not entered, dollars become cents and years months', () => {
    const { body, problems } = readHome({ label: ' Maple ', listPriceCents: '$425,000.50', mortgageTermMonths: '7.5', hoaMonthlyCents: '0' });
    expect(problems).toEqual({});
    expect(body).toMatchObject({ label: 'Maple', listPriceCents: 42_500_050, mortgageTermMonths: 90, hoaMonthlyCents: 0, bedrooms: null, city: null });
  });
  test('what makes no sense is refused with its name, not adjusted', () => {
    expect(readHome({ listPriceCents: 'lots', bedrooms: '2.5', downPaymentPercent: '120', yearBuilt: '12', listingUrl: 'zillow.com', bathrooms: '-1' }).problems).toEqual({
      label: 'Name is required.', listPriceCents: 'Price must be a number.', bedrooms: 'Bedrooms must be a whole number.', downPaymentPercent: 'Down payment must be at most 100.',
      yearBuilt: 'Year built must be at least 1600.', listingUrl: 'Start the link with http:// or https://.', bathrooms: 'Bathrooms must be a number.' });
    expect(readHome({ label: 'x', listPriceCents: '99999999' }).problems.listPriceCents).toMatch(/at most 20,000,000/);
  });
  test('a saved home reads back unchanged, and only edits are sent', () => {
    expect(homeValues(maple)).toMatchObject({ listPriceCents: '425000', mortgageTermMonths: '7.5', city: 'Durham', notes: '' });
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
  expect(screen.getByText('Name is required.')).toBeTruthy();
  expect(mockAdd).not.toHaveBeenCalled();
  await type('Name', 'Oak Lane');
  await press('Additional details');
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
