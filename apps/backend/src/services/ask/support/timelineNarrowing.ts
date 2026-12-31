// "Show my home timeline for 2015", "What repairs were done since 2020?": the years and the one kind of event a timeline question names. Leaf module.
export interface TimelineNarrowing { fromYear: number | null; toYear: number | null; type: string | null }

const KINDS: ReadonlyArray<{ type: string; pattern: RegExp; one: string; many: string }> = [
  { type: 'REPAIR', pattern: /\brepairs?\b/i, one: 'repair', many: 'repairs' },
  { type: 'MAINTENANCE', pattern: /\bmaintenance\b/i, one: 'maintenance event', many: 'maintenance events' },
  { type: 'PURCHASE', pattern: /\bpurchases?\b/i, one: 'purchase', many: 'purchases' },
  { type: 'INSPECTION', pattern: /\binspections?\b/i, one: 'inspection', many: 'inspections' },
  { type: 'CLAIM', pattern: /\bclaims?\b/i, one: 'claim', many: 'claims' },
  { type: 'IMPROVEMENT', pattern: /\bimprovements?\b/i, one: 'improvement', many: 'improvements' },
];
const YEAR = /\b(?:19|20)\d{2}\b/g;

/** Null when nothing is named. A title in quotes names an event, not a year or a kind; two kinds narrow to neither. */
export function timelineNarrowing(message: string | null | undefined): TimelineNarrowing | null {
  const text = (message ?? '').replace(/[“"][^”"]*[”"]/g, ' ');
  const years = [...text.matchAll(YEAR)].map((match) => ({ year: Number(match[0]), before: text.slice(0, match.index).toLowerCase() }));
  const kinds = KINDS.filter((kind) => kind.pattern.test(text));
  let fromYear: number | null = null;
  let toYear: number | null = null;
  if (years.length === 1) {
    const [{ year, before }] = years;
    if (/\bsince\s+(?:the\s+)?$/.test(before)) fromYear = year;
    else if (/\bafter\s+$/.test(before)) fromYear = year + 1;
    else if (/\bbefore\s+$/.test(before)) toYear = year - 1;
    else { fromYear = year; toYear = year; }
  } else if (years.length > 1) {
    fromYear = Math.min(...years.map((entry) => entry.year));
    toYear = Math.max(...years.map((entry) => entry.year));
  }
  const type = kinds.length === 1 ? kinds[0].type : null;
  return fromYear !== null || toYear !== null || type ? { fromYear, toYear, type } : null;
}

/** "3 repairs", "1 event". */
export function timelineCount(count: number, narrowing: TimelineNarrowing | null): string {
  const kind = KINDS.find((entry) => entry.type === narrowing?.type);
  return `${count} ${count === 1 ? kind?.one ?? 'event' : kind?.many ?? 'events'}`;
}

/** " in 2015", " since 2020", " before 2010", " from 2015 to 2018", or nothing. */
export function timelineYears(narrowing: TimelineNarrowing | null): string {
  if (!narrowing) return '';
  const { fromYear, toYear } = narrowing;
  if (fromYear !== null && toYear !== null) return fromYear === toYear ? ` in ${fromYear}` : ` from ${fromYear} to ${toYear}`;
  return fromYear !== null ? ` since ${fromYear}` : toYear !== null ? ` before ${toYear + 1}` : '';
}
