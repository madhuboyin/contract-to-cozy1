import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { completed, discarded, intakeConfig, labelDraft, labelPhoto, missingRequired, needsChoice, review, reviewAccepted, uploaded } from './fixtures/intake';

let mockId = 0;
const mockStore = new Map<string, string>();
const mockBroken = { read: false, write: false };
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => { if (mockBroken.read) throw new Error('locked'); return mockStore.get(k) ?? null; },
  setItemAsync: async (k: string, v: string) => { if (mockBroken.write) throw new Error('full'); mockStore.set(k, v); },
  deleteItemAsync: async (k: string) => { mockStore.delete(k); },
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'op-' + ++mockId }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: { edit: async () => ({ uri: 'file:///page.jpg', width: 300, height: 400 }), toJpeg: async () => 'tmp.jpg', sizeOf: async () => 100, remove: jest.fn(async () => undefined) } }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaInsetsContext: jest.requireActual('react').createContext(null), SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///w.pdf', mimeType: 'application/pdf', name: 'w.pdf', size: 2000 }] })),
}));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///label.heic', mimeType: 'image/heic', fileName: 'label.heic', fileSize: 5000 }] })),
  launchImageLibraryAsync: jest.fn(),
}));
const mockApi = {
  intake: { config: jest.fn(), view: jest.fn(), revision: jest.fn(), upload: jest.fn(), step: jest.fn() },
  ask: { operation: jest.fn() },
  homeRecords: { list: jest.fn(), setDetails: jest.fn() },
};
jest.mock('../services', () => ({ api: mockApi }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { IntakeSheet } = require('../intake/IntakeSheet');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useIntake } = require('../intake/useIntake');


beforeEach(() => {
  jest.clearAllMocks();
  // Queued one-off results must not leak into the next test.
  for (const fn of [...Object.values(mockApi.intake), mockApi.ask.operation]) fn.mockReset();
  mockStore.clear();
  Object.assign(mockBroken, { read: false, write: false });
  mockApi.intake.config.mockResolvedValue(intakeConfig);
  mockApi.intake.revision.mockResolvedValue('r'.repeat(64));
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: uploaded });
  // The server's view is what its last accepted request returned; the app reads it back with its revision.
  mockApi.intake.view.mockImplementation(async () => {
    const results = [...mockApi.intake.upload.mock.results, ...mockApi.intake.step.mock.results].reverse();
    for (const { value } of results) {
      const reply = await Promise.resolve(value).catch(() => null);
      if (reply) return reply.data;
    }
    throw new Error('no file yet');
  });
});

const sheet = async (props: Record<string, unknown> = {}) => {
  const onAsk = jest.fn();
  const onClose = jest.fn();
  await render(<IntakeSheet open propertyId="p1" accountId="u1" onAsk={onAsk} onClose={onClose} {...props} />);
  return { onAsk, onClose };
};
const press = async (label: string) => { await fireEvent.press(screen.getByRole('button', { name: label })); };
const stepCall = (n: number) => mockApi.intake.step.mock.calls[n];

test('an inspection report says what it needs, and can be one already saved', async () => {
  const pdf = (id: string, title: string, mimeType = 'application/pdf') => ({ id, title, createdAt: '2026-11-02T15:00:00.000Z', currentVersion: { mimeType, availability: 'AVAILABLE' } });
  mockApi.homeRecords.list.mockResolvedValue([pdf('r1', 'Spring inspection'), pdf('r2', 'Kitchen photo', 'image/jpeg')]);
  await sheet({ presetKind: 'INSPECTION_REPORT' });
  expect(await screen.findByText('Add an inspection report')).toBeTruthy();
  expect(screen.getByText(/The PDF they sent works best/)).toBeTruthy();
  expect(mockApi.homeRecords.list).not.toHaveBeenCalled();
  await press('Choose one already saved');
  expect(screen.queryByText('Kitchen photo')).toBeNull();
  await fireEvent.press(await screen.findByRole('radio', { name: /^Spring inspection/ }));
  await waitFor(() => expect(mockApi.intake.view).toHaveBeenCalledWith('p1', 'r1'));
});

