import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text, View } from 'react-native';

const mockPick = jest.fn();
const mockPickPhotos = jest.fn();
const mockPickFiles = jest.fn();
jest.mock('../media/pick', () => ({ pick: (...a: unknown[]) => mockPick(...a), pickPhotos: (...a: unknown[]) => mockPickPhotos(...a), pickFiles: (...a: unknown[]) => mockPickFiles(...a),
  isPhoto: (f: { mimeType: string | null }) => !!f.mimeType?.startsWith('image/') }));
let mockN = 0;
const mockMedia = { edit: jest.fn(), remove: jest.fn(async () => undefined), toJpeg: jest.fn(), bytesOf: jest.fn(), keep: jest.fn(), sizeOf: jest.fn() };
jest.mock('../media/nativeMedia', () => ({ nativeMedia: mockMedia }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaInsetsContext: jest.requireActual('react').createContext(null), SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useFilePick } = require('../media/PageReview');

const onFile = jest.fn();
const onProblem = jest.fn();
const onFiles = jest.fn();
function Host(props: { purpose: 'save' | 'share'; single?: boolean; asPdf?: boolean; audience?: string; several?: boolean }) {
  const files = useFilePick({ ...props, onFile, onProblem, onFiles: props.several ? onFiles : undefined });
  return <View>{(['camera', 'library', 'file'] as const).map(s => <Pressable key={s} accessibilityRole="button" accessibilityLabel={s} onPress={() => void files.choose(s)}><Text>{s}</Text></Pressable>)}{files.review}</View>;
}
const button = (name: string) => screen.queryByRole('button', { name });
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };
const photo = (uri: string) => ({ uri, mimeType: 'image/heic', name: null, size: 1 });
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 1, 144, 1, 44, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
const pdf = (uri: string) => ({ uri, mimeType: 'application/pdf', name: uri, size: 1 });
const removed = () => (mockMedia.remove.mock.calls as unknown as string[][]).map(c => c[0]);

beforeEach(() => {
  jest.clearAllMocks();
  mockN = 0;
  mockPick.mockReset().mockImplementation(async () => ({ file: photo(`shot-${++mockN}`) }));
  mockPickPhotos.mockReset();
  mockPickFiles.mockReset();
  let n = 0;
  mockMedia.edit.mockReset().mockImplementation(async (uri: string, how: object) => ({ uri: `${uri}>${Object.keys(how)[0] ?? 'copy'}${n++}`, width: 300, height: 400 }));
  mockMedia.toJpeg.mockResolvedValue('small'); mockMedia.bytesOf.mockResolvedValue(jpeg); mockMedia.keep.mockImplementation(async (name: string) => 'kept/' + name);
});

const start = async (props: Parameters<typeof Host>[0] = { purpose: 'save' }) => {
  await render(<Host {...props} />);
  await press('camera');
  await screen.findByText('Check your photo');
};

test('a photo waits to be seen; using it hands over that photo and clears the rest', async () => {
  await start();
  expect(onFile).not.toHaveBeenCalled();
  expect(removed()).toEqual(['shot-1']);
  await press('Turn to the right');
  await press('Save this photo');
  expect(onFile).toHaveBeenCalledWith({ uri: 'shot-1>copy0>turn1', mimeType: 'image/jpeg', name: null, size: null });
  expect(removed()).toEqual(['shot-1', 'shot-1>copy0']);
  expect(screen.queryByText('Check your photo')).toBeNull();
});

test('a change can be undone, and one that fails leaves the photo as it was', async () => {
  await start();
  expect(button('Undo the last change to the photo')).toBeNull();
  await press('Turn to the right');
  await press('Turn to the right');
  await press('Undo the last change to the photo');
  expect(removed()).toEqual(expect.arrayContaining(['shot-1>copy0>turn1>turn2']));
  expect(removed()).not.toContain('shot-1>copy0>turn1');
  await press('Undo the last change to the photo');
  expect(removed()).toContain('shot-1>copy0>turn1');
  expect(button('Undo the last change to the photo')).toBeNull();
  mockMedia.edit.mockRejectedValueOnce(new Error('memory'));
  await press('Turn to the right');
  expect(screen.getByText(/the photo is as it was/)).toBeTruthy();
  await press('Save this photo');
  expect(onFile.mock.calls[0][0].uri).toBe('shot-1>copy0');
});

test('pages are added, retaken and removed, then saved together as one PDF', async () => {
  await start();
  await press('Add a page');
  await screen.findByText('Page 2 of 2');
  await press('Add a page');
  await screen.findByText('Page 3 of 3');
  await press('Remove page 3');
  expect(screen.getByText('Page 2 of 2')).toBeTruthy();
  await press('Show page 1');
  await press('Retake page 1');
  expect(screen.getByText('Page 1 of 2')).toBeTruthy();
  expect(removed()).toEqual(expect.arrayContaining(['shot-1>copy0', 'shot-3>copy2']));
  await press('Save 2 pages');
  await waitFor(() => expect(onFile).toHaveBeenCalledTimes(1));
  expect(onFile.mock.calls[0][0]).toMatchObject({ mimeType: 'application/pdf', name: expect.stringMatching(/^Scan \d{4}-\d\d-\d\d\.pdf$/) });
  expect(mockMedia.toJpeg.mock.calls.map(c => c[0])).toEqual(['shot-4>copy3', 'shot-2>copy1']);
});

