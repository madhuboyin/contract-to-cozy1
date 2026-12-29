import { ExpoSpeechRecognitionModule as Speech } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';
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

const join = (before: string, said: string) => (before.trim() && said ? `${before.trimEnd()} ${said}` : before + said);

/**
 * Speech into the message box, shown as it is heard. It only ever fills in text: the person reads it and presses Send.
 * No audio is saved. Listening ends when they stop it, send, edit the text, leave the app or the screen goes away.
 */
export function useVoiceInput(draft: string, onDraft: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem | null>(null);
  const latest = useRef({ draft, onDraft });
  latest.current = { draft, onDraft };
  // One run of the recognizer: the text before it, and what it has finished hearing. Null: its events are ignored.
  const run = useRef<{ before: string; heard: string } | null>(null);
  // Bumped by every start and stop, so a permission answer that comes back late starts nothing.
  const attempt = useRef(0);

  const cancel = useCallback(() => {
    attempt.current += 1;
    if (run.current) { run.current = null; Speech.abort(); }
    setListening(false);
  }, []);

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
        run.current = null;
        setListening(false);
        setProblem(event.error in PROBLEMS ? PROBLEMS[event.error] : FAILED);
      }),
      Speech.addListener('end', () => { run.current = null; setListening(false); }),
    ];
    const app = AppState.addEventListener('change', state => { if (state === 'background') cancel(); });
    return () => { cancel(); app.remove(); for (const s of subscriptions) s.remove(); };
  }, [cancel]);

  const start = useCallback(async () => {
    if (run.current) return;
    const mine = ++attempt.current;
    setProblem(null);
    try {
      const permission = await Speech.requestPermissionsAsync();
      if (mine !== attempt.current) return;
      if (!permission.granted) { setProblem(DENIED); return; }
      if (!Speech.isRecognitionAvailable()) { setProblem(PROBLEMS['service-not-allowed']); return; }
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
