import { ExpoSpeechRecognitionModule as Speech } from 'expo-speech-recognition';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export interface VoiceProblem { message: string; settings?: boolean }

const DENIED: VoiceProblem = { message: 'Allow microphone and speech recognition in Settings to ask by voice.', settings: true };
const PROBLEMS: Record<string, VoiceProblem | null> = {
  aborted: null,
  'no-speech': { message: 'We didn’t hear anything. Tap the microphone and try again.' },
  'speech-timeout': { message: 'We didn’t hear anything. Tap the microphone and try again.' },
  'not-allowed': DENIED,
  network: { message: 'Voice needs a connection right now. You can type instead.' },
  'language-not-supported': { message: 'Voice isn’t available in your language on this device. You can type instead.' },
  'service-not-allowed': { message: 'Voice isn’t available on this device. You can type instead.' },
};
const FAILED: VoiceProblem = { message: 'Voice stopped unexpectedly. What you said so far is kept; try again or type.' };

const END_MS = 1_500;

const join = (before: string, said: string) => (before.trim() && said ? `${before.trimEnd()} ${said}` : before + said);

/**
 * Speech into the message box, shown as it is heard. It only ever fills in text: the person reads it and presses Send.
 * No audio is saved. Listening ends when they stop it, send, edit the text, leave the app or the screen, or when `scope`
 * (the home and conversation the message box belongs to) changes.
 */
export function useVoiceInput(draft: string, onDraft: (text: string) => void, scope: string) {
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem | null>(null);
  const latest = useRef({ draft, onDraft });
  latest.current = { draft, onDraft };
  // One run of the recognizer: the text before it, and what it has finished hearing. Null: its events are ignored.
  const run = useRef<{ before: string; heard: string } | null>(null);
  // The recognizer reports nothing that says which run an event is from, only that 'end' is a run's last one. From the
  // moment a run is given up until its 'end', everything heard is that run's, and no new run begins.
  const closing = useRef<{ done: Promise<void>; end(): void } | null>(null);
  const close = useCallback(() => {
    run.current = null;
    let end!: () => void;
    const done = new Promise<void>(resolve => { end = resolve; });
    closing.current = { done, end };
  }, []);
  // Bumped by every start and stop, so a permission answer that comes back late starts nothing.
  const attempt = useRef(0);

  const cancel = useCallback(() => {
    attempt.current += 1;
    if (run.current) { close(); Speech.abort(); }
    setListening(false);
  }, [close]);

  // Before anything can be heard in the new place. A permission prompt still open there starts nothing either.
  useLayoutEffect(() => cancel, [scope, cancel]);

  useEffect(() => {
    const subscriptions = [
      Speech.addListener('result', event => {
        if (!run.current) return;
        const said = event.results[0]?.transcript?.trim() ?? '';
        const text = join(run.current.heard, said);
        latest.current.onDraft(join(run.current.before, text).slice(0, 4000));
        if (event.isFinal) run.current.heard = text;
      }),
      Speech.addListener('error', event => {
        if (!run.current) return;
        close();
        setListening(false);
        setProblem(event.error in PROBLEMS ? PROBLEMS[event.error] : FAILED);
      }),
      Speech.addListener('end', () => {
        if (closing.current) { closing.current.end(); closing.current = null; return; }
        run.current = null;
        setListening(false);
      }),
    ];
    const app = AppState.addEventListener('change', state => { if (state === 'background') cancel(); });
    return () => { cancel(); app.remove(); for (const s of subscriptions) s.remove(); };
  }, [cancel, close]);

  const start = useCallback(async () => {
    if (run.current) return;
    const mine = ++attempt.current;
    setProblem(null);
    try {
      const permission = await Speech.requestPermissionsAsync();
      if (mine !== attempt.current) return;
      if (!permission.granted) { setProblem(DENIED); return; }
      if (!Speech.isRecognitionAvailable()) { setProblem(PROBLEMS['service-not-allowed']); return; }
      if (closing.current) {
        // It always ends; the limit only keeps the microphone usable if the system never says so.
        await Promise.race([closing.current.done, new Promise(resolve => setTimeout(resolve, END_MS))]);
        if (mine !== attempt.current) return;
        closing.current = null;
      }
      run.current = { before: latest.current.draft, heard: '' };
      setListening(true);
      Speech.start({ lang: Intl.DateTimeFormat().resolvedOptions().locale || 'en-US', interimResults: true, continuous: false, addsPunctuation: true });
    } catch {
      if (mine !== attempt.current) return;
      run.current = null;
      setListening(false);
      setProblem(FAILED);
    }
  }, []);

  /** Finish: what was still being recognised arrives as a last result. */
  const stop = useCallback(() => { attempt.current += 1; if (run.current) Speech.stop(); }, []);

  return { listening, problem, start, stop, cancel };
}
