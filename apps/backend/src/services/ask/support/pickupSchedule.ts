// The household's own trash and recycling days (FRD 1.679). Most towns publish no feed Cozy can read, so the person enters the days once and the answer works out
// the next ones. Pure, apart from reading and writing the one field. Nothing is guessed: a week that alternates is counted from a pickup date the person gave.
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';

export const PICKUP_SCHEDULE_CAPTURE_KEY = 'PICKUP_SCHEDULE_INPUTS';
const DAYS = [['SUN', 'Sunday'], ['MON', 'Monday'], ['TUE', 'Tuesday'], ['WED', 'Wednesday'], ['THU', 'Thursday'], ['FRI', 'Friday'], ['SAT', 'Saturday']] as const;
type Day = (typeof DAYS)[number][0];
/** `recyclingFrom`: a pickup date, from which every other week is counted. */
export interface PickupSchedule { trashDay: Day | null; recycling: 'NONE' | 'WEEKLY' | 'EVERY_OTHER'; recyclingDay: Day | null; recyclingFrom: string | null }

const isDay = (value: unknown): value is Day => DAYS.some(([key]) => key === value);
const dayName = (day: Day) => DAYS.find(([key]) => key === day)![1];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const isDate = (value: unknown): value is string => typeof value === 'string' && DATE.test(value) && !Number.isNaN(at(value).getTime()) && at(value).toISOString().slice(0, 10) === value;

/** The form's answers, or what is wrong with them. */
export function parsePickupAnswer(answer: unknown): { schedule: PickupSchedule } | { error: string } {
  const form = (answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}) as Record<string, unknown>;
  if (form.trashDay !== 'NONE' && !isDay(form.trashDay)) return { error: 'Choose your trash day.' };
  const trashDay = form.trashDay === 'NONE' ? null : form.trashDay as Day;
  if (form.recycling === 'NONE') return { schedule: { trashDay, recycling: 'NONE', recyclingDay: null, recyclingFrom: null } };
  if (form.recycling === 'WEEKLY') return isDay(form.recyclingDay) ? { schedule: { trashDay, recycling: 'WEEKLY', recyclingDay: form.recyclingDay, recyclingFrom: null } } : { error: 'Choose your recycling day.' };
  if (form.recycling !== 'EVERY_OTHER') return { error: 'Choose how often recycling is picked up.' };
  const from = form.recyclingFrom && typeof form.recyclingFrom === 'object' ? (form.recyclingFrom as { value?: unknown }).value : form.recyclingFrom;
  return isDate(from) ? { schedule: { trashDay, recycling: 'EVERY_OTHER', recyclingDay: DAYS[at(from).getUTCDay()][0], recyclingFrom: from } } : { error: 'Enter a date recycling is picked up.' };
}

/** What is stored, checked as it was when it was saved. Null when there is no schedule. */
export function readPickup(stored: unknown): PickupSchedule | null {
  const parsed = parsePickupAnswer(stored && typeof stored === 'object' ? { ...stored, trashDay: (stored as PickupSchedule).trashDay ?? 'NONE' } : null);
  return 'schedule' in parsed && (parsed.schedule.trashDay || parsed.schedule.recycling !== 'NONE') ? parsed.schedule : null;
}