test('an owner can keep a file to owners; anyone else is told everyone can open it', async () => {
  await sheet();
  await fireEvent.press(await screen.findByRole('button', { name: /^Who can see this file/ }));
  await fireEvent.press(screen.getByRole('radio', { name: /^Only owners/ }));
  await press('Browse files');
  await waitFor(() => expect(mockApi.intake.upload).toHaveBeenCalled());
  expect(Object.fromEntries(mockApi.intake.upload.mock.calls[0][1]._parts).visibility).toBe('OWNER_ONLY');
});

test('without that choice the sheet says who can open the file', async () => {
  for (const visibilities of [undefined, ['HOUSEHOLD']]) {
    mockApi.intake.config.mockResolvedValue({ ...intakeConfig, visibilities });
    await sheet();
    expect(await screen.findByText('Everyone in your household can open this file.')).toBeTruthy();
    expect(screen.queryByText('Who can see this file')).toBeNull();
    await screen.unmount();
  }
});

test('a PDF is kept, read only after consent, reviewed, and added to the home', async () => {
  const { onAsk, onClose } = await sheet();
  await press('Browse files');
  expect(await screen.findByText('Saved to your Home Records')).toBeTruthy();
  expect(screen.getByText(/^PDF · .* · Everyone in the household$/)).toBeTruthy();
  await press('Read it with Cozy');
  expect(screen.getByText(/It has not been read yet/)).toBeTruthy();
  const file = Object.fromEntries(mockApi.intake.upload.mock.calls[0][1]._parts);
  expect([file.sensitivity, file.visibility]).toEqual(['STANDARD', 'HOUSEHOLD']);

  // Reading sends the file to an AI service: the button stays off until the person agrees.
  const read = screen.getByRole('button', { name: 'Read this file' });
  expect(read.props.accessibilityState.disabled).toBe(true);
  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: review });
  await fireEvent(screen.getByLabelText('I understand this file will be sent to an AI service to be read.'), 'valueChange', true);
  await press('Read this file');
  expect(stepCall(0).slice(2, 4)).toEqual([{ path: 'analyze', method: 'POST' }, { kind: 'AUTO', acknowledgedProcessing: true }]);
  expect(stepCall(0)[4]).toMatchObject({ version: 1, expectedRevision: 'r'.repeat(64) });

  // A required detail must be decided before the file can be added.
  expect(screen.getByRole('button', { name: 'Add to my home' }).props.accessibilityState.disabled).toBe(true);
  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: reviewAccepted });
  await fireEvent.press(screen.getAllByRole('button', { name: 'Accept' })[0]);
  expect(stepCall(1).slice(2, 4)).toEqual([{ path: 'candidates/c1/review', method: 'POST' }, { action: 'CONFIRM' }]);

  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: completed });
  await press('Add to my home');
  expect(stepCall(2)[2]).toEqual({ path: 'promote', method: 'POST' });
  expect(screen.getByText('Warranty added to your home.')).toBeTruthy();
  await press('Show it in my home record');
  expect(onClose).toHaveBeenCalled();
  expect(onAsk).toHaveBeenCalledWith('Show my warranties');
  // Each intent has its own operation ID.
  const ids = mockApi.intake.step.mock.calls.map(call => call[4].operationId);
  expect(new Set(ids).size).toBe(3);
});

test('a double tap in the same tick sends one step', async () => {
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: review });
  const { result } = await renderHook(() => useIntake('p1', true, 'u1'));
  await act(async () => { await result.current.upload({ uri: 'file:///w.pdf', mimeType: 'application/pdf', name: 'w.pdf', size: 2000 }, 'STANDARD'); });
  let release!: (value: unknown) => void;
  mockApi.intake.step.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  let first!: Promise<void>;
  let second!: Promise<void>;
  // Both taps land before a re-render could disable the button.
  await act(async () => { first = result.current.review('c1', 'CONFIRM'); second = result.current.review('c1', 'CONFIRM'); });
  await act(async () => { release({ status: 200, data: reviewAccepted }); await Promise.all([first, second]); });
  expect(mockApi.intake.step).toHaveBeenCalledTimes(1);
  expect(result.current.view?.candidates[0].reviewStatus).toBe('CONFIRMED');
});

