const ACRONYMS = new Set(['HVAC', 'HOA', 'PMI', 'APR', 'PDF', 'URL', 'ID', 'CD', 'LE', 'USD', 'DIY', 'FAQ']);

/** A short fact as people write it: "2026-12-24" is Dec 24, 2026, and a label that arrives in lower case or ALL CAPS starts with a capital. */
export function readable(fact: string): string {
  const dated = fact.replace(/\b(20\d{2}|19\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b(?!T)/g, day =>
    new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z')));
  if (/^[a-z][a-z ]*$/.test(dated)) return dated[0].toUpperCase() + dated.slice(1);
  if (/^[A-Z]{2,}(?:_[A-Z]+)*$/.test(dated) && !ACRONYMS.has(dated)) {
    return dated[0] + dated.slice(1).toLowerCase().replace(/_/g, ' ');
  }
  return dated;
}
