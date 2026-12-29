/**
 * What runs after the connection comes back, in order, once the session is confirmed: access to homes, then unsettled
 * operations, and only then is sending allowed and data fetched again.
 */
export type ResumeStep = 'homes' | 'operations' | 'data';
const ORDER: ResumeStep[] = ['homes', 'operations', 'data'];
const steps = new Map<ResumeStep, Set<() => void | Promise<void>>>();

export function onReconnect(step: ResumeStep, run: () => void | Promise<void>): () => void {
  const set = steps.get(step) ?? new Set();
  steps.set(step, set);
  set.add(run);
  return () => { set.delete(run); };
}

/**
 * False when access to homes could not be confirmed: nothing after it ran, and it has to be tried again. An operation
 * that could not be looked up does not stop the rest, because it stays held by `useRecoveryNotices`.
 * `current` stops the rest when the session ended, or another reconnect started, meanwhile.
 */
export async function runReconnect(current: () => boolean): Promise<boolean> {
  for (const step of ORDER) {
    if (!current()) return true;
    const results = await Promise.allSettled([...(steps.get(step) ?? [])].map(async run => run()));
    if (step === 'homes' && results.some(r => r.status === 'rejected')) return false;
  }
  return true;
}