test('a lost response offers Check again, which looks up the same operation', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: review });
  await sheet();
  await press('Browse files');
  mockApi.intake.step.mockRejectedValue(new ApiError('Network', 'NETWORK'));
  mockApi.ask.operation.mockRejectedValueOnce(new ApiError('offline', 'NETWORK'));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Accept' })[0]);
  expect(screen.getByText(/won’t do it twice/)).toBeTruthy();
  mockApi.ask.operation.mockResolvedValueOnce({ operationId: 'x', state: 'ACCEPTED', httpStatus: 200, target: 'intake', resourceId: 'r1', revision: null });
  mockApi.intake.view.mockResolvedValueOnce(reviewAccepted);
  await press('Check again');
  const looked = mockApi.ask.operation.mock.calls.map(call => call[0]);
  expect(looked[0]).toBe(looked[1]);
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  expect(screen.getByText(/Accepted/)).toBeTruthy();
});

test('a required detail the reader missed is typed in', async () => {
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: missingRequired });
  await sheet();
  await press('Browse files');
  expect(screen.getByText(/Still needed before this can be added: Provider/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Provider'), ' Acme ');
  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: reviewAccepted });
  await press('Add provider');
  expect(stepCall(0).slice(2, 4)).toEqual([{ path: 'details', method: 'POST' }, { fieldKey: 'providerName', value: 'Acme' }]);
});

test('when Cozy is unsure, only the offered kinds are choices', async () => {
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: needsChoice });
  await sheet();
  await press('Browse files');
  expect(screen.getByText('Cozy is not sure what this file is. Choose one.')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: /Let Cozy decide/ })).toBeNull();
  expect(screen.getAllByRole('radio', { name: /Warranty|Receipt/ }).length).toBe(2);
  expect(screen.queryByRole('radio', { name: /Insurance policy/ })).toBeNull();
});

test('keep without reading sends nothing; remove puts the file in the trash', async () => {
  await sheet();
  await press('Browse files');
  expect(screen.getByText('Saved to your Home Records')).toBeTruthy();
  await press('Read it with Cozy');
  await press('Keep without reading');
  expect(mockApi.intake.step).not.toHaveBeenCalled();
  expect(screen.getByText('Saved to your Home Records')).toBeTruthy();
  await press('Add another file');
  await press('Browse files');
  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: discarded });
  await press('Remove file');
  expect(stepCall(0)[2]).toEqual({ path: 'discard', method: 'POST' });
  expect(screen.getByText(/trash for 30 days/)).toBeTruthy();
});

test('a label photo is read on our server straight away, then reviewed and added to inventory', async () => {
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: labelPhoto });
  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: labelDraft });
  await sheet({ presetKind: 'APPLIANCE_LABEL' });
  expect(await screen.findByText('Scan an appliance label')).toBeTruthy();
  await press('Take a photo');
  // Nothing is saved until the photo has been seen.
  await screen.findByText('Check your photo');
  expect(mockApi.intake.upload).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Add a page' })).toBeNull();
  await press('Save this photo');
  await waitFor(() => expect(mockApi.intake.step).toHaveBeenCalledTimes(1));
  expect(stepCall(0).slice(2, 4)).toEqual([{ path: 'analyze', method: 'POST' }, { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false }]);
  expect(await screen.findByText(/it is not in your inventory yet/)).toBeTruthy();

  // Photo preview is shown alongside the fields so the user can check them.
  expect(screen.getByLabelText('Photo of the label')).toBeTruthy();

  // Editing a field lets the user save and add to inventory in one tap.
  await fireEvent.changeText(screen.getByLabelText('Model'), 'XE50T');
  mockApi.intake.step
    .mockResolvedValueOnce({ status: 200, data: { ...labelDraft, generatedAt: 'later', labelDraft: { ...labelDraft.labelDraft!, fields: [labelDraft.labelDraft!.fields[0], { ...labelDraft.labelDraft!.fields[1], value: 'XE50T' }] } } })
    .mockResolvedValueOnce({ status: 200, data: { ...labelDraft, state: 'COMPLETED', result: { entityType: 'INVENTORY_ITEM', entityId: 'i1' } } });
  await press('Save & add to inventory');
  expect(stepCall(1).slice(2, 4)).toEqual([{ path: 'label', method: 'PATCH' }, { brand: 'Rheem', model: 'XE50T' }]);
  expect(stepCall(2)[2]).toEqual({ path: 'label/confirm', method: 'POST' });
  expect(screen.getByText('Item added to your inventory.')).toBeTruthy();
});

