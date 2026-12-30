// "This week" on the mobile home screen: what is coming up and what got done, read live. The Home Briefing is not enough for this, because it
// reports each recorded change once: a task that has been due for days, or a warranty with weeks left, has no new change to report. Its unread
// updates are one line here. Every count opens the answer that lists the same rows, so each is counted by that answer's own rule.
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { getHomeBriefingView } from '../homeBriefing/homeBriefing.service';
import { PropertyMaintenanceTaskService } from './PropertyMaintenanceTask.service';
import { formatAskMaintenanceTitle } from './ask/askMaintenancePresentation';
import { briefingRows } from './ask/handlers/homeBriefing.handler';
import { resolveMaintenanceTimeframe } from './ask/handlers/maintenance.handler';
import { warrantyStatus, type WarrantyRecord } from './ask/handlers/warranties.handler';
import { safeTimezone } from './ask/support/propertyContext';
import { homeDate } from './roomTaskStatus.service';

export interface HomeWeekLine { kind: 'DUE' | 'WARRANTY' | 'UPDATES' | 'DONE'; title: string; /** The first few by name. */ detail: string | null; ask: { message: string; operationId: string } }
/** `unread`: what could not be checked, in words. A line that is absent and not named there has nothing to report. */
export interface HomeWeek { lines: HomeWeekLine[]; unread: string[] }

const DUE_MESSAGE = 'What maintenance is due in the next 7 days?';
const DONE_MESSAGE = 'Show maintenance completed in the last 7 days';
const NAMED = 2;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const named = (names: string[]) => names.slice(0, NAMED).join(', ') + (names.length > NAMED ? ` and ${names.length - NAMED} more` : '');

export async function getHomeWeek(userId: string, propertyId: string, now = new Date()): Promise<HomeWeek> {
  const unread: string[] = [];
  const part = <T>(words: string, read: Promise<T>): Promise<T | null> =>
    read.catch((error: unknown) => { logger.warn({ error, propertyId, part: words }, '[home-week] a part could not be read'); unread.push(words); return null; });
  const [property, tasks, warranties, briefing] = await Promise.all([
    prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true } }),
    part('maintenance', PropertyMaintenanceTaskService.getTasksForProperty(userId, propertyId, { includeCompleted: true })),
    part('warranties', prisma.warranty.findMany({ where: { propertyId }, orderBy: { expiryDate: 'asc' } })),
    part('your home briefing', getHomeBriefingView(propertyId, userId, { readOnly: true })),
  ]);
  const timeZone = safeTimezone(property?.timezone);
  const within = (message: string, date: Date | null) => !!date && resolveMaintenanceTimeframe(message, now, timeZone, null).timeframe!.matches(date);
  const due = (tasks ?? []).filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED' && within(DUE_MESSAGE, task.nextDueDate))
    .sort((a, b) => a.nextDueDate!.getTime() - b.nextDueDate!.getTime());
  const done = (tasks ?? []).filter((task) => task.status === 'COMPLETED' && within(DONE_MESSAGE, task.lastCompletedDate))
    .sort((a, b) => b.lastCompletedDate!.getTime() - a.lastCompletedDate!.getTime());
  const ending = (warranties ?? []).filter((row) => warrantyStatus(row as unknown as WarrantyRecord, propertyId, now).key === 'EXPIRING');
  const updates = briefing?.preference.enabled ? briefingRows(briefing.current?.items ?? []).filter((row) => row.unread).length : 0;
  const titles = (rows: typeof due) => named(rows.map((task) => formatAskMaintenanceTitle(task.title)));

  const lines: HomeWeekLine[] = [];
  if (due.length) lines.push({ kind: 'DUE', title: `${count(due.length, 'task', 'tasks')} due in the next 7 days`, detail: titles(due), ask: { message: DUE_MESSAGE, operationId: 'MAINTENANCE_STATUS' } });
  if (ending.length) lines.push({
    kind: 'WARRANTY', title: ending.length === 1 ? '1 warranty ends soon' : `${ending.length} warranties end soon`,
    detail: named(ending.map((row) => `${row.providerName.trim()}, ${homeDate(row.expiryDate, timeZone)}`)),
    ask: { message: 'Show my warranties that are expiring soon', operationId: 'WARRANTY_LOOKUP' },
  });
  if (updates) lines.push({ kind: 'UPDATES', title: `${count(updates, 'update', 'updates')} in your briefing`, detail: null, ask: { message: 'Show my home briefing', operationId: 'HOME_BRIEFING_VIEW' } });
  if (done.length) lines.push({ kind: 'DONE', title: `${count(done.length, 'task', 'tasks')} done in the last 7 days`, detail: titles(done), ask: { message: DONE_MESSAGE, operationId: 'MAINTENANCE_STATUS' } });
  return { lines, unread };
}
