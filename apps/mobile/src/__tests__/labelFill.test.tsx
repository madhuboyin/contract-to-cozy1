import { act, fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('../media/nativeMedia', () => ({ nativeMedia: { edit: async () => ({ uri: 'file:///page.jpg', width: 300, height: 400 }), toJpeg: async () => 'file:///tmp.jpg', sizeOf: async () => 100, remove: jest.fn(async () => undefined) } }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///p.heic', mimeType: 'image/heic', fileName: 'p.heic', fileSize: 5000 }] })),
  launchImageLibraryAsync: jest.fn(),
}));
const mockApi = { intake: { readLabel: jest.fn() } };
jest.mock('../services', () => ({ api: mockApi }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { CaptureCard } = require('../ask/CaptureForms');
const { UploadHomeContext } = require('../ask/UploadHome');
const { decodeCaptureRequest } = require('../ask/capture');
const { fillsFromLabel, placeReading } = require('../ask/LabelFill');
const { ApiError } = require('../api/errors');
/* eslint-enable @typescript-eslint/no-require-imports */

const text = (key: string, label: string) => ({ key, label, required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 100 } });
const base = { requirementId: 'r', captureKey: 'INVENTORY_ITEM_COMPLETE_DETAILS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', question: 'Change any details.', helpText: null, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null, expectedContextVersion: 'v1', presentation: 'FORM' };
const complete = { ...base, title: 'Complete Dishwasher details', allowNotSure: true, inputSchema: { type: 'GROUP', fields: ['A', 'B', 'C'].map(k => text(k, `Question ${k}`)).concat(text('model', 'Model'), text('serialNo', 'Serial number'), text('notes', 'Notes')) } };
const edit = { ...base, title: 'Edit Dishwasher', allowNotSure: false, inputSchema: { type: 'GROUP', fields: [] },
  editor: { recordLabel: 'Dishwasher', sections: [{ id: 'a', title: 'Item' }],
    fields: [['name', 'Name'], ['brand', 'Brand'], ['model', 'Model'], ['serialNo', 'Serial number'], ['notes', 'Notes']].map(([key, label]) => ({ key, label, kind: 'TEXT', section: 'a', required: key === 'name', maxLength: 100 })),
    original: { name: 'Dishwasher', brand: 'LG', model: '', serialNo: '', notes: '' } } };

const open = async (request: object) => {
  const onAct = jest.fn();
  await render(<UploadHomeContext.Provider value="p1"><CaptureCard sheet="closed" form={decodeCaptureRequest(request)} onAct={onAct} onCheckAgain={jest.fn()} /></UploadHomeContext.Provider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  return onAct;
};
const wait = (ms: number) => act(async () => { await new Promise(resolve => { setTimeout(resolve, ms); }); });
const scan = async () => {
  await fireEvent.press(screen.getByRole('button', { name: /^Scan the label/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
  await wait(700);
  await fireEvent.press(screen.getByRole('button', { name: 'Use this photo' }));
  await wait(50);
};
beforeEach(() => mockApi.intake.readLabel.mockReset());

test('a reading fills what is empty and never replaces what is there', () => {
  const fields = [{ key: 'brand' }, { key: 'model' }];
  expect(placeReading({ brand: 'BOSCH', model: 'SHE-3', serialNo: 'FD1' }, { brand: 'Bosch', model: null }, fields)).toEqual({ filled: { model: 'SHE-3' }, differs: [], same: ['brand'], also: ['serialNo'] });
  expect(placeReading({ brand: 'BOSCH', model: null, serialNo: null }, { brand: 'LG' }, fields).differs).toEqual(['brand']);
  expect(fillsFromLabel('INVENTORY_ITEM_CREATE_INPUTS', fields)).toBe(false);
  expect(fillsFromLabel('INVENTORY_ITEM_COMPLETE_DETAILS', [{ key: 'installedOn' }])).toBe(false);
});

test('editing an item, its label fills the empty fields and a different value waits for the person', async () => {
  mockApi.intake.readLabel.mockResolvedValue({ brand: 'BOSCH', model: 'SHE3', serialNo: 'FD123' });
  const onAct = await open(edit);
  expect(screen.queryByLabelText('Model')).toBeNull();
  await scan();
  expect(mockApi.intake.readLabel).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Model').props.value).toBe('SHE3');
  expect(screen.getByLabelText('Brand').props.value).toBe('LG');
  expect(screen.getByText('Filled in the model and serial number. Check them against the label.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Use the label’s brand' }));
  expect(screen.getByLabelText('Brand').props.value).toBe('BOSCH');
  expect(onAct).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to review' }));
  expect(onAct.mock.calls[0][1].answer).toMatchObject({ brand: 'BOSCH', model: 'SHE3', serialNo: 'FD123' });
});

test('completing details, a label fills them too; a label that says nothing or cannot be read says so', async () => {
  await open(complete);
  mockApi.intake.readLabel.mockResolvedValueOnce({ brand: null, model: null, serialNo: null });
  await scan();
  expect(screen.getByText(/^No brand, model or serial number could be read/)).toBeTruthy();
  mockApi.intake.readLabel.mockRejectedValueOnce(new ApiError('boom', 500));
  await scan();
  expect(screen.getByText('The label could not be read just now. Try again, or type the details.')).toBeTruthy();
  mockApi.intake.readLabel.mockResolvedValueOnce({ brand: 'BOSCH', model: 'SHE3', serialNo: null });
  await scan();
  expect(screen.getByLabelText('Model').props.value).toBe('SHE3');
  expect(screen.getByText('The label also says brand BOSCH.')).toBeTruthy();
});
