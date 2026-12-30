import { act, fireEvent, render, screen } from '@testing-library/react-native';
import fixtures from './fixtures/askResponses.json';

jest.mock('../media/nativeMedia', () => ({ nativeMedia: { edit: async () => ({ uri: 'file:///page.jpg', width: 300, height: 400 }), toJpeg: async () => 'file:///tmp.jpg', sizeOf: async () => 100, remove: jest.fn(async () => undefined) } }));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///quote.pdf', mimeType: 'application/pdf', name: 'quote.pdf', size: 2000 }] })),
}));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///p.heic', mimeType: 'image/heic', fileName: 'p.heic', fileSize: 5000 }] })),
  launchImageLibraryAsync: jest.fn(),
}));
const mockApi = { homeRecords: { create: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { CaptureCard } = require('../ask/CaptureForms');
const { UploadHomeContext } = require('../ask/UploadHome');
const { decodeExecution } = require('../ask/decode');
const { ApiError } = require('../api/errors');
const { uploadPlan, uploadRecord, withUploaded } = require('../ask/recordUpload');
const { nativeMedia } = require('../media/nativeMedia');
/* eslint-enable @typescript-eslint/no-require-imports */

class NativeFormData { _parts: Array<[string, unknown]> = []; append(key: string, value: unknown) { this._parts.push([key, value]); } }
beforeAll(() => { (globalThis as { FormData: unknown }).FormData = NativeFormData; });
beforeEach(() => { mockApi.homeRecords.create.mockReset(); (nativeMedia.remove as jest.Mock).mockClear(); });

const fieldsOf = (form: NativeFormData) => Object.fromEntries(form._parts);
const schema = { allowUpload: true, uploadTarget: 'HOME_RECORDS', maxItems: 1, uploadRecord: { description: 'Workflow document', recordTypeFrom: { fieldKey: 'documentType', byValue: { QUOTE: 'QUOTE' } } } };
const pdf = { uri: 'file:///q.pdf', mimeType: 'application/pdf', name: 'q.pdf', size: 10, temporary: false };

test('an upload is offered only for Home Records, and waits for the answer its record type depends on', () => {
  expect(uploadPlan({ allowUpload: true }, 'Doc', {}, 0)).toBeNull();
  expect(uploadPlan({ ...schema, allowUpload: false }, 'Doc', {}, 0)).toBeNull();
  expect(uploadPlan(schema, 'Doc', {}, 0)).toMatchObject({ recordType: null, blockedReason: 'Choose what the document is first, then upload.' });
  expect(uploadPlan(schema, 'Doc', { documentType: 'QUOTE' }, 1)).toMatchObject({ recordType: 'QUOTE', blockedReason: null, sensitivity: 'STANDARD', label: 'Upload document' });
  expect(uploadPlan({ allowUpload: true, uploadTarget: 'HOME_RECORDS', maxItems: 2 }, 'Doc', {}, 2)!.blockedReason).toMatch(/Unselect one/);
  expect(uploadPlan({ allowUpload: true, uploadTarget: 'HOME_RECORDS' }, 'Evidence', {}, 0)).toMatchObject({ recordType: 'OTHER', description: 'Project document: Evidence' });
});

test('the uploaded record is selected; with room for one it replaces the choice', () => {
  expect(withUploaded(['a'], 'b', 1)).toEqual(['b']);
  expect(withUploaded(['a'], 'b', 3)).toEqual(['a', 'b']);
  expect(withUploaded(['a', 'b'], 'a')).toEqual(['b', 'a']);
});

test('the file is kept as a household record described as the field asks', async () => {
  mockApi.homeRecords.create.mockResolvedValue({ status: 201, data: { record: { id: 'rec-new', title: 'q.pdf' } } });
  const plan = uploadPlan(schema, 'Doc', { documentType: 'QUOTE' }, 0);
  expect(await uploadRecord(mockApi.homeRecords, 'home-1', pdf, plan)).toEqual({ kind: 'saved', recordId: 'rec-new', existing: false });
  const [home, form] = mockApi.homeRecords.create.mock.calls[0];
  expect(home).toBe('home-1');
  expect(fieldsOf(form)).toEqual({
    file: { uri: 'file:///q.pdf', name: 'q.pdf', type: 'application/pdf' }, title: 'q.pdf', description: 'Workflow document',
    recordType: 'QUOTE', sensitivity: 'STANDARD', visibility: 'HOUSEHOLD',
  });
});

test('a lost response is resent once with the same bytes; Home Records names the record it already kept', async () => {
  mockApi.homeRecords.create
    .mockRejectedValueOnce(new ApiError('Network', 'NETWORK'))
    .mockRejectedValueOnce(new ApiError('dup', 409, 'PROPERTY_RECORD_DUPLICATE_CONTENT', { error: { code: 'PROPERTY_RECORD_DUPLICATE_CONTENT', details: { recordId: 'rec-first' } } }));
  const plan = uploadPlan(schema, 'Doc', { documentType: 'QUOTE' }, 0);
  expect(await uploadRecord(mockApi.homeRecords, 'home-1', pdf, plan)).toEqual({ kind: 'saved', recordId: 'rec-first', existing: true });
  const [first, second] = mockApi.homeRecords.create.mock.calls.map(call => fieldsOf(call[1]));
  expect(first).toEqual(second);
});

test('still unknown after one resend, it says so and never loops', async () => {
  mockApi.homeRecords.create.mockRejectedValue(new ApiError('down', 503));
  const plan = uploadPlan(schema, 'Doc', { documentType: 'QUOTE' }, 0);
  expect(await uploadRecord(mockApi.homeRecords, 'home-1', pdf, plan)).toMatchObject({ kind: 'failed', message: expect.stringMatching(/never kept twice/) });
  expect(mockApi.homeRecords.create).toHaveBeenCalledTimes(2);
});

const formOf = () => decodeExecution(fixtures.captureDocumentUpload)!.captures[0];
const show = async (home: string | null = 'home-1') => {
  const onAct = jest.fn();
  await render(<UploadHomeContext.Provider value={home}><CaptureCard form={formOf()} onAct={onAct} onCheckAgain={jest.fn()} /></UploadHomeContext.Provider>);
  return onAct;
};

test('a form uploads a PDF, selects it, and sends its record ID with the answer', async () => {
  mockApi.homeRecords.create.mockResolvedValue({ status: 201, data: { record: { id: 'rec-new', title: 'quote.pdf' } } });
  const onAct = await show();
  expect(screen.getByText(/shared Home Records immediately/)).toBeTruthy();
  expect(screen.getByText('Choose what the document is first, then upload.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Upload document' }).props.accessibilityState.disabled).toBe(true);

  await fireEvent.press(screen.getByRole('radio', { name: 'Contractor quote' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Upload document' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Choose a PDF' }));
  expect(fieldsOf(mockApi.homeRecords.create.mock.calls[0][1]).recordType).toBe('QUOTE');
  // The new record shows as a selected choice; the old one (room for one) is not.
  expect(screen.getByRole('checkbox', { name: 'quote.pdf' }).props.accessibilityState.checked).toBe(true);
  expect(screen.getByRole('checkbox', { name: /Old roof quote/ }).props.accessibilityState.checked).toBe(false);

  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct).toHaveBeenCalledWith('captures', expect.objectContaining({ answer: { documentType: 'QUOTE', recordIds: ['rec-new'] } }));
});

