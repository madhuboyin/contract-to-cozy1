import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

jest.mock('../services', () => ({ api: {} }));
const mockPick = jest.fn();
const mockPickFiles = jest.fn();
jest.mock('../media/pick', () => ({ pick: (...args: unknown[]) => mockPick(...args), pickFiles: (...args: unknown[]) => mockPickFiles(...args), isPhoto: () => false }));

/* eslint-disable-next-line @typescript-eslint/no-require-imports */
const { Composer } = require('../ask/Composer');

const DENIED = 'Allow camera access in Settings to take a photo.';
const props = () => ({ draft: '', onDraft: jest.fn(), onSend: jest.fn(), onAttach: jest.fn(), onDetach: jest.fn(), uploading: false, attached: [], uploadError: null });
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const tap = async (name: string | RegExp) => fireEvent.press(button(name)!);

beforeEach(() => mockPick.mockReset());

test('a refused camera can be closed, or got round with a photo or PDF', async () => {
  mockPick.mockResolvedValueOnce({ problem: DENIED, settings: true }); mockPickFiles.mockResolvedValueOnce({ files: [{ uri: 'f' }] });
  const p = props();
  await render(<Composer {...p} />);
  await tap('Attach a photo or PDF');
  await tap('Take a photo');
  await waitFor(() => expect(screen.getByText(DENIED)).toBeTruthy());
  expect(button('Open Settings')).toBeTruthy();
  expect(button('Choose a photo')).toBeTruthy();
  await tap('Browse files');
  await waitFor(() => expect(p.onAttach).toHaveBeenCalledWith({ uri: 'f' }));
  expect(screen.queryByText(DENIED)).toBeNull();
});

test('a closed message goes, and comes back when the same thing fails again', async () => {
  const problem = { message: 'Allow the microphone in Settings to ask by voice.', settings: true };
  const voice = { listening: false, problem, start: jest.fn(async () => undefined), stop: jest.fn() };
  await render(<Composer {...props()} voice={voice} />);
  expect(button('Browse files')).toBeNull();
  await tap('Close message');
  expect(screen.queryByText(problem.message)).toBeNull();
  await tap('Ask by voice');
  expect(screen.getByText(problem.message)).toBeTruthy();
});

test('a file that could not be shared says so on its own card', async () => {
  const onCloseUploadError = jest.fn();
  await render(<Composer {...props()} uploadError="That file is too large." onCloseUploadError={onCloseUploadError} />);
  expect(screen.getByText('That file is too large.')).toBeTruthy();
  await tap('Close message');
  expect(onCloseUploadError).toHaveBeenCalled();
});

test('the add sheet says what becomes of each file', async () => {
  await render(<Composer {...props()} homeName="Main Home" onAddToHome={jest.fn()} onScanLabels={jest.fn()} />);
  await tap('Attach a photo or PDF');
  expect(screen.getByText(/isn’t kept in your home records unless you save it/)).toBeTruthy();
  expect(button(/Add a file to my home records, Keeps .* with Main Home/)).toBeTruthy();
  expect(button(/Scan appliance labels, Keeps each photo in your home records/)).toBeTruthy();
});

test('photo review suggests a question without sending or overwriting text', async () => {
  const p = { ...props(), attached: [{ id: 'a', name: 'photo.jpg' }] };
  const view = await render(<Composer {...p} />);
  await tap('Check photo for issues');
  expect(p.onDraft).toHaveBeenCalledWith('What is visible in this photo?');
  expect(p.onSend).not.toHaveBeenCalled();
  await view.rerender(<Composer {...p} draft="Existing text" />);
  expect(button('Check photo for issues')).toBeNull();
});
