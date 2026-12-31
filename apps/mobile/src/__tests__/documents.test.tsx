import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';
import fixtures from './fixtures/askResponses.json';

const mockApi = {
  homeRecords: { get: jest.fn(), registerDownload: jest.fn(async () => ({ status: 201, data: {} })), create: jest.fn() },
  documents: { legacy: jest.fn(), reportDownload: jest.fn(), reportExports: jest.fn(), materialDownload: jest.fn(), permitDownload: jest.fn() },
};
jest.mock('../services', () => ({ api: mockApi }));
jest.mock('../config', () => ({ ...jest.requireActual('../config'), WEB_URL: 'https://app.example.test' }));

const mockMedia = { fetch: jest.fn(), remove: jest.fn(async () => undefined) };
jest.mock('../media/nativeMedia', () => ({ nativeMedia: mockMedia }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { Thread } = require('../ask/Thread');
const { decodeExecution } = require('../ask/decode');
const { ApiError } = require('../api/errors');
const { fileOf, loadDocument, readyExports, sharedExports, shareLinkOf } = require('../documents/documents');
/* eslint-enable @typescript-eslint/no-require-imports */

const record = (over: Record<string, unknown> = {}) => ({
  id: 'rec-1', title: 'Homeowners policy 2026', description: 'Declarations page.', recordType: 'INSURANCE_POLICY', sensitivity: 'INSURANCE',
  effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: '2027-01-01T00:00:00.000Z', expiryStatus: null, needsReview: false,
  createdAt: '2026-01-10T00:00:00.000Z', updatedAt: '2026-01-12T00:00:00.000Z', _count: { versions: 2, links: 1 },
  currentVersion: { id: 'ver-2', originalFileName: 'policy.pdf', mimeType: 'application/pdf', fileSizeBytes: 245760, downloadUrl: 'https://files.test/signed', availability: 'AVAILABLE' },
  ...over,
});

let openURL: jest.SpyInstance;
let share: jest.SpyInstance;
beforeEach(() => {
  for (const group of Object.values(mockApi)) for (const fn of Object.values(group)) (fn as jest.Mock).mockClear();
  mockMedia.fetch.mockReset().mockRejectedValue(new Error('offline')); mockMedia.remove.mockClear();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
});
afterEach(() => { openURL.mockRestore(); share.mockRestore(); });

const show = async (raw: unknown) => {
  const answer = decodeExecution(raw, Date.parse('2026-12-29T15:00:00.000Z'))!;
  const onAsk = jest.fn();
  await render(<Thread homes={[]} onAsk={onAsk} onCheckAgain={jest.fn()} onRetry={jest.fn()}
    turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} />);
  return { answer, onAsk };
};

test('a Home Record row opens its current record inline, and a file the app could not fetch leaves the app only when asked', async () => {
  mockApi.homeRecords.get.mockResolvedValue(record());
  await show(fixtures.documentLookup);
  await fireEvent.press(screen.getByRole('button', { name: 'Homeowners policy 2026' }));
  expect(mockApi.homeRecords.get).toHaveBeenCalledWith('home-1', 'rec-1');
  expect(await screen.findByText('Insurance policy')).toBeTruthy();
  expect(screen.getByText('policy.pdf · 240.0 KB')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Open the file' }));
  expect(await screen.findByText(/couldn’t load this file/)).toBeTruthy();
  expect(openURL).not.toHaveBeenCalled();
  // Another try reads the record again: the link to its file is short-lived.
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(mockMedia.fetch).toHaveBeenCalledTimes(2));
  expect(mockApi.homeRecords.get).toHaveBeenCalledTimes(2);
  expect(openURL).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: 'Open outside the app' }));
  await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://files.test/signed'));
  expect(mockApi.homeRecords.registerDownload).toHaveBeenCalledWith('home-1', 'rec-1', 'ver-2');
  // The row's own state control still dispatches as before.
  await fireEvent.press(screen.getByRole('button', { name: 'More for Homeowners policy 2026' }));
  expect(screen.getByRole('button', { name: 'Archive' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Close details for Homeowners_policy_2026.pdf' }));
  expect(screen.queryByRole('button', { name: 'Open the file' })).toBeNull();
});

test('a legacy document reads through the document route and opens its signed file', async () => {
  mockApi.documents.legacy.mockResolvedValue({
    id: 'doc-1', name: 'Flood policy declaration', type: 'INSURANCE_CERTIFICATE', description: null, mimeType: 'application/pdf', fileSize: 1000,
    verificationStatus: 'UNVERIFIED', verifiedAt: null, createdAt: '2024-02-02T00:00:00.000Z', updatedAt: null, fileSignedUrl: 'https://files.test/legacy',
  });
  await show(fixtures.documentLookup);
  await fireEvent.press(screen.getByRole('button', { name: 'Flood policy declaration' }));
  expect(mockApi.documents.legacy).toHaveBeenCalledWith('home-1', 'doc-1');
  await fireEvent.press(await screen.findByRole('button', { name: 'Open the file' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Open outside the app' }));
  await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://files.test/legacy'));
  expect(mockApi.homeRecords.registerDownload).not.toHaveBeenCalled();
});

test('a removed record and a lost home are told apart by the 404’s code', async () => {
  const ref = { kind: 'record', id: 'rec-1', title: 'x' };
  mockApi.homeRecords.get.mockRejectedValueOnce(new ApiError('nf', 404, 'PROPERTY_RECORD_NOT_FOUND'));
  expect(await loadDocument({ ...mockApi.homeRecords, legacy: mockApi.documents.legacy }, 'home-1', ref)).toEqual({ kind: 'gone' });
  mockApi.homeRecords.get.mockRejectedValueOnce(new ApiError('Property not found or access denied.', 404, null));
  expect(await loadDocument({ ...mockApi.homeRecords, legacy: mockApi.documents.legacy }, 'home-1', ref)).toEqual({ kind: 'access-lost' });
  mockApi.homeRecords.get.mockRejectedValueOnce(new ApiError('down', 503));
  expect(await loadDocument({ ...mockApi.homeRecords, legacy: mockApi.documents.legacy }, 'home-1', ref)).toEqual({ kind: 'failed' });

  mockApi.homeRecords.get.mockRejectedValueOnce(new ApiError('nf', 404, 'PROPERTY_RECORD_NOT_FOUND'));
  await show(fixtures.documentLookup);
  await fireEvent.press(screen.getByRole('button', { name: 'Homeowners policy 2026' }));
  expect(await screen.findByText(/removed, or is no longer visible to you/)).toBeTruthy();
});

test('a file still being checked, or quarantined, is not opened', () => {
  expect(fileOf({ kind: 'record', record: record({ currentVersion: { ...record().currentVersion, availability: 'PENDING', downloadUrl: null } }) }))
    .toEqual({ reason: 'The file is still being checked. Try again in a moment.' });
  expect(fileOf({ kind: 'record', record: record({ currentVersion: { ...record().currentVersion, availability: 'QUARANTINED', downloadUrl: null } }) }))
    .toEqual({ reason: 'The file is not available to open.' });
  expect(fileOf({ kind: 'record', record: record({ currentVersion: null }) })).toEqual({ reason: 'This record has no file yet.' });
});

test('only rows the answer itself marks Ready are downloadable; shared ones can be shared', () => {
  const answer = decodeExecution(fixtures.exportStatus)!;
  expect(readyExports(answer)).toEqual([{ kind: 'REPORT', id: 'exp-1', title: 'Full home report' }]);
  expect(sharedExports(answer)).toEqual([{ id: 'exp-1', title: 'Full home report' }]);
  expect(readyExports(decodeExecution(fixtures.documentLookup)!)).toEqual([]);
});

test('a ready export is downloaded with a fresh link, and its share link goes to the share sheet', async () => {
  mockApi.documents.reportDownload.mockResolvedValue('https://files.test/report.pdf');
  mockApi.documents.reportExports.mockResolvedValue([{ id: 'exp-1', shareToken: 'tok', shareRevokedAt: null, shareExpiresAt: '2027-01-30T00:00:00.000Z' }]);
  await show(fixtures.exportStatus);
  await fireEvent.press(screen.getByRole('button', { name: 'Download the PDF' }));
  expect(mockApi.documents.reportDownload).toHaveBeenCalledWith('exp-1');
  expect(openURL).toHaveBeenCalledWith('https://files.test/report.pdf');
  await fireEvent.press(screen.getByRole('button', { name: 'Share the link' }));
  await waitFor(() => expect(share).toHaveBeenCalledWith({ message: 'https://app.example.test/reports/share/tok', url: 'https://app.example.test/reports/share/tok' }));
});

test('a revoked or expired share link is not shared', async () => {
  const deps = mockApi.documents;
  deps.reportExports.mockResolvedValueOnce([{ id: 'exp-1', shareToken: 'tok', shareRevokedAt: '2026-12-01T00:00:00.000Z', shareExpiresAt: null }]);
  expect(await shareLinkOf(deps, 'home-1', 'exp-1')).toEqual({ problem: expect.stringMatching(/no longer active/) });
  deps.reportExports.mockResolvedValueOnce([{ id: 'exp-1', shareToken: 'tok', shareRevokedAt: null, shareExpiresAt: '2026-01-01T00:00:00.000Z' }]);
  expect(await shareLinkOf(deps, 'home-1', 'exp-1', Date.parse('2026-12-29T00:00:00.000Z'))).toEqual({ problem: expect.stringMatching(/no longer active/) });
});

test('a download that is not ready says so and opens nothing', async () => {
  mockApi.documents.reportDownload.mockRejectedValue(new ApiError('Not ready', 409));
  await show(fixtures.exportStatus);
  await fireEvent.press(screen.getByRole('button', { name: 'Download the PDF' }));
  expect(screen.getByText('The download is not ready. Ask again for the current state.')).toBeTruthy();
  expect(openURL).not.toHaveBeenCalled();
});

test('a PDF is read inside the app from a private copy that goes away afterwards', async () => {
  mockApi.homeRecords.get.mockResolvedValue(record());
  mockMedia.fetch.mockResolvedValue('file:///cache/Previews/1/document.pdf');
  await show(fixtures.documentLookup);
  await fireEvent.press(screen.getByRole('button', { name: 'Homeowners policy 2026' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Open the file' }));
  const viewer = await screen.findByTestId('file-preview');
  expect(mockMedia.fetch).toHaveBeenCalledWith('https://files.test/signed', 'document.pdf');
  expect(viewer.props).toMatchObject({ source: { uri: 'file:///cache/Previews/1/document.pdf' }, javaScriptEnabled: false });
  expect(viewer.props.onShouldStartLoadWithRequest({ url: 'https://elsewhere.test' })).toBe(false);
  expect(openURL).not.toHaveBeenCalled();
  expect(mockApi.homeRecords.registerDownload).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Share or save' }));
  expect(share).toHaveBeenCalledWith({ url: 'file:///cache/Previews/1/document.pdf' });
  await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByTestId('file-preview')).toBeNull();
  expect(mockMedia.remove).toHaveBeenCalledWith('file:///cache/Previews/1/document.pdf');
});

test('a kind the app cannot show goes to the phone’s viewer without being copied', async () => {
  mockApi.homeRecords.get.mockResolvedValue(record({ currentVersion: { ...record().currentVersion, mimeType: 'text/csv', originalFileName: 'costs.csv' } }));
  await show(fixtures.documentLookup);
  await fireEvent.press(screen.getByRole('button', { name: 'Homeowners policy 2026' }));
  // It says so before it is pressed.
  expect(await screen.findByRole('button', { name: 'Open outside the app' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open the file' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Open outside the app' }));
  expect(mockMedia.fetch).not.toHaveBeenCalled();
  expect(openURL).toHaveBeenCalledWith('https://files.test/signed');
});
