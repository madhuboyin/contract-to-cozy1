import { Prisma, type RecurrenceFrequency } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';

// Finishing a repeating task marks it completed and saves its next due date, but reminders read pending tasks and every open list leaves completed ones
// out, so it never came back (FRD v1.672). The daily reminder job now returns it to the open list ahead of that date.

const DAY_MS = 86_400_000;
const INTERVAL_DAYS: Readonly<Record<RecurrenceFrequency, number>> = { DAILY: 1, WEEKLY: 7, MONTHLY: 30, QUARTERLY: 91, SEMI_ANNUALLY: 182, ANNUALLY: 365 };
const MAX_LEAD_DAYS = 30;

/** It comes back up to a month early, but never before half its interval has passed: a weekly task done today is not open again tonight. */
export function returnsOn(nextDueDate: Date, frequency: RecurrenceFrequency): Date {
  return new Date(nextDueDate.getTime() - Math.min(MAX_LEAD_DAYS, INTERVAL_DAYS[frequency] / 2) * DAY_MS);
}

type Returned = { lastCompletedDate: Date | null; completionMetadata: unknown };
const metadataOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** Open again because it came around, so its last completion still stands. A task someone reopened themselves has no such mark. */
export const cameAround = (task: Returned) => Boolean(task.lastCompletedDate) && metadataOf(task.completionMetadata).returnedAfter === task.lastCompletedDate!.toISOString();

/** Returns how many tasks were put back. One that fails is logged and tried again on the next run. */
export async function returnRecurringTasks(options: { propertyId?: string; now?: Date } = {}): Promise<number> {
  const now = options.now ?? new Date();
  const tasks = await prisma.propertyMaintenanceTask.findMany({
    where: {
      ...(options.propertyId ? { propertyId: options.propertyId } : {}),
      status: 'COMPLETED', isRecurring: true, frequency: { not: null }, lastCompletedDate: { not: null },
      // A seasonal checklist counts its own finished tasks and makes new ones for the next season.
      seasonalChecklistItemId: null,
      nextDueDate: { not: null, lte: new Date(now.getTime() + MAX_LEAD_DAYS * DAY_MS) },
    },
    select: { id: true, frequency: true, nextDueDate: true, lastCompletedDate: true, completionMetadata: true, updatedAt: true },
  });
  let returned = 0;
  for (const task of tasks) {
    if (!task.frequency || !task.nextDueDate || !task.lastCompletedDate || returnsOn(task.nextDueDate, task.frequency) > now) continue;
    try {
      // The status alone changes: its history, work item and timeline entry already describe the finished occurrence. A change made meanwhile wins.
      const written = await prisma.propertyMaintenanceTask.updateMany({
        where: { id: task.id, status: 'COMPLETED', updatedAt: task.updatedAt },
        data: { status: 'PENDING', completionMetadata: { ...metadataOf(task.completionMetadata), returnedAfter: task.lastCompletedDate.toISOString() } as Prisma.InputJsonValue },
      });
      returned += written.count;
    } catch (err) {
      logger.error({ err, taskId: task.id }, '[maintenance-reminders] A repeating task could not be returned to the open list');
    }
  }
  return returned;
}
