import type { Destination } from './destination';

/**
 * The one place a tap or link waits until Ask can open it: after launch, unlock, sign-in and MFA. Memory only. The latest
 * one wins. Signing out by choice clears it; a session found expired at launch does not, so the person still gets where
 * they were going after signing in (the server checks access under whichever account that is).
 */
export interface Waiting { id: number; destination: Destination }

/** The same link delivered twice in a row by the system is one link. */
const REPEAT_MS = 2_000;

let waiting: Waiting | null = null;
let nextId = 1;
let last: { key: string; at: number } | null = null;
const taps = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };

const put = (destination: Destination) => { waiting = { id: nextId++, destination }; changed(); };

export const pendingDestination = {
  /** A notification tap. Launch and the live listener can both report it; `tapId` makes it count once. */
  tap(tapId: string, destination: Destination) {
    if (taps.has(tapId)) return;
    taps.add(tapId);
    put(destination);
  },
  link(destination: Destination) {
    const key = JSON.stringify(destination);
    const now = Date.now();
    const repeat = last?.key === key && now - last.at < REPEAT_MS;
    last = { key, at: now };
    if (!repeat) put(destination);
  },
  current: () => waiting,
  /** Done with this one. A newer one that arrived meanwhile stays. */
  finish(id: number) {
    if (waiting?.id !== id) return;
    waiting = null;
    changed();
  },
  clear() {
    last = null;
    if (!waiting) return;
    waiting = null;
    changed();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
