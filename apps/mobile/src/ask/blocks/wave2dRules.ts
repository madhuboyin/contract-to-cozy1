import type { AskPresentationBlock } from '../contracts';

/**
 * Wave 2D rules (proactive insights, monitors, changes, decisions and outcomes). Each one ports the web renderer's logic
 * (blocks/CoreBlocks ProactiveInsightBlock, blocks/MonitorBlock, blocks/DecisionBlocks, blocks/PriorityAndOutcomeBlocks)
 * so the cards stay thin and the rules can be tested on their own.
 */

type ChangeSummary = Extract<AskPresentationBlock, { type: 'CHANGE_SUMMARY' }>;
type Proactive = Extract<AskPresentationBlock, { type: 'PROACTIVE_INSIGHT' }>;
type Outcome = Extract<AskPresentationBlock, { type: 'OUTCOME_SUMMARY' }>['entries'][number];
type DecisionProgress = Extract<AskPresentationBlock, { type: 'DECISION_PROGRESS' }>;
type RecommendationChange = Extract<AskPresentationBlock, { type: 'RECOMMENDATION_CHANGE' }>;

/** A server code as words: "Repair for now". */
export const codeText = (code: string) => { const words = code.replace(/_/g, ' ').toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };
export const lowerCode = (code: string) => codeText(code).toLowerCase();

// ---- Proactive insight ----

/** The web lists the dispositions the notification offers; it does not run them from the answer. */
export function dispositionNote(values: Proactive['availableDispositions']): string | null {
  if (!values?.length) return null;
  const words = values.map(v => (v === 'REMIND_LATER' ? 'remind later' : v === 'ALREADY_HANDLED' ? 'already handled' : 'dismiss'));
  return `Notification controls available: ${words.join(', ')}.`;
}

export function observedText(source: NonNullable<Proactive['source']>): string {
  return `${source.label}${source.observedAt ? ` · ${new Date(source.observedAt).toLocaleString()}` : ' · observation time unavailable'}`;
}

// ---- Change summaries (web DecisionBlocks ChangeSummaryCard / ChangeSummaryList) ----

/** "Recorded" is when the record was added; Due and Changed rows keep the date the change carries. */
export function changeDate(block: ChangeSummary): Date {
  return new Date(block.dateLabel === 'Recorded' ? block.detectedAt : block.effectiveAt ?? block.detectedAt);
}

/** Today / Yesterday / a short date. A due date is a calendar date, read in UTC. */
export function changeDateHeading(block: ChangeSummary, now = new Date()): string {
  const date = changeDate(block);
  const due = block.dateLabel === 'Due';
  const start = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const target = due ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const daysAgo = Math.round((start - target) / 86_400_000);
  if (daysAgo === 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  const year = due ? date.getUTCFullYear() : date.getFullYear();
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: year === now.getFullYear() ? undefined : 'numeric', ...(due ? { timeZone: 'UTC' } : {}) });
}

/** The full date shown in an opened change. */
export function changeDateFull(block: ChangeSummary): string {
  const date = changeDate(block);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(block.dateLabel === 'Due' ? { timeZone: 'UTC' } : {}) });
}

/** A due row's badge reads its status from the summary; any other row shows its materiality. */
export function changeBadge(block: ChangeSummary): { label: string; tone: 'CRITICAL' | 'CAUTION' | 'INFO' | 'DEFAULT' } {
  const dueStatus = block.dateLabel === 'Due'
    ? /\boverdue\b/i.test(block.summary) ? 'Overdue' : /\bdue today\b/i.test(block.summary) ? 'Due today' : /\bdue soon\b/i.test(block.summary) ? 'Due soon' : null
    : null;
  const tone = dueStatus === 'Overdue' || dueStatus === 'Due today' || (!dueStatus && block.materiality === 'URGENT') ? 'CRITICAL'
    : dueStatus === 'Due soon' || block.materiality === 'IMPORTANT' ? 'CAUTION'
      : block.materiality === 'MEANINGFUL' ? 'INFO' : 'DEFAULT';
  return { label: dueStatus ?? block.materiality.toLowerCase(), tone };
}

/** What a row still has to say under its heading: not the day again, not "overdue" twice, and no mark on a change that is neither urgent nor important. */
export function changeSays(block: ChangeSummary, under: string): { badge: boolean; summary: boolean; date: boolean } {
  const due = changeBadge(block).label;
  const status = block.dateLabel === 'Due' && /^(?:Overdue|Due today|Due soon)$/.test(due);
  return {
    badge: status || block.materiality === 'URGENT' || block.materiality === 'IMPORTANT',
    summary: !(status && block.summary.trim().toLowerCase().replace(/\.$/, '') === `this task is ${due.toLowerCase()}`),
    date: changeDateHeading(block) !== under,
  };
}

export type ChangeFilter = 'all' | 'urgent' | 'important' | 'due';
/** What each filter shows. A task reaching its date is due, not urgent news, so it is counted only as a task. */
const inFilter = (filter: ChangeFilter, b: ChangeSummary) => filter === 'all' || (b.dateLabel === 'Due' ? filter === 'due' : filter === b.materiality.toLowerCase());
/** The filters worth offering: none when every row would be under the same one. */
export function changeFilters(blocks: ChangeSummary[]): Array<{ id: ChangeFilter; label: string; count: number }> {
  const named = ([['urgent', 'Urgent'], ['important', 'Important'], ['due', 'Tasks due']] as const)
    .map(([id, label]) => ({ id, label, count: blocks.filter(b => inFilter(id, b)).length })).filter(f => f.count > 0 && f.count < blocks.length);
  return named.length ? [{ id: 'all', label: 'All', count: blocks.length }, ...named] : [];
}

