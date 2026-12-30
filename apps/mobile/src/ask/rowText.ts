// Words the server sends, made readable on a phone. Nothing here changes what they say.

/** A file kept as its own name ("manual_washer.pdf") reads as words; anything already worded is left alone. */
export function displayTitle(raw: string): string {
  if (/\s/.test(raw.trim()) || !/_|\.[a-z0-9]{2,5}$/i.test(raw)) return raw;
  return fileWords(raw);
}

export function fileWords(raw: string): string {
  const cleaned = raw.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : raw;
}

const ABBREVIATION = /(?:\b(?:e\.g|i\.e|approx|est|vs|no|mr|mrs|dr|st|ave|inc|co)|\b[A-Z])\.$/i;

/** A paragraph as its sentences, so instructions can be read one at a time. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const part of text.trim().split(/(?<=[.!?])\s+(?=[A-Z“"])/)) {
    if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ' ' + part;
    else if (part) out.push(part);
  }
  return out;
}

export interface Point { mark: string | null; text: string }

/** "1. Turn it off" is step 1; "• Turn it off" is a point. */
export function point(line: string): Point {
  const numbered = /^\s*(\d{1,2})[.)]\s+(.+)$/s.exec(line);
  if (numbered) return { mark: numbered[1], text: numbered[2] };
  return { mark: null, text: line.replace(/^\s*[•–-]\s+/, '') };
}

/** A body that is written as a list, as its points; null when it is ordinary prose. */
export function listed(body: string): { lead: string[]; points: Point[] } | null {
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
  const isPoint = (l: string) => /^(?:\d{1,2}[.)]|[•–-])\s+\S/.test(l);
  const first = lines.findIndex(isPoint);
  if (first < 0 || lines.filter(isPoint).length < 2 || !lines.slice(first).every(isPoint)) return null;
  return { lead: lines.slice(0, first), points: lines.slice(first).map(point) };
}

/** `body` without its opening words when they are the headline over it again. */
export function withoutLead(body: string | null | undefined, headline: string): string | null {
  const text = body?.trim();
  if (!text) return null;
  const lead = headline.trim().replace(/[.!?]+$/, '');
  if (!lead || !text.toLowerCase().startsWith(lead.toLowerCase())) return text;
  const rest = text.slice(lead.length);
  if (!rest || /^[.!?]+$/.test(rest.trim())) return null;
  // Only a whole sentence said again goes: "You have 7" is not a repeat of "You have 7 appliances".
  return /^[.!?]\s/.test(rest) ? rest.replace(/^[.!?]\s+/, '') : text;
}

const ORDER = /(?: first$|^as recorded$|^a to z$|^by |^soonest )/i;

/** The server's chips hold ways to narrow a list and ways to order it; a phone shows those apart. */
export function splitChips<F extends { label: string }>(filters: F[]): { narrow: F[]; order: F[] } {
  const order = filters.filter(f => ORDER.test(f.label));
  return order.length > 1 ? { narrow: filters.filter(f => !order.includes(f)), order } : { narrow: filters, order: [] };
}

/** A section of label and value pairs ("Balance", "$312,000"), which reads as figures and not as records. */
export function isFacts(items: Array<{ description?: string | null; meta: string[]; status?: string | null; actions?: unknown[]; warnings?: string[] }>): boolean {
  if (items.length < 2) return false;
  const plain = items.every(i => !!i.description && i.description.length <= 34 && !i.status && !i.actions?.length && !i.warnings?.length);
  return plain && items.filter(i => /\d/.test(i.description!)).length * 2 >= items.length;
}
