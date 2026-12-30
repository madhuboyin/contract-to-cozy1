// What was done to one recorded item, newest first. The one reader behind Ask's typed "history of my dishwasher" and the mobile app's item
// card, so both give the same answer. Read-only. Callers have already checked access to the home and that the item is in it.
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';

const EVENT_SELECT = {
  id: true, type: true, title: true, summary: true, amount: true, currency: true, occurredAt: true, datePrecision: true, verificationStatus: true, sourceBadge: true,
  documents: { select: { document: { select: { id: true, name: true } } }, orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.HomeEventSelect;

export type ItemHistoryEvent = Prisma.HomeEventGetPayload<{ select: typeof EVENT_SELECT }>;
/** `more`: how many are older than the ones returned. `next`: what to pass as `after` to get them; null when there are none. */
export interface ItemHistoryPage { events: ItemHistoryEvent[]; more: number; next: string | null }

/** The last event of a page, by date and then id: the order itself, so an event added or removed meanwhile neither repeats nor skips another. */
const cursorOf = (event: Pick<ItemHistoryEvent, 'id' | 'occurredAt'>) => `${event.occurredAt.getTime()}_${event.id}`;
function olderThan(after: string): Prisma.HomeEventWhereInput {
  const [, time, id] = /^(-?\d{1,14})_([\w-]{1,64})$/.exec(after) ?? [];
  const occurredAt = new Date(Number(time));
  if (!id || Number.isNaN(occurredAt.getTime())) throw new APIError('That place in the history is not valid', 400, 'INVALID_HISTORY_CURSOR');
  return { OR: [{ occurredAt: { lt: occurredAt } }, { occurredAt, id: { lt: id } }] };
}

/** `taskIds`: the item's maintenance tasks, finished ones too, when the caller has read them already. */
export async function readItemHistory(input: { userId: string; propertyId: string; itemId: string; take: number; after?: string; taskIds?: string[] }): Promise<ItemHistoryPage> {
  const { userId, propertyId, itemId, take, after } = input;
  const older = after === undefined ? [] : [olderThan(after)];
  const taskIds = input.taskIds
    ?? (await prisma.propertyMaintenanceTask.findMany({ where: { propertyId, inventoryItemId: itemId }, select: { id: true } })).map((task) => task.id);
  const where: Prisma.HomeEventWhereInput = {
    propertyId, isCurrent: true, deletedAt: null,
    AND: [
      // Completing a task records an event that names the task, not the item.
      { OR: [{ inventoryItemId: itemId }, { sourceEntityType: 'PROPERTY_MAINTENANCE_TASK', sourceEntityId: { in: taskIds } }] },
      // A private event is only for the person who recorded it.
      { OR: [{ visibility: { not: 'PRIVATE' } }, { createdById: userId }] },
      ...older,
    ],
  };
  const [events, total] = await Promise.all([
    prisma.homeEvent.findMany({ where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take, select: EVENT_SELECT }),
    prisma.homeEvent.count({ where }),
  ]);
  const more = Math.max(0, total - events.length);
  return { events, more, next: more && events.length ? cursorOf(events[events.length - 1]) : null };
}