/** What changed, newest first and by when, then the tasks that are due, soonest first. */
export function changeSections(blocks: ChangeSummary[], filter: ChangeFilter = 'all', now = new Date()): Array<{ title: string; blocks: ChangeSummary[] }> {
  const shown = blocks.filter(b => inFilter(filter, b));
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const age = (b: ChangeSummary) => Math.round((day(now) - day(changeDate(b))) / 86_400_000);
  const when = (b: ChangeSummary) => (age(b) <= 0 ? 'Today' : age(b) === 1 ? 'Yesterday' : age(b) < 7 ? 'Earlier this week' : 'Earlier');
  const changes = shown.filter(b => b.dateLabel !== 'Due').sort((a, b) => changeDate(b).getTime() - changeDate(a).getTime());
  const due = shown.filter(b => b.dateLabel === 'Due').sort((a, b) => changeDate(a).getTime() - changeDate(b).getTime());
  return [
    ...['Today', 'Yesterday', 'Earlier this week', 'Earlier'].map(title => ({ title, blocks: changes.filter(b => when(b) === title) })),
    { title: 'Tasks due', blocks: due },
  ].filter(s => s.blocks.length);
}

export function changeListHeader(blocks: ChangeSummary[]) {
  return {
    title: 'Recent changes',
    subtitle: `${blocks.length} recent ${blocks.length === 1 ? 'update' : 'updates'} from the last 30 days.`,
    olderHistory: blocks.flatMap(b => b.actions).find(a => a.operationId === 'HOME_TIMELINE_EVENTS') ?? null,
  };
}

/** Consecutive change summaries are shown as one list (web BlockSequence); every other block stands alone. */
export type BlockGroup<B> = { kind: 'block'; block: B } | { kind: 'changes'; id: string; blocks: ChangeSummary[] };
export function groupChanges<B extends { type: string; id: string }>(blocks: B[]): Array<BlockGroup<B>> {
  const groups: Array<BlockGroup<B>> = [];
  for (const block of blocks) {
    const last = groups[groups.length - 1];
    if (block.type !== 'CHANGE_SUMMARY') groups.push({ kind: 'block', block });
    else if (last?.kind === 'changes') last.blocks.push(block as unknown as ChangeSummary);
    else groups.push({ kind: 'changes', id: `changes-${block.id}`, blocks: [block as unknown as ChangeSummary] });
  }
  return groups;
}

// ---- Decisions ----

/** A stale or conflicted recommendation is never presented as current: it says why, and its verdict is not shown as settled. */
export function decisionContext(block: DecisionProgress): { label: string; current: boolean; warning: string | null } {
  if (block.contextStatus === 'CURRENT') return { label: 'Up to date', current: true, warning: null };
  if (block.contextStatus === 'CONFLICTED') {
    return { label: 'Needs your input', current: false, warning: 'Something about this decision could not be reconciled automatically. Review it before relying on the recommendation below.' };
  }
  return { label: 'Needs refresh', current: false, warning: 'A recorded fact changed since this recommendation was generated. It will be recalculated the next time you open this decision.' };
}

export const RECOMMENDATION_CHANGE_CATEGORY: Record<RecommendationChange['category'], string> = {
  MATERIAL: 'This changes the recommendation',
  CONFIDENCE_ONLY: 'The recommendation stayed the same; confidence changed',
  SYSTEM_METHOD_ONLY: 'Only the calculation method changed, not your home’s facts',
  UNCHANGED: 'Nothing material changed',
};

// ---- Outcomes ----

export const VERIFICATION_LABEL: Record<Outcome['verificationStatus'], string> = {
  REPORTED: 'Reported', CORROBORATED: 'Corroborated', VERIFIED: 'Verified', REJECTED: 'Disputed', SUPERSEDED: 'Superseded',
};
export const VERIFICATION_TONE: Record<Outcome['verificationStatus'], 'DEFAULT' | 'INFO' | 'POSITIVE' | 'CRITICAL'> = {
  REPORTED: 'DEFAULT', CORROBORATED: 'INFO', VERIFIED: 'POSITIVE', REJECTED: 'CRITICAL', SUPERSEDED: 'DEFAULT',
};

// ---- Monitor ----

export type MonitorStatus = 'ACTIVE' | 'PAUSED' | 'STOPPED';
export type MonitorAction = 'PAUSE' | 'RESUME' | 'STOP';
export const MONITOR_TARGET: Record<MonitorAction, MonitorStatus> = { PAUSE: 'PAUSED', RESUME: 'ACTIVE', STOP: 'STOPPED' };
export const MONITOR_STATUS_LABEL: Record<MonitorStatus, string> = { ACTIVE: 'Active', PAUSED: 'Paused', STOPPED: 'Stopped' };
export const cadenceText = (cadence: string) => cadence.replace(/_/g, ' ').toLowerCase();
