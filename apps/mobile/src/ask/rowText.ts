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

/** As many whole sentences as fit in `max`, so a row ends where a thought does; the first one is kept however long it is. */
export function wholeSentences(text: string, max: number): string {
  const [first, ...rest] = sentences(text);
  let kept = first ?? text;
  for (const next of rest) { if (`${kept} ${next}`.length > max) break; kept += ` ${next}`; }
  return kept;
}

/** As many whole facts as fit in `max`; always one. */
export function wholeFacts(facts: string[], max: number): string[] {
  let length = 0;
  return facts.filter((fact, i) => { length += fact.length + (i ? 3 : 0); return i === 0 || length <= max; });
}

/** "6000" is read as "6,000" once it is no longer being typed. Anything that isn't a plain number is left as it is. */
export const grouped = (text: string): string => {
  const plain = /^(\d{4,})(\.\d*)?$/.exec(text.trim());
  return plain ? plain[1].replace(/\B(?=(\d{3})+$)/g, ',') + (plain[2] ?? '') : text;
};

const ORDER = /(?: first$|^as recorded$|^a to z$|^by |^soonest )/i;

/** "Replace Roof" under a "Roof" heading is "Replace". Its sheet, which has no heading, keeps the full name. */
export const titleUnder = (title: string, heading?: string) => {
  const end = ` ${(heading ?? '').trim()}`.toLowerCase();
  return end.length > 1 && title.toLowerCase().endsWith(end) ? title.slice(0, -end.length).trim() || title : title;
};

/** The server's chips hold ways to narrow a list and ways to order it; a phone shows those apart. */
export function splitChips<F extends { label: string }>(filters: F[]): { narrow: F[]; order: F[] } {
  const order = filters.filter(f => ORDER.test(f.label));
  return order.length > 1 ? { narrow: filters.filter(f => !order.includes(f)), order } : { narrow: filters, order: [] };
}

/**
 * Separate ways to narrow one list, told apart by their "all" choice ("status-all", "type-all"). The first stays a strip; each other one
 * becomes a menu that starts with its "all".
 */
export function splitGroups<F extends { id: string; label?: string }>(filters: F[]): { strip: F[]; menus: F[][] } {
  const kindOf = (id: string) => id.split('-')[0];
  // The deadline list: how soon stays a strip, and its phase ("All", "Insurance") is the menu beside it.
  if (filters.some(f => f.id.startsWith('urgency-'))) {
    const phases = filters.filter(f => !f.id.startsWith('urgency-'));
    return { strip: filters.filter(f => !phases.includes(f)), menus: phases.length > 1 ? [phases.map(f => (f.id === 'all' ? { ...f, label: 'All phases' } : f))] : [] };
  }
  const kinds = filters.filter(f => /^[a-z]+-all$/.test(f.id) && f.id !== 'clear-all').map(f => kindOf(f.id));
  if (kinds.length < 2) return { strip: filters, menus: [] };
  const others = kinds.slice(1);
  const menus = others.map(kind => filters.filter(f => kindOf(f.id) === kind).sort((a, b) => Number(b.id === kind + '-all') - Number(a.id === kind + '-all')));
  return { strip: filters.filter(f => !others.includes(kindOf(f.id))), menus };
}

/** A section of label and value pairs ("Balance", "$312,000"), which reads as figures and not as records. */
export function isFacts(items: Array<{ description?: string | null; meta: string[]; status?: string | null; actions?: unknown[]; warnings?: string[] }>): boolean {
  if (items.length < 2) return false;
  const plain = items.every(i => !!i.description && i.description.length <= 34 && !i.status && !i.actions?.length && !i.warnings?.length);
  return plain && items.filter(i => /\d/.test(i.description!)).length * 2 >= items.length;
}

/** A list the server can search: what to ask it ("Show all deadlines · urgency Overdue") and what is searched for now. */
export function listSearch(filters: Array<{ id: string; message: string; active: boolean }>): { base: string; applied: string } | null {
  const on = filters.find(f => f.active && f.id.startsWith('urgency-'));
  if (!on) return null;
  const [base, applied = ''] = on.message.split(' · search ');
  return { base, applied };
}