test('a stale screen is replaced by the fresh view with an explanation', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: review });
  await sheet();
  await press('Browse files');
  mockApi.intake.step.mockRejectedValueOnce(new ApiError('stale', 409, 'ASK_MOBILE_CONFLICT'));
  mockApi.intake.view.mockResolvedValueOnce(completed);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Accept' })[0]);
  expect(screen.getByText(/changed since it was shown/)).toBeTruthy();
  expect(screen.getByText('Warranty added to your home.')).toBeTruthy();
});

const pdf = { uri: 'file:///w.pdf', mimeType: 'application/pdf', name: 'w.pdf', size: 2000 };

test('a step names the revision read with the view on screen, not one read at the tap', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: review });
  mockApi.intake.view.mockResolvedValue(review);
  const { result } = await renderHook(() => useIntake('p1', true, 'u1'));
  await act(async () => { await result.current.upload(pdf, 'STANDARD'); });
  // Another device edits the file after it was shown.
  mockApi.intake.revision.mockResolvedValue('n'.repeat(64));
  mockApi.intake.step.mockRejectedValueOnce(new ApiError('stale', 409, 'ASK_MOBILE_CONFLICT'));
  await act(async () => { await result.current.review('c1', 'CONFIRM'); });
  expect(stepCall(0)[4].expectedRevision).toBe('r'.repeat(64));
  expect(result.current.error).toMatch(/changed since it was shown/);
});

test('a step with no record of it offers Try again, which sends the same request', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: review });
  mockApi.intake.view.mockResolvedValue(review);
  await sheet({ accountId: 'u1' });
  await press('Browse files');
  mockApi.intake.step.mockRejectedValueOnce(new ApiError('Network', 'NETWORK'));
  mockApi.ask.operation.mockRejectedValue(new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Accept' })[0]);
  await press('Check again');
  expect(mockApi.intake.step).toHaveBeenCalledTimes(1);
  mockApi.intake.step.mockResolvedValueOnce({ status: 200, data: reviewAccepted });
  mockApi.intake.view.mockResolvedValue(reviewAccepted);
  await press('Try again');
  expect(stepCall(1)).toEqual(stepCall(0));
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

test('closing the sheet mid-upload keeps the file until the request returns, then hands the outcome over', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pendingOperations } = require('../state/pendingOperations');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { nativeMedia } = require('../media/nativeMedia');
  let fail!: (error: unknown) => void;
  mockApi.intake.upload.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  mockApi.ask.operation.mockRejectedValue(new ApiError('offline', 'NETWORK'));
  const { result, rerender } = await renderHook(({ open }: { open: boolean }) => useIntake('p1', open, 'u1'), { initialProps: { open: true } });
  let uploading!: Promise<void>;
  await act(async () => { uploading = result.current.upload({ uri: 'file:///l.heic', mimeType: 'image/heic', name: 'l.heic', size: 10 }, 'STANDARD'); });
  await rerender({ open: false });
  const [entry] = await pendingOperations.list('u1', 'p1');
  expect(entry).toMatchObject({ kind: 'upload', resourceId: null });
  expect(pendingOperations.isLive(entry.operationId)).toBe(true);
  expect(nativeMedia.remove).not.toHaveBeenCalledWith('tmp.jpg');
  await act(async () => { fail(new ApiError('Network', 'NETWORK')); await uploading; });
  expect(pendingOperations.isLive(entry.operationId)).toBe(false);
  expect(nativeMedia.remove).toHaveBeenCalledWith('tmp.jpg');
});

