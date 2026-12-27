'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DictationController, getSpeechRecognitionCtor, type DictationState } from '@/features/ask/voiceInput';

// Microphone button for the Ask composer (FRD v1.102). Renders nothing where the browser has no speech recognition.
// It writes what it hears into the question box through `onChange` and never sends.
export function VoiceInputButton({ getValue, onChange, disabled, large, embedded = false, lang }: {
  getValue: () => string;
  onChange: (value: string) => void;
  disabled?: boolean;
  large?: boolean;
  embedded?: boolean;
  lang?: string;
}) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const controller = useRef<DictationController | null>(null);
  // The controller outlives renders, so it reads the latest callbacks through refs instead of capturing the first ones.
  const latest = useRef({ getValue, onChange });
  latest.current = { getValue, onChange };

  useEffect(() => { setSupported(Boolean(getSpeechRecognitionCtor())); }, []);
  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, []);
  useEffect(() => { if (disabled) controller.current?.stop(); }, [disabled]);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    controller.current?.abort();
    controller.current = new DictationController({
      create: () => new Ctor(),
      lang: lang || (typeof navigator !== 'undefined' && navigator.language) || 'en-US',
      getBase: () => latest.current.getValue(),
      onText: (value) => latest.current.onChange(value),
      onState: (state: DictationState) => setListening(state === 'LISTENING'),
      onMessage: setMessage,
    });
    controller.current.start();
  }, [lang]);

  const unavailable = supported !== true;
  const label = supported === null ? 'Checking voice dictation support' : unavailable ? 'Voice dictation is not supported by this browser' : listening ? 'Stop dictation' : 'Dictate your question';
  return (
    <div className="relative shrink-0">
      <button type="button" onClick={() => (listening ? controller.current?.stop() : start())} disabled={unavailable || (disabled && !listening)}
        aria-label={label} aria-pressed={listening}
        title={unavailable ? label : listening ? 'Stop dictation' : 'Dictate your question. Your browser may send the audio to its speech service and may ask for microphone permission.'}
        className={cn('grid shrink-0 place-items-center transition disabled:cursor-not-allowed disabled:opacity-40', large ? 'h-12 w-12 rounded-2xl' : 'h-10 w-10 rounded-full', !embedded && 'border',
          listening ? 'border-red-300 bg-red-50 text-red-700' : embedded ? 'text-slate-600 hover:bg-slate-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}>
        {listening ? <Square className="h-4 w-4 motion-safe:animate-pulse" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{unavailable ? label : listening ? 'Listening. Press the button again to stop. The transcript stays in the question box for review and is not sent automatically.' : message ?? 'Voice dictation is ready. Your browser will request microphone permission when needed.'}</span>
      {listening && (
        <div className="pointer-events-none absolute bottom-full right-0 z-10 mb-2 flex items-center gap-2 whitespace-nowrap rounded-full border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 shadow-sm">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-600 animate-pulse" />
          Listening… tap stop when done
        </div>
      )}
      {message && !listening && <div data-ask-voice-message role="alert" className="absolute bottom-full right-0 z-10 mb-2 flex w-64 items-start gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs text-white shadow"><span className="min-w-0 flex-1">{message}</span><button type="button" onClick={() => setMessage(null)} aria-label="Dismiss voice input error" className="rounded px-1 font-bold hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">×</button></div>}
    </div>
  );
}
