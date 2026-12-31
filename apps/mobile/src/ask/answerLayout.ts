import type { SupportedBlock } from './decode';

type Of<T extends SupportedBlock['type']> = Extract<SupportedBlock, { type: T }>;

/** Sources, assumptions and ordinary notes: about the answer, not the answer. A caution, or a note with something to do, is not one. */
function isNote(block: SupportedBlock): boolean {
  switch (block.type) {
    case 'EVIDENCE': case 'ASSUMPTIONS': return true;
    case 'LIMITATION': return block.severity !== 'CAUTION';
    case 'BOUNDARY': return block.severity === 'INFO' && !block.detail && !block.suggestions.length && !block.actions?.length;
    default: return false;
  }
}

const LISTS = new Set<SupportedBlock['type']>(['GROUPED_LIST', 'PRIORITY_LIST', 'CHANGE_SUMMARY']);

/**
 * How one answer is laid out: what it says first, and what it is based on behind one row. An answer made only of notes
 * shows them as they are. `panel` is the opening summary's look: a panel when it is the answer, plain text when it
 * introduces a list or, alone and `asking`, a form or confirmation. `counted`: the summary introduces a list whose filters carry the counts, so its chips, and the list's own title, would repeat it.
 */
/** The ranked Home Actions feed also comes as a plain list of the same actions; the ranked one is the answer (web calmArtifactBlocks). */
const withoutRepeat = (blocks: SupportedBlock[]) => (blocks.some(b => b.type === 'PRIORITY_LIST' && b.id === 'home-actions-priority-list')
  ? blocks.filter(b => !(b.type === 'GROUPED_LIST' && b.id === 'home-actions-list')) : blocks);

/** One home action's guidance: a list by type, but it reads as one card about the thing the summary names. */
export const FOCUSED_ACTION_ID = 'focused-home-action-guidance';

const plain = (text: string | null | undefined) => (text ?? '').trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
/** Whether `text` adds something to what is already on screen. */
export const isNews = (text: string | null | undefined, ...said: Array<string | null | undefined>) => !!plain(text) && !said.some(s => plain(s) === plain(text));

/** Facts worth a person's reading: not the title again, and not how the record is kept (as the server's own guidance leaves out). */
export const homeFacts = <F extends { label: string; value: string }>(facts: F[], title: string) => facts.filter(f => !/^(?:source|execution|task|work state)$/i.test(f.label.trim()) && isNews(f.value, title));

export function arrange(blocks: SupportedBlock[], asking = false): { main: SupportedBlock[]; notes: SupportedBlock[]; panel: string | null; counted: boolean } {
  const main = withoutRepeat(blocks).filter(b => !isNote(b));
  if (!main.length) return { main: blocks, notes: [], panel: null, counted: false };
  const first = main[0];
  return {
    main, notes: blocks.filter(isNote),
    panel: first.type === 'SUMMARY' && !(asking && main.length === 1) && !main.some(b => LISTS.has(b.type) && b.id !== FOCUSED_ACTION_ID) ? first.id : null,
    counted: first.type === 'SUMMARY' && main.some(b => b.type === 'PRIORITY_LIST' && !!b.filters?.length),
  };
}

/** What the notes are, by name, so the row that folds them away says what is in it. */
export function noteNames(notes: SupportedBlock[]): string {
  const sources = notes.reduce((n, note) => n + (note.type === 'EVIDENCE' ? note.items.length : 0), 0);
  const named = notes.flatMap(note => (note.type !== 'EVIDENCE' && 'title' in note && note.title ? [note.title] : []));
  const about = named.filter(name => !/^about\b/i.test(name));
  return [sources ? (sources === 1 ? '1 source' : `${sources} sources`) : '', ...new Set(about)].filter(Boolean).join(' · ') || notes.map(note => ('body' in note && note.body) || '').find(Boolean) || '';
}

const MONEY = /^(?:about |~|≈)?-?\$[\d,.]+[KM]?(?:\s*[–-]\s*\$[\d,.]+[KM]?)?(?:\s?(?:\/|per |a )\s?\w+)?$/i;

export interface TableShape {
  /** The one column of amounts, drawn at the right of each row. */
  money: string | null;
  /** Each amount as a share of the largest, where they are plain figures that can be compared. */
  share: Record<string, number>;
  /** A column that sorts rows into a few kinds ("Favors repair"), drawn as a badge. */
  badge: string | null;
  /** The only other column, long enough to read as a sentence: its heading adds nothing. */
  sentence: string | null;
}

/** Reads what a table's columns are from their values, so a phone can draw figures as figures. */
export function tableShape(table: Of<'TABLE'>): TableShape {
  const [, ...rest] = table.columns;
  const cells = (key: string) => table.rows.map(r => r.values[key]?.trim()).filter((v): v is string => Boolean(v));
  const amounts = rest.filter(c => { const v = cells(c.key); return v.length > 0 && v.filter(x => MONEY.test(x)).length * 2 >= v.length; });
  // Monthly beside yearly is one figure said twice: the year's is the one to read down.
  const yearly = amounts.length === 2 && amounts.some(c => /\bmonth/i.test(c.label)) ? amounts.find(c => /\b(?:annual|year)/i.test(c.label)) : undefined;
  const money = amounts.length === 1 ? amounts[0].key : yearly?.key ?? null;
  const share: Record<string, number> = {};
  // Rows that are different measures (a payment, a closing cost, a lifetime's interest) have nothing to compare: the largest would flatten the rest.
  if (money && table.rows.length <= 12 && !/^(?:metric|fact)$/i.test(table.columns[0].label)) {
    const figures = table.rows.flatMap(r => { const v = r.values[money]?.trim() ?? ''; return /^\$[\d,]+(\.\d+)?$/.test(v) ? [[r.id, Number(v.replace(/[$,]/g, ''))] as const] : []; });
    const top = Math.max(0, ...figures.map(([, n]) => n));
    if (figures.length > 1 && top > 0) for (const [id, n] of figures) share[id] = n / top;
  }
  const badge = rest.find(c => {
    const v = cells(c.key);
    const kinds = new Set(v);
    return c.key !== money && table.rows.length > 1 && v.length === table.rows.length && kinds.size <= 4 && kinds.size < v.length && v.every(x => x.length <= 24 && !/\d/.test(x));
  })?.key ?? null;
  const other = rest.filter(c => c.key !== money && c.key !== badge);
  return { money, share, badge, sentence: other.length === 1 && (money || badge) && cells(other[0].key).some(v => v.length > 24) ? other[0].key : null };
}

const STOPPED = new Set(['pending-request-dismissed', 'confirmation-cancelled']);
/** What closing a form or a review says: one quiet line. The person chose it, so it is neither an answer nor a problem. */
export function stoppedLine({ status, blocks }: { status: string; blocks: Array<{ id: string; type: string; title?: string; body?: string | null }> }): string | null {
  const [only] = blocks;
  if (status !== 'CANCELLED' || blocks.length !== 1 || only.type !== 'SUMMARY' || !STOPPED.has(only.id)) return null;
  if (/^switched/i.test(only.title ?? '')) return `${only.title}.`;
  const said = only.title === 'Cancelled' ? null : only.body?.match(/^[^.]+\./)?.[0];
  return `Cancelled. ${said ?? 'Nothing was changed.'}`;
}
