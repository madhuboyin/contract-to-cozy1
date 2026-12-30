/** A short fact as people write it: "2026-12-24" is Dec 24, 2026, and a label that arrives in lower case starts with a capital. */
export function readable(fact: string): string {
  const dated = fact.replace(/\b(20\d{2}|19\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b(?!T)/g, day =>
    new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z')));
  return /^[a-z][a-z ]*$/.test(dated) ? dated[0].toUpperCase() + dated.slice(1) : dated;
}