test('an upload or step whose recovery entry cannot be saved is not sent', async () => {
  const { result } = await renderHook(() => useIntake('p1', true, 'u1'));
  mockBroken.write = true;
  await act(async () => { await result.current.upload(pdf, 'STANDARD'); });
  expect(mockApi.intake.upload).not.toHaveBeenCalled();
  expect(result.current.error).toMatch(/wasn’t sent/);
  mockBroken.write = false;
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: review });
  await act(async () => { await result.current.upload(pdf, 'STANDARD'); });
  mockBroken.write = true;
  await act(async () => { await result.current.review('c1', 'CONFIRM'); });
  expect(mockApi.intake.step).not.toHaveBeenCalled();
  expect(result.current).toMatchObject({ busy: null, pending: false, error: expect.stringContaining('wasn’t sent') });
});

test('an earlier unsettled upload or step holds only what it was about', async () => {
  await sheet({ held: new Set(['upload']) });
  expect(await screen.findByText(/file you added earlier hasn’t been confirmed/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Browse files' })).toBeNull();
  await screen.unmount();
  mockApi.intake.view.mockResolvedValue(review);
  await sheet({ held: new Set(['step:r1']), resumeRecordId: 'r1' });
  expect(await screen.findByText(/step you sent earlier on this file/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
});

test('a failed read can be tried again as a new request, and keeping the file leaves no error behind', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.intake.view.mockResolvedValue(uploaded);
  await sheet();
  await press('Browse files');
  await press('Read it with Cozy');
  await fireEvent(screen.getByLabelText('I understand this file will be sent to an AI service to be read.'), 'valueChange', true);
  mockApi.intake.step.mockRejectedValue(new ApiError('raw', 503, 'AI_UPSTREAM_ERROR'));
  await press('Read this file');
  expect(await screen.findByText(/Your file is saved/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  await press('Read this file');
  await waitFor(() => expect(mockApi.intake.step).toHaveBeenCalledTimes(2));
  expect(stepCall(1)[4].operationId).not.toBe(stepCall(0)[4].operationId);
  await press('Keep without reading');
  expect(screen.getByText('Saved to your Home Records')).toBeTruthy();
  expect(screen.queryByText(/Cozy can’t read files right now/)).toBeNull();
});

test('keeping a file while a read is unsettled drops that read', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  mockApi.intake.view.mockResolvedValue(uploaded);
  await sheet();
  await press('Browse files');
  await press('Read it with Cozy');
  await fireEvent(screen.getByLabelText('I understand this file will be sent to an AI service to be read.'), 'valueChange', true);
  mockApi.intake.step.mockRejectedValue(new ApiError('Network', 'NETWORK'));
  mockApi.ask.operation.mockRejectedValue(new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'));
  await press('Read this file');
  expect(await screen.findByRole('button', { name: 'Check again' })).toBeTruthy();
  await press('Keep without reading');
  expect(screen.queryByText(/couldn’t confirm/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  await waitFor(() => expect([...mockStore.keys()].filter(k => k.startsWith('ctc.op.op-'))).toEqual([]));
});

test('who can see the file stays as chosen for the next file', async () => {
  await sheet();
  await fireEvent.press(await screen.findByRole('button', { name: /^Who can see this file/ }));
  await fireEvent.press(screen.getByRole('radio', { name: /^Only owners/ }));
  await press('Browse files');
  await press('Add another file');
  await press('Browse files');
  await waitFor(() => expect(mockApi.intake.upload).toHaveBeenCalledTimes(2));
  expect(Object.fromEntries(mockApi.intake.upload.mock.calls[1][1]._parts).visibility).toBe('OWNER_ONLY');
});

test('a saved file is named and typed on the way out; a failure keeps what was typed', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  const { onClose } = await sheet();
  await press('Browse files');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Dishwasher warranty');
  await fireEvent.press(screen.getByRole('radio', { name: 'Warranty' }));
  mockApi.homeRecords.setDetails.mockRejectedValueOnce(new ApiError('raw', 503, 'X')).mockResolvedValueOnce({});
  await press('Done');
  expect(screen.getByText(/could not be saved/)).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Name').props.value).toBe('Dishwasher warranty');
  await press('Done');
  expect(mockApi.homeRecords.setDetails).toHaveBeenLastCalledWith('p1', uploaded.recordId, { title: 'Dishwasher warranty', recordType: 'WARRANTY' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('nothing changed, nothing sent', async () => {
  const { onClose } = await sheet();
  await press('Browse files');
  await press('Done');
  expect(mockApi.homeRecords.setDetails).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});

const twoPdfs = () => jest.requireMock('expo-document-picker').getDocumentAsync.mockResolvedValueOnce({ canceled: false, assets: ['a', 'b'].map(n => ({ uri: `file:///${n}.pdf`, mimeType: 'application/pdf', name: `${n}.pdf`, size: 2000 })) });

test('several files are saved one by one; the one that failed can be sent again', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  await sheet();
  twoPdfs();
  mockApi.intake.upload.mockReset().mockResolvedValueOnce({ status: 201, data: { ...uploaded, title: 'First' } })
    .mockRejectedValueOnce(new ApiError('Too many uploads.', 429, 'RATE_LIMITED')).mockResolvedValueOnce({ status: 201, data: { ...uploaded, recordId: 'r2', title: 'Second' } });
  await press('Browse files');
  expect(await screen.findByText('1 of 2 documents saved')).toBeTruthy();
  expect(screen.getByText('b.pdf')).toBeTruthy();
  await press('Try it again');
  expect(await screen.findByText('2 documents saved to your Home Records')).toBeTruthy();
  expect(mockApi.intake.upload).toHaveBeenCalledTimes(3);
  // Trying again is a new request, not the refused one once more.
  const ids = mockApi.intake.upload.mock.calls.map(c => JSON.parse(Object.fromEntries(c[1]._parts).mobileRecovery).operationId);
  expect(new Set(ids).size).toBe(3);
});

test('a lost answer stops the rest until it is checked, then they go on', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  await sheet();
  twoPdfs();
  mockApi.intake.upload.mockReset().mockRejectedValueOnce(new ApiError('Network', 'NETWORK')).mockResolvedValue({ status: 201, data: uploaded });
  mockApi.ask.operation.mockRejectedValue(new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'));
  await press('Browse files');
  await screen.findByRole('button', { name: 'Check again' });
  expect(mockApi.intake.upload).toHaveBeenCalledTimes(1);
  await press('Try again');
  expect(await screen.findByText('2 documents saved to your Home Records')).toBeTruthy();
  expect(mockApi.intake.upload).toHaveBeenCalledTimes(3);
});

// ---- What is said about a file kept before, and what closing does ----
const duplicate = (recordId: string) => {
  const { ApiError } = jest.requireActual('../api/errors');
  return new ApiError('This file is already stored.', 409, 'PROPERTY_RECORD_DUPLICATE_CONTENT', { error: { details: { recordId } } });
};
const chooseOnlyOwners = async () => {
  await fireEvent.press(await screen.findByRole('button', { name: /^Who can see this file/ }));
  await fireEvent.press(screen.getByRole('radio', { name: /^Only owners/ }));
};
const alerts = () => jest.spyOn(jest.requireActual('react-native').Alert, 'alert').mockImplementation(() => undefined);
type Answer = { text: string; onPress?(): void };
const answer = async (spy: jest.SpyInstance, text: string) => {
  const choices = spy.mock.calls[spy.mock.calls.length - 1][2] as Answer[];
  await act(async () => { choices.find(c => c.text === text)!.onPress?.(); });
};

test('a batch says who can open each file as recorded, and never that an older one changed', async () => {
  const onEdit = jest.fn();
  await sheet({ onEdit });
  await chooseOnlyOwners();
  twoPdfs();
  mockApi.intake.upload.mockReset().mockRejectedValueOnce(duplicate('old')).mockResolvedValueOnce({ status: 201, data: { ...uploaded, recordId: 'new', title: 'New deed', visibility: 'OWNER_ONLY' } });
  mockApi.intake.view.mockResolvedValue({ ...uploaded, recordId: 'old', title: 'Old receipt', visibility: 'HOUSEHOLD' });
  await press('Browse files');
  expect(await screen.findByText('1 document saved to your Home Records')).toBeTruthy();
  expect(screen.getByText(/^1 was already in your Home Records, and is unchanged\./)).toBeTruthy();
  expect(screen.getByText('Already saved, not changed · Everyone in the household')).toBeTruthy();
  expect(screen.getByText('Only owners')).toBeTruthy();
  expect(screen.queryByText(/can open them/)).toBeNull();
  expect(screen.getByText(/You chose “Only owners”, but this file was saved before.*everyone in the household can open it/)).toBeTruthy();
  await press('Change who can see Old receipt');
  expect(onEdit).toHaveBeenCalledWith('old');
});

test('one file kept before says so, with its own audience; a server that does not say is not guessed for', async () => {
  await sheet({ onEdit: jest.fn() });
  await chooseOnlyOwners();
  mockApi.intake.upload.mockReset().mockRejectedValueOnce(duplicate('old'));
  mockApi.intake.view.mockResolvedValue({ ...uploaded, recordId: 'old', visibility: 'HOUSEHOLD' });
  await press('Browse files');
  expect(await screen.findByText('Already in your Home Records')).toBeTruthy();
  expect(screen.getByText(/^PDF · .* · Everyone in the household$/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Change who can see/ })).toBeTruthy();
  await screen.unmount();
  await sheet();
  await chooseOnlyOwners();
  mockApi.intake.upload.mockReset().mockResolvedValueOnce({ status: 201, data: { ...uploaded, visibility: undefined } });
  mockApi.intake.view.mockResolvedValue({ ...uploaded, visibility: undefined });
  await press('Browse files');
  expect(await screen.findByText('Saved to your Home Records')).toBeTruthy();
  expect(screen.queryByText(/Only owners/)).toBeNull();
});

test('closing saves a new name; when that fails it asks instead of dropping it', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  const spy = alerts();
  const { onClose } = await sheet();
  await press('Browse files');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Roof warranty');
  mockApi.homeRecords.setDetails.mockReset().mockRejectedValueOnce(new ApiError('raw', 503, 'X')).mockResolvedValueOnce({});
  await press('Close');
  expect(onClose).not.toHaveBeenCalled();
  expect(spy).toHaveBeenLastCalledWith('Leave without saving?', expect.stringMatching(/couldn’t be saved/), expect.any(Array));
  await answer(spy, 'Keep editing');
  expect(screen.getByLabelText('Name').props.value).toBe('Roof warranty');
  await press('Close');
  expect(mockApi.homeRecords.setDetails).toHaveBeenLastCalledWith('p1', uploaded.recordId, { title: 'Roof warranty' });
  expect(onClose).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

test('closing with nothing typed asks nothing', async () => {
  const spy = alerts();
  const { onClose } = await sheet();
  await press('Browse files');
  await press('Close');
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});

test('closing while files are being sent, or after some failed, says what is not saved', async () => {
  const { ApiError } = jest.requireActual('../api/errors');
  const spy = alerts();
  const { onClose } = await sheet();
  twoPdfs();
  let send!: (v: unknown) => void;
  mockApi.intake.upload.mockReset().mockReturnValueOnce(new Promise(r => { send = r; })).mockRejectedValueOnce(new ApiError('Too many uploads.', 429, 'RATE_LIMITED'));
  await press('Browse files');
  await screen.findByText('Saving 1 of 2…');
  await press('Close');
  expect(spy).toHaveBeenLastCalledWith('Stop adding files?', expect.stringMatching(/^2 of 2 files aren’t saved yet/), expect.any(Array));
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { send({ status: 201, data: uploaded }); });
  await screen.findByText('1 of 2 documents saved');
  await press('Close');
  expect(spy).toHaveBeenLastCalledWith('Leave without them?', '1 of 2 files wasn’t saved.', expect.any(Array));
  await answer(spy, 'Leave');
  expect(onClose).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

test('a photo called an inspection report is not offered to be read, but the report itself can be added', async () => {
  await sheet();
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: labelPhoto });
  mockApi.intake.view.mockResolvedValue({ ...labelPhoto, kind: 'INSPECTION_REPORT' });
  mockApi.homeRecords.setDetails.mockReset().mockResolvedValue({});
  await press('Take a photo');
  await screen.findByRole('button', { name: 'Save this photo' });
  await press('Save this photo');
  await screen.findByText('Saved to your Home Records');
  await fireEvent.press(screen.getByRole('radio', { name: 'Inspection report' }));
  expect(screen.getByText(/can’t read photos of an inspection report yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Read it with Cozy' })).toBeNull();
  // Another kind of document in a photo can still be read.
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  expect(screen.getByRole('button', { name: 'Read it with Cozy' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: 'Inspection report' }));
  await press('Add the inspector’s PDF');
  expect(await screen.findByText('Add an inspection report')).toBeTruthy();
  expect(screen.getByText(/The PDF they sent works best/)).toBeTruthy();
});

test('a report made from photos is kept and explained, not led to a reading that cannot work', async () => {
  const scan = { ...uploaded, provenance: { ...uploaded.provenance, original: { ...uploaded.provenance.original, fileName: 'Scan 2027-01-01.pdf' } } };
  mockApi.intake.upload.mockResolvedValue({ status: 201, data: scan });
  mockApi.intake.view.mockResolvedValue(scan);
  await sheet({ presetKind: 'INSPECTION_REPORT' });
  await press('Browse files');
  expect(await screen.findByText('Saved, but it can’t be read')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Read this file' })).toBeNull();
  // Called something else, it goes on to be read as that.
  mockApi.homeRecords.setDetails.mockReset().mockResolvedValue({});
  mockApi.intake.view.mockResolvedValue({ ...scan, kind: 'RECEIPT' });
  await fireEvent.press(screen.getByRole('radio', { name: 'Receipt' }));
  await press('Read it with Cozy');
  expect(await screen.findByRole('button', { name: 'Read this file' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Receipt or invoice' }).props.accessibilityState.selected).toBe(true);
});

test('every saved PDF can be reached, by looking further or by name', async () => {
  mockApi.homeRecords.list.mockResolvedValue(Array.from({ length: 35 }, (_, i) => ({ id: `s${i}`, title: `File ${i}`, createdAt: '2026-11-02T15:00:00.000Z', currentVersion: { mimeType: 'application/pdf', availability: 'AVAILABLE', originalFileName: i === 34 ? 'attic_report.pdf' : `f${i}.pdf` } })));
  await sheet({ presetKind: 'INSPECTION_REPORT' });
  await press('Choose one already saved');
  await screen.findByText('10 of 35 are shown.');
  await press('Show more');
  await press('Show more');
  expect(screen.getByText('File 33')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  const box = screen.getByLabelText('Search your saved PDFs');
  await fireEvent.changeText(box, 'zebra');
  expect(screen.getByText('None of your saved PDFs is named “zebra”.')).toBeTruthy();
  await fireEvent.changeText(box, 'attic report');
  await fireEvent.press(screen.getByRole('radio', { name: /^File 34/ }));
  await waitFor(() => expect(mockApi.intake.view).toHaveBeenCalledWith('p1', 's34'));
});
