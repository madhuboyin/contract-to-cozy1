// A day and a time at the home, asked for as two fields and kept as one moment (FRD 1.706). Typed as one line of text it took only "2027-03-12T14:30:00Z".
import { z } from 'zod';
import { getAskPropertyTimezone } from '../askExecutionContext';

// A wall-clock date and time in `timeZone` as a UTC instant. Two passes so a DST change between the guess and the
// answer still lands on the right offset.
export function zonedWallClockToUtc(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hours, minutes);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant));
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
    return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - instant;
  };
  const first = wallClock - offsetAt(wallClock);
  return new Date(wallClock - offsetAt(first));
}

const blank = (v: unknown) => (v === '' || v === undefined || v === null ? undefined : v);
export const homeDay = z.union([
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  z.object({ precision: z.literal('EXACT_DATE'), value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().transform((v) => v.value),
]).refine((v) => { const d = new Date(`${v}T00:00:00.000Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; });
export const homeTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const optionalHomeDay = z.preprocess(blank, homeDay.optional());
export const optionalHomeTime = z.preprocess(blank, homeTime.optional());

/** What a day without a time means: a deadline, or the day something is expected, runs to the end of it; something that happened is kept at midday. An appointment has no such default. */
const WITHOUT_TIME = { DEADLINE: '23:59', EXPECTED: '23:59', DONE: '12:00' } as const;
export type DayMeaning = 'APPOINTMENT' | keyof typeof WITHOUT_TIME;

/** A moment as the day and time at the home. */
export function atHome(value: string | null | undefined): { day: string; time: string } | null {
  if (!value) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: getAskPropertyTimezone(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}
export const homeMoment = (day: string, time: string) => zonedWallClockToUtc(day, time, getAskPropertyTimezone()).toISOString();

/** The moment an answer sets, or null when the day is blank or nothing differs from what is recorded. */
export function movedTo(recorded: string | null | undefined, day: unknown, time: unknown, meaning: DayMeaning): string | null {
  if (!day) return null;
  const was = atHome(recorded);
  // These are asked for by their day alone, so the same day is the same answer.
  if ((meaning === 'DONE' || meaning === 'EXPECTED') && was?.day === day) return null;
  const at = String(time ?? (meaning === 'APPOINTMENT' ? '' : WITHOUT_TIME[meaning]));
  return was?.day === day && was.time === at ? null : homeMoment(String(day), at);
}
/** The form's opening answer: what is recorded, without a time nobody gave. */
export function momentSeed(recorded: string | null | undefined, dayKey: string, timeKey?: string) {
  const was = atHome(recorded);
  return was ? { [dayKey]: { precision: 'EXACT_DATE', value: was.day }, ...(timeKey && was.time !== WITHOUT_TIME.DEADLINE ? { [timeKey]: was.time } : {}) } : {};
}
export const dayField = (key: string, label: string, required = false) => ({ key, label, required, inputSchema: { type: 'APPROXIMATE_DATE' as const, allowedPrecisions: ['EXACT_DATE'], allowFuture: true } });
export const timeField = (key: string, label: string, required = false) => ({ key, label, required, helpText: 'The time where the home is.', inputSchema: { type: 'TIME' as const } });
