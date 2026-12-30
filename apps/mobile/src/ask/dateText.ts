/**
 * A typed date on the phone's number pad: the dashes of YYYY-MM-DD (or YYYY-MM) appear as the digits are entered, and
 * deleting is left alone. Text with anything else in it (a pasted date) is kept as it is for the field's own check.
 */
export function typeDate(previous: string, next: string, digits: 4 | 6 | 8 = 8): string {
  if (next.length < previous.length || !/^[\d-]*$/.test(next)) return next;
  const d = next.replace(/-/g, '').slice(0, digits);
  return [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)].filter(Boolean).join('-');
}