const nextOn = (day: Day, today: string) => new Date(at(today).getTime() + ((DAYS.findIndex(([key]) => key === day) - at(today).getUTCDay() + 7) % 7) * DAY_MS);
/** Each pickup in the schedule, how often it comes and when it comes next, soonest first. `today` is the home's own calendar day. */
export function pickupRows(schedule: PickupSchedule, today: string): Array<{ kind: 'TRASH' | 'RECYCLING'; label: string; every: string; next: string; nextLabel: string }> {
  const said = (date: Date) => {
    const away = Math.round((date.getTime() - at(today).getTime()) / DAY_MS);
    return away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  };
  const row = (kind: 'TRASH' | 'RECYCLING', label: string, every: string, date: Date) => ({ kind, label, every, next: date.toISOString().slice(0, 10), nextLabel: said(date) });
  const rows = [];
  if (schedule.trashDay) rows.push(row('TRASH', 'Trash', `Every ${dayName(schedule.trashDay)}`, nextOn(schedule.trashDay, today)));
  if (schedule.recycling === 'WEEKLY' && schedule.recyclingDay) rows.push(row('RECYCLING', 'Recycling', `Every ${dayName(schedule.recyclingDay)}`, nextOn(schedule.recyclingDay, today)));
  if (schedule.recycling === 'EVERY_OTHER' && schedule.recyclingFrom && schedule.recyclingDay) {
    const past = Math.round((at(today).getTime() - at(schedule.recyclingFrom).getTime()) / DAY_MS);
    rows.push(row('RECYCLING', 'Recycling', `Every other ${dayName(schedule.recyclingDay)}`, new Date(at(today).getTime() + ((14 - (((past % 14) + 14) % 14)) % 14) * DAY_MS)));
  }
  return rows.sort((a, b) => a.next.localeCompare(b.next));
}

/** The calendar day it is at the home. */
export function homeDay(timeZone: string, now = new Date()): string {
  const day = (zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  try { return day(timeZone || 'UTC'); } catch { return day('UTC'); }
}

export const pickupVersion = (schedule: PickupSchedule | null) => createHash('sha256').update(`pickup:${JSON.stringify(schedule)}`).digest('hex');
export async function loadPickup(propertyId: string): Promise<PickupSchedule | null> {
  return readPickup((await prisma.property.findUnique({ where: { id: propertyId }, select: { pickupSchedule: true } }))?.pickupSchedule);
}
export async function savePickup(propertyId: string, schedule: PickupSchedule): Promise<void> {
  await prisma.property.update({ where: { id: propertyId }, data: { pickupSchedule: readPickup(schedule) ? schedule as unknown as Prisma.InputJsonObject : Prisma.DbNull } });
}

export function pickupCapture(current: PickupSchedule | null, entered: PickupSchedule | null = current): AskCaptureRequest {
  const days = DAYS.slice(1).concat(DAYS.slice(0, 1)).map(([value, label]) => ({ value, label }));
  return {
    requirementId: 'pickup-schedule', captureKey: PICKUP_SCHEDULE_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
    title: 'Pickup days', question: 'When are your trash and recycling picked up?', helpText: 'Your town’s website or a bill lists them. Nothing is saved until you confirm.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'trashDay', label: 'Trash day', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [...days, { value: 'NONE', label: 'No trash pickup' }] } },
      { key: 'recycling', label: 'Recycling', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [{ value: 'WEEKLY', label: 'Every week' }, { value: 'EVERY_OTHER', label: 'Every other week' }, { value: 'NONE', label: 'No recycling pickup' }] } },
      { key: 'recyclingDay', label: 'Recycling day', required: true, inputSchema: { type: 'SINGLE_SELECT', options: days }, when: { fieldKey: 'recycling', operator: 'EQUALS', value: 'WEEKLY' } },
      { key: 'recyclingFrom', label: 'A recycling pickup date', helpText: 'The next one is easiest. Every other week is counted from it.', required: true, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: ['EXACT_DATE'], allowFuture: true }, when: { fieldKey: 'recycling', operator: 'EQUALS', value: 'EVERY_OTHER' } },
    ] } as unknown as AskCaptureRequest['inputSchema'],
    currentAnswer: entered ? {
      trashDay: entered.trashDay ?? 'NONE', recycling: entered.recycling, ...(entered.recycling === 'WEEKLY' ? { recyclingDay: entered.recyclingDay } : {}),
      ...(entered.recyclingFrom ? { recyclingFrom: { precision: 'EXACT_DATE', value: entered.recyclingFrom } } : {}),
    } : {},
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: 'Saved to your home, where everyone in your household can see it', confirmationText: null, expectedContextVersion: pickupVersion(current),
  };
}
