import { dateWords } from '../ui/DateField';
import type { Values } from './capture';

const STEP: Record<string, { days?: number; months?: number }> = {
  DAILY: { days: 1 }, WEEKLY: { days: 7 }, MONTHLY: { months: 1 }, QUARTERLY: { months: 3 }, SEMI_ANNUALLY: { months: 6 }, ANNUALLY: { months: 12 },
};

/** Months later on the same day, or on the last day of a month too short for it. */
function monthsLater(from: Date, months: number): Date {
  const year = from.getUTCFullYear(); const month = from.getUTCMonth() + months;
  return new Date(Date.UTC(year, month, Math.min(from.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())));
}

/** The dates after the first, counted the way the server counts the next one when a task is done on time. */
export function laterDates(first: string, frequency: string, count = 3): string[] {
  const step = STEP[frequency];
  const day = new Date(`${first}T00:00:00Z`);
  if (!step || !/^\d{4}-\d{2}-\d{2}$/.test(first) || Number.isNaN(day.getTime())) return [];
  return Array.from({ length: count }, (_, i) => {
    // Each is counted from the first, so one short month does not move the ones after it.
    const at = step.days ? new Date(day.getTime() + step.days * (i + 1) * 86_400_000) : monthsLater(day, step.months! * (i + 1));
    return at.toISOString().slice(0, 10);
  });
}

/** What a repeating task's answers add up to so far. Null when it does not repeat, or how often is still open. */
export function repeatsLine(values: Values): string | null {
  if (values.isRecurring !== true || typeof values.frequency !== 'string') return null;
  const due = values.nextDueDate && typeof values.nextDueDate === 'object' ? (values.nextDueDate as { value?: string }).value : undefined;
  if (!due) return 'Choose a due date to see when it comes around again.';
  const dates = laterDates(due, values.frequency);
  return dates.length ? `Then ${dates.map(d => dateWords(d)).join(' · ')}` : null;
}
