/**
 * What runs after the connection comes back, in order: the account is checked first (AuthProvider starts this only once
 * the session is confirmed), then access to homes, then unsettled operations, and only then is data fetched again.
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

/** `current` stops the rest when the session ended, or another reconnect started, meanwhile. */
export async function runReconnect(current: () => boolean): Promise<void> {
  for (const step of ORDER) {
    if (!current()) return;
    await Promise.all([...(steps.get(step) ?? [])].map(async run => { try { await run(); } catch { /* the next step still runs */ } }));
  }
}
