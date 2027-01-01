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

/** With no expenses, the opening line has already said so: the empty list under it would say it again, so its button joins that line. */
function withoutEmptyExpenses(blocks: SupportedBlock[]): SupportedBlock[] {
  const list = blocks.find(b => b.type === 'GROUPED_LIST' && b.id === 'ownership-cost-expenses');
  const intro = blocks.find(b => b.type === 'SUMMARY' && b.id === 'ownership-expenses-summary');
  if (list?.type !== 'GROUPED_LIST' || intro?.type !== 'SUMMARY' || list.sections.some(s => s.items.length)) return blocks;
  return blocks.filter(b => b !== list).map(b => (b === intro ? { ...intro, actions: [...list.actions, ...intro.actions] } : b));
}

/** Seasonal care opens with the first task and its walkthrough. The counts are on the list already, and what the plan is based on waits in "About this answer". */
function withFirstSeasonalTask(blocks: SupportedBlock[]): SupportedBlock[] {
  const intro = blocks.find(b => b.type === 'SUMMARY' && b.id === 'seasonal-home-care-summary');
  const list = blocks.find(b => b.type === 'GROUPED_LIST' && b.id === 'seasonal-home-care-tasks');
  const next = blocks.find(b => b.type === 'SUMMARY' && b.id === 'seasonal-home-care-next');
  const first = list?.type === 'GROUPED_LIST' ? list.sections.find(s => s.items.length)?.items[0] : undefined;
  const walk = next?.type === 'SUMMARY' ? next.actions.find(a => a.id === 'seasonal-walkthrough') : undefined;
  if (intro?.type !== 'SUMMARY' || next?.type !== 'SUMMARY' || !first || !walk) return blocks;
  return [
    ...blocks.map(b => (b === intro ? {
      ...intro, title: `Start with “${first.title}”`, body: first.description ?? '', supportLine: undefined, bullets: undefined,
      actions: [{ ...walk, label: 'Walk me through it', style: 'PRIMARY' as const }, ...intro.actions.map(a => ({ ...a, style: 'SECONDARY' as const }))],
    } : b === next ? { ...next, actions: next.actions.filter(a => a !== walk) } : b)),
    { type: 'BOUNDARY', id: 'seasonal-home-care-basis', title: intro.title, body: intro.body, severity: 'INFO', suggestions: [] },
  ];
}

/** The workings behind an answer that has already given its figures: closed until they are wanted. */
export const FOLDED = new Set(['refinance-scenario-details']);
/** A comparison the answer says is missing costs is an illustration, so it waits behind its name. */
export const isIllustration = (block: { id: string; title: string }) => block.id === 'sell-hold-rent-comparison' && /^Illustrative/.test(block.title);

/** What is recorded behind each running cost, as something that can be asked. A cost added up from several records asks for those, in the words the server knows (ownershipCostRecords.ts). */
const COST_RECORDS: Record<string, string> = {
  INSURANCE: 'Show my insurance policies', HOA: 'Show the records behind my HOA cost', UTILITIES: 'Show the records behind my utilities cost', KNOWN_REPAIR: 'Show the records behind my repairs cost',
  PROPERTY_TAX: 'Show the records behind my property tax cost', ROUTINE_MAINTENANCE: 'Show the records behind my routine maintenance cost', RECURRING_HOME_SERVICE: 'Show the records behind my home services cost',
  MORTGAGE_PRINCIPAL: 'Show my home financing overview', MORTGAGE_INTEREST: 'Show my home financing overview', PMI: 'Show my home financing overview',
};
export const recordsBehind = (tableId: string, rowId: string): string | undefined => (tableId === 'ownership-cost-categories' ? COST_RECORDS[rowId] : undefined);

export function arrange(blocks: SupportedBlock[], asking = false): { main: SupportedBlock[]; notes: SupportedBlock[]; panel: string | null; counted: boolean } {
  const laidOut = withFirstSeasonalTask(blocks);
  const main = withoutEmptyExpenses(withoutRepeat(laidOut)).filter(b => !isNote(b));
  if (!main.length) return { main: blocks, notes: [], panel: null, counted: false };
  const first = main[0];
  return {
    main, notes: laidOut.filter(isNote),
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
  /** A month's figure and a year's for the same rows: which one is read down can be chosen. */
  periods: { month: string; year: string } | null;
}

/** Reads what a table's columns are from their values, so a phone can draw figures as figures. */
export function tableShape(table: Of<'TABLE'>, by?: 'month' | 'year'): TableShape {
  const [, ...rest] = table.columns;
  const cells = (key: string) => table.rows.map(r => r.values[key]?.trim()).filter((v): v is string => Boolean(v));
  const amounts = rest.filter(c => { const v = cells(c.key); return v.length > 0 && v.filter(x => MONEY.test(x)).length * 2 >= v.length; });
  // Monthly beside yearly is one figure said twice: the year's is the one to read down.
  const yearly = amounts.length === 2 && amounts.some(c => /\bmonth/i.test(c.label)) ? amounts.find(c => /\b(?:annual|year)/i.test(c.label)) : undefined;
  const monthly = yearly && amounts.find(c => c !== yearly);
  const periods = yearly && monthly ? { month: monthly.key, year: yearly.key } : null;
  const money = amounts.length === 1 ? amounts[0].key : (periods && by ? periods[by] : yearly?.key) ?? null;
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
  const other = rest.filter(c => c.key !== money && c.key !== badge && !(periods && (c.key === periods.month || c.key === periods.year)));
  return { money, share, badge, periods, sentence: other.length === 1 && (money || badge) && cells(other[0].key).some(v => v.length > 24) ? other[0].key : null };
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
