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

export function commandBody(command: HomeActionCommand, windowEnd: string | null | undefined, now = Date.now()): HomeActionCommandInput {
  return {
    command,
    nextTriggerAt: command === 'ACKNOWLEDGE' ? null : reminderAt(windowEnd, now),
    // HomeActionCommandSchema refuses DEFER without it; the web Home surface (UnifiedHomeSurface) sends the same.
    consequenceAcknowledged: command === 'DEFER',
  };
}

export async function runHomeActionCommand(api: Endpoints['homeActions'], propertyId: string, actionId: string, command: HomeActionCommand, windowEnd: string | null | undefined): Promise<CommandOutcome> {
  try {
    await api.command(propertyId, actionId, commandBody(command, windowEnd));
    return { kind: command === 'ACKNOWLEDGE' ? 'acknowledged' : 'reminder' };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'gone', message: 'This is no longer on your list.' };
    const uncertain = error instanceof ApiError && (error.isNetwork || (typeof error.status === 'number' && error.status >= 500));
    return { kind: 'failed', message: uncertain ? 'We couldn’t confirm that. Check your connection and try again.' : 'Unable to update this action. Try again.' };
  }
}
