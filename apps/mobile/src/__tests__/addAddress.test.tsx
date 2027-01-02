import { act, fireEvent, render, screen } from '@testing-library/react-native';

const mockSuggest = jest.fn();
const mockDetails = jest.fn();
const mockCreate = jest.fn();
let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `token-${++mockId}` }));
jest.mock('../services', () => ({ api: { addresses: { suggest: (...a: unknown[]) => mockSuggest(...a), details: (...a: unknown[]) => mockDetails(...a) }, properties: { create: (...a: unknown[]) => mockCreate(...a) } } }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), back: jest.fn() } }));
jest.mock('../home/HomeProvider', () => ({ homeLabel: () => '', useHomes: () => ({ status: 'ready', homes: [], selected: null, added: async () => undefined }) }));

/* eslint-disable-next-line @typescript-eslint/no-require-imports */
const Homes = require('../../app/(app)/homes').default;

const maple = { placeId: 'm', label: '12 Maple Ave, Springfield, NJ, USA' };
const mapleAddress = { address: '12 Maple Avenue', city: 'Springfield', state: 'NJ', zipCode: '07081' };
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const wait = (ms = 400) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const press = async (name: string | RegExp) => { await fireEvent.press(screen.getByRole('button', { name })); await wait(0); };
const valueOf = (label: string) => screen.getByLabelText(label).props.value;

beforeEach(() => { jest.useFakeTimers(); [mockSuggest, mockDetails, mockCreate].forEach(m => m.mockReset()); mockSuggest.mockResolvedValue([maple]); mockDetails.mockResolvedValue(mapleAddress); });
afterEach(() => { jest.useRealTimers(); });

test('choosing a match fills in the address, keeps a typed unit, and the review says where it came from', async () => {
  await render(<Homes />);
  await press(/^I own a home/);
  await type('Unit (optional)', '4B');
  await type('Street address', '12');
  await wait();
  expect(mockSuggest).not.toHaveBeenCalled();
  await type('Street address', '12 M');
  await type('Street address', '12 Map');
  await wait();
  expect(mockSuggest).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Google Maps')).toBeTruthy();
  await press(/12 Maple Ave/);
  expect(mockDetails).toHaveBeenCalledWith('m', mockSuggest.mock.calls[0][1]);
  expect([valueOf('Street address'), valueOf('Unit (optional)'), valueOf('City'), valueOf('ZIP code')]).toEqual(['12 Maple Avenue', '4B', 'Springfield', '07081']);
  await wait();
  // Filling it in is not typing: nothing is asked again, and the list is gone.
  expect(mockSuggest).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Google Maps')).toBeNull();
  await press('Review address');
  expect(screen.getByText(/Verified by Google Maps/)).toBeTruthy();
  await press('Edit address');
  await type('City', 'Union');
  await press('Review address');
  expect(screen.getByText(/as you typed it/)).toBeTruthy();
  await press('Yes, add this home');
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ address: '12 Maple Avenue', unit: '4B', city: 'Union', state: 'NJ', zipCode: '07081' }));
});

test('a new search has its own token, and a unit that came with the last choice goes with it', async () => {
  mockDetails.mockResolvedValueOnce({ ...mapleAddress, unit: '9' });
  await render(<Homes />);
  await press(/^I own a home/);
  await type('Street address', '12 Map');
  await wait();
  await press(/12 Maple Ave/);
  expect(valueOf('Unit (optional)')).toBe('9');
  await type('Street address', '12 Maple');
  await wait();
  expect(mockSuggest.mock.calls[1][1]).not.toBe(mockSuggest.mock.calls[0][1]);
  await press(/12 Maple Ave/);
  expect(valueOf('Unit (optional)')).toBe('');
});

test('without the service it is an ordinary field; a late answer to earlier typing is dropped', async () => {
  mockSuggest.mockRejectedValueOnce(new Error('503'));
  await render(<Homes />);
  await press(/^I own a home/);
  await type('Street address', '9 Oak');
  await wait();
  expect(valueOf('Street address')).toBe('9 Oak');
  expect(screen.queryByText(/couldn’t/)).toBeNull();
  let arrive!: (v: unknown) => void;
  mockSuggest.mockReturnValueOnce(new Promise(r => { arrive = r; }));
  await type('Street address', '9 Oak S');
  await wait();
  await type('Street address', '9');
  await act(async () => { arrive([maple]); });
  expect(screen.queryByText('Google Maps')).toBeNull();
});

test('a choice that can’t be filled in says so and leaves what was typed', async () => {
  mockDetails.mockRejectedValueOnce(new Error('404'));
  await render(<Homes />);
  await press(/^I own a home/);
  await type('Street address', '12 Map');
  await wait();
  await press(/12 Maple Ave/);
  expect(screen.getByText(/couldn’t fill that address in/)).toBeTruthy();
  expect(valueOf('Street address')).toBe('12 Map');
});