test('several photos chosen at once are the pages, up to what can be read in a conversation', async () => {
  mockPickPhotos.mockResolvedValue({ files: ['a', 'b', 'c', 'd', 'e'].map(photo) });
  await render(<Host purpose="share" />);
  await press('library');
  expect(await screen.findByText('Page 1 of 5')).toBeTruthy();
  expect(mockPickPhotos).toHaveBeenCalledWith(5);
  expect(button('Add a page')).toBeNull();
  expect(screen.getByText(/That’s 5 pages/)).toBeTruthy();
  expect(button('Use these 5 pages')).toBeTruthy();
});

test('leaving asks first only when there is work to lose, and removes every copy', async () => {
  await start();
  await press('Close');
  expect(screen.queryByText('Check your photo')).toBeNull();
  expect(removed()).toContain('shot-1>copy0');
  await press('camera');
  await screen.findByText('Check your photo');
  await press('Add a page');
  await screen.findByText('Page 2 of 2');
  await press('Close');
  await press('Keep going');
  await press('Close');
  await press('Discard the pages');
  expect(screen.queryByText('Page 2 of 2')).toBeNull();
  expect(removed()).toEqual(expect.arrayContaining(['shot-2>copy1', 'shot-3>copy2']));
  expect(onFile).not.toHaveBeenCalled();
});

test('cropping works without dragging, and the frame is what is cut', async () => {
  await start();
  await press('Crop');
  expect(screen.getByRole('button', { name: 'Crop' })).toBeDisabled();
  await press('Close without cropping');
  await fireEvent(screen.getByTestId('photo-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 348, height: 448 } } });
  await press('Crop');
  for (const actionName of ['increment', 'increment', 'decrement']) await fireEvent(screen.getByLabelText('Top edge'), 'accessibilityAction', { nativeEvent: { actionName } });
  await fireEvent(screen.getByLabelText('Right edge'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(screen.getByLabelText('Top edge').props.accessibilityValue).toEqual({ text: '5 percent cut off' });
  await press('Crop');
  expect(mockMedia.edit).toHaveBeenLastCalledWith('shot-1>copy0', { crop: { left: 0, top: expect.closeTo(0.05), right: 0.95, bottom: 1 } });
});

test('a PDF goes straight on; a refused camera or an unreadable photo says so', async () => {
  await render(<Host purpose="save" single />);
  mockPickFiles.mockResolvedValueOnce({ files: [pdf('w.pdf')] });
  await press('file');
  expect(mockPickFiles).toHaveBeenCalledWith(1);
  expect(onFile).toHaveBeenCalledWith(pdf('w.pdf'));
  mockPick.mockResolvedValueOnce({ problem: 'No camera', settings: true });
  await press('camera');
  expect(onProblem).toHaveBeenLastCalledWith({ problem: 'No camera', settings: true }, 'camera');
  mockMedia.edit.mockRejectedValueOnce(new Error('bad'));
  await press('camera');
  await waitFor(() => expect(onProblem).toHaveBeenLastCalledWith({ problem: expect.stringMatching(/couldn’t be opened/) }, 'camera'));
});

test('going away in the middle leaves nothing behind', async () => {
  await start();
  await screen.unmount();
  await act(async () => undefined);
  expect(removed()).toContain('shot-1>copy0');
});

test('photos from Files are checked like any other, and can be separate documents', async () => {
  mockPickFiles.mockResolvedValue({ files: [photo('a'), photo('b')] });
  await render(<Host purpose="save" several audience="Only owners" />);
  await press('file');
  await screen.findByText('Page 1 of 2');
  expect(screen.getByText(/as one PDF\. Only owners can open them\./)).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: /^2 documents/ }));
  expect(screen.getByText('Photo 1 of 2')).toBeTruthy();
  await press('Save 2 documents');
  expect(onFile).not.toHaveBeenCalled();
  const [saved] = onFiles.mock.calls[0];
  expect(saved.map((f: { name: string }) => f.name)).toEqual([expect.stringMatching(/ 1\.jpg$/), expect.stringMatching(/ 2\.jpg$/)]);
  for (const f of saved) expect(removed()).not.toContain(f.uri);
});

test('several PDFs go on together where they can, and never mixed with photos', async () => {
  await render(<Host purpose="save" several />);
  mockPickFiles.mockResolvedValueOnce({ files: [pdf('a'), pdf('b')] });
  await press('file');
  expect(onFiles).toHaveBeenCalledWith([pdf('a'), pdf('b')]);
  mockPickFiles.mockResolvedValueOnce({ files: [pdf('a'), photo('b')] });
  await press('file');
  expect(onProblem).toHaveBeenLastCalledWith({ problem: expect.stringMatching(/one after the other/) }, 'file');
  await screen.rerender(<Host purpose="save" />);
  mockPickFiles.mockResolvedValueOnce({ files: [pdf('a'), pdf('b')] });
  await press('file');
  expect(onProblem).toHaveBeenLastCalledWith({ problem: expect.stringMatching(/one PDF at a time/) }, 'file');
  expect(onFile).not.toHaveBeenCalled();
});

test('one photo of a report becomes a PDF', async () => {
  await start({ purpose: 'save', asPdf: true });
  await press('Save this photo');
  await waitFor(() => expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ mimeType: 'application/pdf' })));
});
