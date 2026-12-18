/** Calendar-only Ask dates are stored at UTC midnight and must not shift with the browser timezone. */
export function formatAskDateOnly(value: string | Date | null | undefined, locale?: string): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, { timeZone: 'UTC' });
}

/**
 * An evidence or observation date ("oldest fact", "latest", evidence ranges). A calendar-only value (stored at UTC midnight) is read in UTC so it
 * never shifts a day; a real timestamp is read in the browser's own time zone. Production re-run 2026-12-17: an observation at 9 pm EST on Dec 17
 * read "Dec 18, 2026", a day ahead of the homeowner's date, because every value was formatted in UTC.
 */
export function formatAskObservedDate(
  value: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
  locale = 'en-US',
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const calendarOnly = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  return date.toLocaleDateString(locale, calendarOnly ? { ...options, timeZone: 'UTC' } : options);
}
