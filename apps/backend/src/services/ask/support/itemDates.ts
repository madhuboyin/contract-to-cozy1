// An item's purchase and install dates at the precision the homeowner knows: a day, a month, a year or a range. The text form is the
// record editor's (`MONTH|2021-05`); the stored form is a day plus the item's own precision columns. Leaf module.
import { approxDateError, approxDateParts } from '../recordEditor/recordEditor.contract';

export type ItemDateField = 'purchasedOn' | 'installedOn';
export const isItemDateField = (field: string): field is ItemDateField => field === 'purchasedOn' || field === 'installedOn';
/** Text that says how exactly the date is known. A plain day carries no precision. */
export const isItemDateText = (value: unknown): value is string => typeof value === 'string' && value.includes('|');

const dayOf = (value: unknown): string => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

/** The recorded date as the editor holds it; '' when none is recorded. */
export function itemDateText(item: Record<string, unknown>, field: ItemDateField): string {
  const day = dayOf(item[field]);
  if (!day) return '';
  const precision = item[`${field}Precision`];
  const end = dayOf(item[`${field}RangeEnd`]);
  if (precision === 'YEAR') return `YEAR|${day.slice(0, 4)}`;
  if (precision === 'MONTH') return `MONTH|${day.slice(0, 7)}`;
  return precision === 'RANGE' && end ? `RANGE|${day}|${end}` : `EXACT_DATE|${day}`;
}

/** An answered form date (`{ precision, value, rangeEnd }`) as text; '' when nothing usable was given. */
export function itemDateFromAnswer(raw: unknown): string {
  if (typeof raw === 'string') return raw ? (isItemDateText(raw) ? raw : `EXACT_DATE|${raw}`) : '';
  const { precision, value, rangeEnd } = (raw && typeof raw === 'object' ? raw : {}) as { precision?: string; value?: string; rangeEnd?: string };
  if (!value || !precision || precision === 'UNKNOWN') return '';
  return precision === 'RANGE' ? `RANGE|${value}|${rangeEnd ?? ''}` : `${precision}|${value}`;
}

export function itemDateAnswer(text: string | null | undefined): { precision: string; value: string; rangeEnd?: string } | null {
  if (!text) return null;
  if (!isItemDateText(text)) return { precision: 'EXACT_DATE', value: text };
  const [precision, value, rangeEnd] = approxDateParts(text);
  return { precision, value, ...(rangeEnd ? { rangeEnd } : {}) };
}

/** A reason the date can't be used, or null. Nobody has bought or installed something in the future. */
export function itemDateError(text: string, now: Date = new Date()): string | null {
  const problem = approxDateError(text);
  if (problem) return problem;
  const [precision, value, end] = approxDateParts(text);
  // A day of leeway: it can already be tomorrow where the home is.
  const today = new Date(now.getTime() + 86_400_000).toISOString().slice(0, precision === 'YEAR' ? 4 : precision === 'MONTH' ? 7 : 10);
  return (end || value) > today ? 'Enter a date that isn’t in the future.' : null;
}

/** What is written for a date: the first day it could be, and how exactly it is known. */
export function itemDatePatch(field: ItemDateField, text: string | null): Record<string, unknown> {
  if (!text) return { [field]: null, [`${field}Precision`]: null, [`${field}RangeEnd`]: null };
  const [precision, value, end] = approxDateParts(isItemDateText(text) ? text : `EXACT_DATE|${text}`);
  const first = precision === 'YEAR' ? `${value}-01-01` : precision === 'MONTH' ? `${value}-01` : value;
  return { [field]: first, [`${field}Precision`]: precision, [`${field}RangeEnd`]: precision === 'RANGE' ? new Date(`${end}T00:00:00.000Z`) : null };
}

const words = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00.000Z`));

/** "May 14, 2021", "May 2021", "2021" or "Jun 1, 2021 to Aug 31, 2021". */
export function itemDateWords(text: string | null | undefined): string {
  if (!text) return 'Not recorded';
  const [precision, value, end] = approxDateParts(isItemDateText(text) ? text : `EXACT_DATE|${text}`);
  if (precision === 'YEAR') return value;
  if (precision === 'MONTH') return words(`${value}-01`, { month: 'short', year: 'numeric' });
  const day = (date: string) => words(date, { month: 'short', day: 'numeric', year: 'numeric' });
  return precision === 'RANGE' ? `${day(value)} to ${day(end)}` : day(value);
}
