// What the break-even service says about its inputs, in the homeowner's words and sorted by what they can do about it. The service writes these
// for the website and its own records, so they are put into plain words here and nowhere else.
const PLAIN: Array<[RegExp, string]> = [
  [/^Canonical financing profile is partial\b.*/i, 'Some mortgage details are missing, so the mortgage isn’t counted.'],
  [/^No canonical financing profile found\b.*/i, 'No mortgage details are on file, so the mortgage isn’t counted.'],
  [/^Input assumptions were hydrated\b.*/i, 'This uses the assumptions you saved earlier.'],
  [/^Savings realization context applied \((~\$[\d,]+)\/yr\)\.?$/i, 'Savings you’ve already made are counted ($1 a year).'],
  [/^Appreciation rate derived from .*? repeat-sale index: (.+?) \(as of (.+?)\)\.?$/i, 'Home value growth comes from local sale prices: $1 (as of $2).'],
  [/^Local home-price history was not sufficient\b.*|^Home-price history is temporarily unavailable\b.*/i, 'Local sale prices weren’t available, so home value growth is assumed to be 3.5% a year.'],
];
export const plainNote = (note: string): string => {
  for (const [pattern, words] of PLAIN) if (pattern.test(note.trim())) return note.trim().replace(pattern, words);
  return note.trim();
};
/** Something the homeowner could add for a closer answer. */
const IS_MISSING = /^(?:some mortgage details are missing|no mortgage details are on file|no appraisal is on record|no usable mortgage interest rate|local sale prices weren’t available)|\bis unavailable\b|\bfallback\b/i;

export function breakEvenNotes(notes: readonly string[]): { missing: string[]; worked: string[] } {
  const said = [...new Set(notes.filter((note) => note.trim()).map(plainNote))];
  return { missing: said.filter((note) => IS_MISSING.test(note)), worked: said.filter((note) => !IS_MISSING.test(note)) };
}

const NEXT: Record<string, { title: string; body: string }> = {
  'Add mortgage details for debt-aware modeling': { title: 'Add your mortgage', body: 'It isn’t counted yet. With it, this includes the interest you pay and the loan you pay down.' },
  'Plan capital events after break-even': { title: 'Plan for bigger repairs', body: 'With break-even in view, the next thing to plan is what will need replacing.' },
  'Compare Sell / Hold / Rent outcomes': { title: 'Compare selling, keeping and renting out', body: 'Break-even is further off than this, so it is worth comparing your other options.' },
};
export const plainNextStep = (label: string, reason: string) => NEXT[label] ?? { title: label, body: reason };