test('a photo is converted, uploaded and its temporary file removed', async () => {
  mockApi.homeRecords.create.mockResolvedValue({ status: 201, data: { record: { id: 'rec-photo', title: 'p.jpg' } } });
  await show();
  await fireEvent.press(screen.getByRole('radio', { name: 'Invoice' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Upload document' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Take a photo' }));
  await screen.findByText('Check your photo');
  expect(mockApi.homeRecords.create).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Save this photo' }));
  const sent = fieldsOf(mockApi.homeRecords.create.mock.calls[0][1]);
  expect(sent.file).toEqual({ uri: 'file:///tmp.jpg', name: 'p.jpg', type: 'image/jpeg' });
  expect(sent.recordType).toBe('INVOICE');
  expect(nativeMedia.remove).toHaveBeenCalledWith('file:///tmp.jpg');
});

test('the form cannot be sent while a file is uploading', async () => {
  let finish!: (v: unknown) => void;
  mockApi.homeRecords.create.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const onAct = await show();
  await fireEvent.press(screen.getByRole('radio', { name: 'Contractor quote' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Upload document' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Choose a PDF' }));
  expect(screen.getAllByRole('button', { name: 'Uploading…' }).every(b => b.props.accessibilityState.disabled)).toBe(true);
  await act(async () => { finish({ status: 201, data: { record: { id: 'rec-new', title: 'quote.pdf' } } }); });
  expect(onAct).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Continue to review' }).props.accessibilityState.disabled).toBe(false);
});

test('a refused upload is explained and nothing is selected', async () => {
  mockApi.homeRecords.create.mockRejectedValue(new ApiError('raw', 422, 'ASK_INTAKE_MALWARE_DETECTED'));
  await show();
  await fireEvent.press(screen.getByRole('radio', { name: 'Contractor quote' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Upload document' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Choose a PDF' }));
  expect(screen.getByText('This file was blocked because it may be harmful. It was not added.')).toBeTruthy();
  expect(screen.queryByText(/documents? selected/)).toBeNull();
});

test('without a home to upload into, the picker still works and says why there is no upload', async () => {
  await show(null);
  expect(screen.queryByRole('button', { name: 'Upload document' })).toBeNull();
  expect(screen.getByText('Uploading a new document is not available here.')).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: /Old roof quote/ })).toBeTruthy();
});
