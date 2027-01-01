import { getAskPropertyTimezone } from './askExecutionContext';
import { REGISTERED_PRESENTATION_TOKEN_LABELS } from './semantic/containment/presentationHumanizer';

// Small display formatters shared by the Ask handlers. Moved out of askOrchestrator.service.ts (FRD v1.97) so a handler
// in its own file does not need to import the orchestrator.

/** A date as "Sep 24, 2026" in the property's time zone; null when there is no date. */
/**
 * Due dates are stored as UTC-midnight calendar dates (that is how the date
 * picker saves them). Rendering one in a western property timezone shows the
 * previous day, so an exact UTC-midnight instant is formatted as the calendar
 * date it represents; any other instant is formatted in the property timezone.
 */
export function calendarAwareTimeZone(value: Date, timeZone: string): string {
  return value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0 ? 'UTC' : timeZone;
}

/** The calendar day a moment falls on in a time zone, as YYYY-MM-DD. */
export function calendarDay(value: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(value);
}

export function humanDate(value: Date | null | undefined): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: calendarAwareTimeZone(value, getAskPropertyTimezone()) }).format(value);
}

/** Whole dollars, for example "$12,000". */
/** For a headline built on estimates: "about $473,000". Exact figures stay in the details. */
export const roundMoney = (value: number): string => {
  const step = Math.abs(value) >= 10_000 ? 1_000 : 100;
  return money(Math.round(value / step) * step);
};
export const aboutMoney = (value: number): string => `about ${roundMoney(value)}`;
export function money(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
}

/** An amount as it was entered: "$1,200", or "$1,199.50" when it has cents. */
export function exactMoney(value: number): string {
  const digits = Number.isInteger(value) ? 0 : 2;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** The policy number as an answer shows it: enough to recognise, never the whole number. */
export const maskedPolicyNumber = (value: string): string => (value.length <= 4 ? '••••' : `ending ${value.slice(-4)}`);

/** An internal code as words, for example "REPLACE_SOON" as "replace soon". */
export const readableCode = (value: string | null | undefined) => {
  if (!value) return '';
  const registered = REGISTERED_PRESENTATION_TOKEN_LABELS[value.trim()];
  if (registered) return registered.toLowerCase();
  return value.toLowerCase().replace(/_/g, ' ');
};

/** An internal code as capitalised words, for example "REPLACE_SOON" as "Replace Soon". */
export const titleCase = (value: string) => readableCode(value).replace(/\b\w/g, (c) => c.toUpperCase());

const DISPLAY_TOKEN_LABELS: Record<string, string> = {
  ac: 'AC', co: 'CO', diy: 'DIY', hoa: 'HOA', hvac: 'HVAC', usd: 'USD',
};

/**
 * A human-facing fallback for enum values that do not have a domain-specific
 * label map. Known acronyms stay intact and compound service categories read
 * naturally instead of exposing database-token formatting.
 */
export function enumLabel(value: string | null | undefined): string {
  if (!value) return '';
  const registered = REGISTERED_PRESENTATION_TOKEN_LABELS[value.trim()];
  if (registered) {
    return registered
      .split(' ')
      .filter(Boolean)
      .map((word) => DISPLAY_TOKEN_LABELS[word.toLowerCase()] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
      .join(' ');
  }
  const words = readableCode(value).split(' ').filter(Boolean);
  return words.map((word) => DISPLAY_TOKEN_LABELS[word] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(' ');
}
