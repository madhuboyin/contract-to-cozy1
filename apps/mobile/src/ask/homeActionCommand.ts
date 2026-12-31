import { ApiError } from '../api/errors';
import type { Endpoints, HomeActionCommandInput } from '../api/endpoints';

/**
 * Acknowledge or remind later on a ranked home action (web PriorityListBlock → POST …/home-actions/:id/commands).
 * This route is outside the recovery ledger, so nothing is sent again on its own: the person's next tap is the retry.
 */
export type HomeActionCommand = 'ACKNOWLEDGE' | 'DEFER' | 'SNOOZE';
export type CommandOutcome = { kind: 'acknowledged' | 'reminder' } | { kind: 'gone' | 'failed'; message: string };

const HOUR = 60 * 60 * 1000;

/** Reminders are only offered while the action's window has more than two hours left (web rule). */
export function offersCommand(command: HomeActionCommand, windowEnd: string | null | undefined, now = Date.now()): boolean {
  const end = windowEnd ? Date.parse(windowEnd) : Number.NaN;
  return command === 'ACKNOWLEDGE' || Number.isNaN(end) || end > now + 2 * HOUR;
}

/** Tomorrow, or an hour before the window closes if that is sooner; never less than an hour away (web rule). */
export function reminderAt(windowEnd: string | null | undefined, now = Date.now()): string {
  const end = windowEnd ? Date.parse(windowEnd) : Number.NaN;
  const tomorrow = now + 24 * HOUR;
  return new Date(Math.max(now + HOUR, Number.isNaN(end) ? tomorrow : Math.min(tomorrow, end - HOUR))).toISOString();
}

const MORNING = 9;
const DAYS_AHEAD = 365;
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Nine in the morning, `by` days from now, where the person is. */
const morning = (now: number, by: number) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + by, MORNING); };
/** Nine in the morning of a chosen "YYYY-MM-DD". */
export const morningOf = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, MORNING).toISOString(); };

export interface ReminderChoices { quick: Array<{ label: string; at: string }>; /** The days a reminder can be set for; null when none is left. */ days: { min: string; max: string } | null }

/** The times to offer: only those at least an hour before the action's window closes. */
export function reminderChoices(windowEnd: string | null | undefined, now = Date.now()): ReminderChoices {
  const end = windowEnd ? Date.parse(windowEnd) : Number.NaN;
  const last = Number.isNaN(end) ? Infinity : end - HOUR;
  const first = Date.parse(reminderAt(windowEnd, now));
  const quick = [{ label: now + 24 * HOUR <= last ? 'Tomorrow' : reminderWords(new Date(first).toISOString(), now).replace(/^./, c => c.toUpperCase()), at: new Date(first).toISOString() }];
  const day = new Date(now).getDay();
  // From Friday on, this weekend is tomorrow or already here.
  const soon = day >= 1 && day <= 4;
  const saturday = morning(now, soon ? 6 - day : day === 0 ? 6 : 13 - day);
  if (saturday.getTime() <= last) quick.push({ label: soon ? 'This weekend' : 'Next weekend', at: saturday.toISOString() });
  let latest = DAYS_AHEAD - 1;
  if (last !== Infinity) {
    latest = Math.min(latest, Math.floor((last - now) / (24 * HOUR)) + 1);
    while (latest > 0 && morning(now, latest).getTime() > last) latest -= 1;
  }
  return { quick, days: latest >= 1 ? { min: dayKey(morning(now, 1)), max: dayKey(morning(now, latest)) } : null };
}

/** When a reminder comes, as people say it: "tomorrow at 4:10 PM". */
export function reminderWords(at: string, now = Date.now()): string {
  const when = new Date(at);
  const day = (time: number) => new Date(time).toDateString();
  const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (day(when.getTime()) === day(now)) return `today at ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (day(when.getTime()) === tomorrow.toDateString()) return `tomorrow at ${time}`;
  return `${when.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })} at ${time}`;
}

/** `at`: the time the person was shown, so what is sent is what they read. */
export function commandBody(command: HomeActionCommand, windowEnd: string | null | undefined, now = Date.now(), at?: string): HomeActionCommandInput {
  return {
    command,
    nextTriggerAt: command === 'ACKNOWLEDGE' ? null : at ?? reminderAt(windowEnd, now),
    // HomeActionCommandSchema refuses DEFER without it; the web Home surface (UnifiedHomeSurface) sends the same.
    consequenceAcknowledged: command === 'DEFER',
  };
}

export async function runHomeActionCommand(api: Endpoints['homeActions'], propertyId: string, actionId: string, command: HomeActionCommand, windowEnd: string | null | undefined, at?: string): Promise<CommandOutcome> {
  try {
    await api.command(propertyId, actionId, commandBody(command, windowEnd, Date.now(), at));
    return { kind: command === 'ACKNOWLEDGE' ? 'acknowledged' : 'reminder' };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'gone', message: 'This is no longer on your list.' };
    const uncertain = error instanceof ApiError && (error.isNetwork || (typeof error.status === 'number' && error.status >= 500));
    return { kind: 'failed', message: uncertain ? 'We couldn’t confirm that. Check your connection and try again.' : 'Unable to update this action. Try again.' };
  }
}
