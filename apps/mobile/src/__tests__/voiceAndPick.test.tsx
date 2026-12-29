import { act, renderHook } from '@testing-library/react-native';
import { useState } from 'react';

const mockListeners = new Map<string, (e: unknown) => void>();
const mockSpeech = { requestPermissionsAsync: jest.fn(), isRecognitionAvailable: () => true, start: jest.fn(), stop: jest.fn(), abort: jest.fn(),
  addListener: (name: string, l: (e: unknown) => void) => { mockListeners.set(name, l); return { remove: () => undefined }; } };
jest.mock('expo-speech-recognition', () => ({ ExpoSpeechRecognitionModule: mockSpeech }));
const mockImage = { requestCameraPermissionsAsync: jest.fn(), requestMediaLibraryPermissionsAsync: jest.fn(), launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn() };
const mockDocument = { getDocumentAsync: jest.fn() };
jest.mock('expo-image-picker', () => mockImage);
jest.mock('expo-document-picker', () => mockDocument);
/* eslint-disable @typescript-eslint/no-require-imports */
const { useVoiceInput } = require('../voice/useVoiceInput');
const { pick } = require('../media/pick');
/* eslint-enable @typescript-eslint/no-require-imports */

const emit = (name: string, event: unknown = null) => act(async () => { mockListeners.get(name)!(event); });
const heard = (transcript: string, isFinal = false) => emit('result', { isFinal, results: [{ transcript }] });
const hook = (initial = '') => renderHook(() => { const [draft, setDraft] = useState(initial); return { draft, setDraft, voice: useVoiceInput(draft, setDraft) }; });
beforeEach(() => { for (const fn of [mockSpeech.requestPermissionsAsync, mockSpeech.start, mockSpeech.abort, mockSpeech.stop]) fn.mockReset(); mockSpeech.requestPermissionsAsync.mockResolvedValue({ granted: true }); });

test('speech appears as it is heard, after what was already typed', async () => {
  const { result } = await hook('About the roof:');
  await act(async () => { await result.current.voice.start(); });
  await heard('how old');
  expect(result.current.draft).toBe('About the roof: how old');
  await heard('how old is it', true);
  await emit('end');
  expect(result.current.draft).toBe('About the roof: how old is it');
  expect(result.current.voice.listening).toBe(false);
});

test('after it is cancelled (sent, edited or left), late words change nothing', async () => {
  const { result } = await hook();
  await act(async () => { await result.current.voice.start(); });
  await heard('delete');
  await act(async () => { result.current.voice.cancel(); result.current.setDraft(''); });
  await heard('delete everything', true);
  expect(result.current.draft).toBe('');
  expect(mockSpeech.abort).toHaveBeenCalled();
});

test('a refused microphone explains itself; permission granted after leaving starts nothing', async () => {
  mockSpeech.requestPermissionsAsync.mockResolvedValueOnce({ granted: false });
  const { result, unmount } = await hook();
  await act(async () => { await result.current.voice.start(); });
  expect(result.current.voice.problem).toMatchObject({ settings: true });
  let grant!: (v: unknown) => void;
  mockSpeech.requestPermissionsAsync.mockReturnValueOnce(new Promise(r => { grant = r; }));
  let starting!: Promise<void>;
  await act(async () => { starting = result.current.voice.start(); });
  await unmount();
  grant({ granted: true });
  await starting;
  expect(mockSpeech.start).not.toHaveBeenCalled();
});

test('picking a file: refused, cancelled, failed and chosen', async () => {
  mockImage.requestCameraPermissionsAsync.mockResolvedValueOnce({ granted: false }).mockResolvedValue({ granted: true });
  expect(await pick('camera')).toEqual({ problem: expect.stringMatching(/Settings/), settings: true });
  mockImage.launchCameraAsync.mockRejectedValueOnce(new Error('no camera')).mockResolvedValueOnce({ canceled: true, assets: null });
  expect(await pick('camera')).toEqual({ problem: expect.any(String) });
  expect(await pick('camera')).toEqual({});
  mockDocument.getDocumentAsync.mockResolvedValueOnce({ canceled: true }).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'f', name: 'a.pdf', size: 5 }] });
  expect(await pick('pdf')).toEqual({});
  expect(await pick('pdf')).toEqual({ file: { uri: 'f', mimeType: 'application/pdf', name: 'a.pdf', size: 5 } });
});
