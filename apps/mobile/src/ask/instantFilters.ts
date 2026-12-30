import type { SupportedBlock } from './decode';

type List = Extract<SupportedBlock, { type: 'GROUPED_LIST' }>;
export type InstantFilter = 'all' | 'overdue' | 'due-soon';
export const isInstant = (id: string): id is InstantFilter => id === 'all' || id === 'overdue' || id === 'due-soon';

/** The timing sections the maintenance answer splits every open task into; a section with no task is left out, and `open` stands for none at all. */
const TIMING = new Set(['overdue', 'due-soon', 'later', 'no-due-date', 'open']);

/** Whether the server can send the rest of this section. Without its word for it there is nothing to offer. */
export const hasNext = (block: List, section: List['sections'][number]) =>
  !!NEXT_FROM[block.id] && !!block.collection?.nextPageAvailable && section.offset !== undefined && section.offset + section.items.length < section.count;
/** Lists whose answer can be asked for its next page, and the operation that serves it. */
export const NEXT_FROM: Record<string, string> = { 'maintenance-groups': 'MAINTENANCE_STATUS', 'project-detail-records': 'PROJECT_TRACKER_PROJECTS' };

/** The rows on the screen under a filter: a long section holds only its first page. */
export const heldBy = (block: List, filter: InstantFilter) =>
  block.sections.reduce((sum, s) => sum + (filter === 'all' || s.id === filter ? s.items.length : 0), 0);

/**
 * How many tasks each filter shows, when Overdue and Due soon can be answered from what is already on the screen: the
 * list is the maintenance one, unfiltered, and split by timing. Otherwise null, and every filter asks the server. The
 * server makes those two views from the same boundaries, so the rows are the same ones it would send.
 */
export function filtersHere(block: List): Record<InstantFilter, number> | null {
  if (block.id !== 'maintenance-groups' || !block.filters?.find(f => f.id === 'all')?.active) return null;
  // A later page holds part of one section, so its filters start again from the server.
  if (!block.sections.length || block.sections.some(s => (s.offset ?? 0) > 0) || block.sections.some(s => !TIMING.has(s.id))) return null;
  const count = (id: string) => block.sections.find(s => s.id === id)?.count ?? 0;
  return { all: block.sections.reduce((sum, s) => sum + s.count, 0), overdue: count('overdue'), 'due-soon': count('due-soon') };
}
