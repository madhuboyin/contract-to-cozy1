/** The last day of a date's month. */
const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/**
 * Months later on the calendar, on the same day of the month. A shorter month gives its last day, never a day in the month after it: plain date arithmetic turns
 * January 31 and a month into March 3. `preferredDay` keeps a schedule on the 31st after it has passed through February.
 */
export function addCalendarMonths(base: Date, months: number, preferredDay = base.getUTCDate()): Date {
  const next = new Date(base);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  next.setUTCDate(Math.min(preferredDay, lastDayOf(next.getUTCFullYear(), next.getUTCMonth())));
  return next;
}

/**
 * The day of the month a schedule keeps to. The remembered day counts only while the current date is that day, or the end of a month too short for it; a date
 * someone chose since then stands for itself.
 */
export function scheduleDay(current: Date, remembered: number | null | undefined): number {
  const day = current.getUTCDate();
  return remembered && day === Math.min(remembered, lastDayOf(current.getUTCFullYear(), current.getUTCMonth())) ? remembered : day;
}
