import type { SupportedBlock } from './decode';

type List = Extract<SupportedBlock, { type: 'GROUPED_LIST' }>;
export type InstantFilter = 'all' | 'overdue' | 'due-soon';
export const isInstant = (id: string): id is InstantFilter => id === 'all' || id === 'overdue' || id === 'due-soon';

/** The timing sections the maintenance answer splits every open task into; a section with no task is left out, and `open` stands for none at all. */
const TIMING = new Set(['overdue', 'due-soon', 'later', 'no-due-date', 'open']);

/**
 * How many tasks each filter shows, when Overdue and Due soon can be answered from what is already on the screen: the
 * list is the maintenance one, unfiltered, and split by timing. Otherwise null, and every filter asks the server. The
 * server makes those two views from the same boundaries, so the rows are the same ones it would send.
 */
export function filtersHere(block: List): Record<InstantFilter, number> | null {
  if (block.id !== 'maintenance-groups' || !block.filters?.find(f => f.id === 'all')?.active) return null;
  if (!block.sections.length || block.sections.some(s => !TIMING.has(s.id))) return null;
  const count = (id: string) => block.sections.find(s => s.id === id)?.count ?? 0;
  return { all: block.sections.reduce((sum, s) => sum + s.count, 0), overdue: count('overdue'), 'due-soon': count('due-soon') };
}
