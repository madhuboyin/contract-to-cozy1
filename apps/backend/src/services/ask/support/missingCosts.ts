// What an answer built on yearly ownership costs says when some of those costs are not on file: which ones, in a sentence, never by implication.

const inSentence = (label: string) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));

/** "property tax, HOA dues and utilities"; empty when nothing is missing. */
export function missingCostNames(missing: readonly string[] | undefined): string {
  const names = (missing ?? []).map(inSentence);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
