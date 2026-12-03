// BICC-UX-007: browser-measured Ask interaction timings. These samples contain
// no prompt, property, account, route, or entity data and live only for the
// current tab. They are evidence inputs, not an inferred performance claim.
export const ASK_OPEN_START_MARK = 'ask-cozy:open-start';
export const ASK_INTERACTIVE_MARK = 'ask-cozy:interactive';
export const ASK_OPEN_MEASURE = 'ask-cozy:open-to-interactive';
export const ASK_INTERACTION_SAMPLE_KEY = 'ask-cozy:interaction-samples:v1';
const MAX_SAMPLES = 100;

export interface AskInteractionSample {
  name: typeof ASK_OPEN_MEASURE;
  durationMs: number;
  measuredAt: string;
}

type PerformanceClock = Partial<Pick<Performance, 'mark' | 'measure' | 'getEntriesByName' | 'clearMarks' | 'clearMeasures'>>;

export function beginAskOpenMeasurement(clock: PerformanceClock = performance): void {
  if (!supportsUserTiming(clock)) return;
  clock.clearMarks(ASK_OPEN_START_MARK);
  clock.clearMarks(ASK_INTERACTIVE_MARK);
  clock.clearMeasures(ASK_OPEN_MEASURE);
  clock.mark(ASK_OPEN_START_MARK);
}

export function completeAskOpenMeasurement(
  clock: PerformanceClock = performance,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof sessionStorage === 'undefined' ? null : sessionStorage,
  measuredAt = new Date().toISOString(),
): AskInteractionSample | null {
  if (!supportsUserTiming(clock)) return null;
  if (!clock.getEntriesByName(ASK_OPEN_START_MARK, 'mark').length) return null;
  clock.mark(ASK_INTERACTIVE_MARK);
  clock.measure(ASK_OPEN_MEASURE, ASK_OPEN_START_MARK, ASK_INTERACTIVE_MARK);
  const entry = clock.getEntriesByName(ASK_OPEN_MEASURE, 'measure').at(-1);
  if (!entry || !Number.isFinite(entry.duration) || entry.duration < 0) return null;
  const sample: AskInteractionSample = { name: ASK_OPEN_MEASURE, durationMs: Math.round(entry.duration * 100) / 100, measuredAt };
  if (storage) {
    let existing: AskInteractionSample[] = [];
    try {
      const parsed = JSON.parse(storage.getItem(ASK_INTERACTION_SAMPLE_KEY) ?? '[]');
      if (Array.isArray(parsed)) existing = parsed.filter(isAskInteractionSample);
    } catch { /* A corrupt tab-local report must not affect the workspace. */ }
    try { storage.setItem(ASK_INTERACTION_SAMPLE_KEY, JSON.stringify([...existing, sample].slice(-MAX_SAMPLES))); } catch { /* Storage can be unavailable. */ }
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ask-cozy-interaction-measured', { detail: sample }));
  return sample;
}

function supportsUserTiming(clock: PerformanceClock): clock is Required<PerformanceClock> {
  return typeof clock.mark === 'function' && typeof clock.measure === 'function'
    && typeof clock.getEntriesByName === 'function' && typeof clock.clearMarks === 'function'
    && typeof clock.clearMeasures === 'function';
}

export function readAskInteractionSamples(storage: Pick<Storage, 'getItem'> = sessionStorage): AskInteractionSample[] {
  try {
    const parsed = JSON.parse(storage.getItem(ASK_INTERACTION_SAMPLE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isAskInteractionSample) : [];
  } catch { return []; }
}

function isAskInteractionSample(value: unknown): value is AskInteractionSample {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<AskInteractionSample>;
  return row.name === ASK_OPEN_MEASURE && typeof row.durationMs === 'number' && Number.isFinite(row.durationMs)
    && row.durationMs >= 0 && typeof row.measuredAt === 'string';
}
