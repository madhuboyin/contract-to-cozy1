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
