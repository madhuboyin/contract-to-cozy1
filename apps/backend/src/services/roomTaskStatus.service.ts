import { prisma } from '../lib/prisma';
import { PropertyMaintenanceTaskService } from './PropertyMaintenanceTask.service';
import { formatAskMaintenanceTitle } from './ask/askMaintenancePresentation';
import { calendarAwareTimeZone } from './ask/askFormatting';
import { safeTimezone } from './ask/support/propertyContext';

export type TaskState = 'OVERDUE' | 'DUE_SOON' | 'NO_DATE' | 'LATER';
export interface RoomTaskRow {
  id: string;
  title: string;
  nextDueDate: Date | null;
  roomId: string | null;
  inventoryItem: { roomId: string | null } | null;
}
export interface OpenTaskStatus {
  overdue: number;
  dueSoon: number;
  noDate: number;
  later: number;
  /** What needs a look, soonest first; a task due later is only counted. */
  tasks: Array<{ id: string; title: string; state: Exclude<TaskState, 'LATER'>; timing: string }>;
}
export interface RoomTaskStatus extends OpenTaskStatus { roomId: string }
/** `wholeHome` is every open task that is in no room; null when there is none. */
export interface HomeTaskStatus { rooms: RoomTaskStatus[]; wholeHome: OpenTaskStatus | null }

const DUE_SOON_MS = 30 * 86_400_000;

/** The same boundaries as the maintenance answer's sections (maintenanceOpenTimingGroups), so a room never disagrees with that list. */
export const stateOf = (due: Date | null, now: Date): TaskState =>
  !due ? 'NO_DATE' : due < now ? 'OVERDUE' : due.getTime() <= now.getTime() + DUE_SOON_MS ? 'DUE_SOON' : 'LATER';

type TaskRow = Pick<RoomTaskRow, 'id' | 'title' | 'nextDueDate'>;

/** A date the way this home reads it. */
export const homeDate = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: calendarAwareTimeZone(date, timeZone) }).format(date);

/** Open tasks counted by when they are due, for one room, one item or the whole home. */
export function openTaskStatus(tasks: TaskRow[], now: Date, timeZone: string): OpenTaskStatus {
  const status: OpenTaskStatus = { overdue: 0, dueSoon: 0, noDate: 0, later: 0, tasks: [] };
  const soonest = [...tasks].sort((a, b) => (a.nextDueDate?.getTime() ?? Infinity) - (b.nextDueDate?.getTime() ?? Infinity) || a.title.localeCompare(b.title));
  for (const task of soonest) {
    const state = stateOf(task.nextDueDate, now);
    if (state === 'LATER') { status.later += 1; continue; }
    status[state === 'OVERDUE' ? 'overdue' : state === 'DUE_SOON' ? 'dueSoon' : 'noDate'] += 1;
    status.tasks.push({
      id: task.id, title: formatAskMaintenanceTitle(task.title), state,
      timing: task.nextDueDate ? `${state === 'OVERDUE' ? 'Was due' : 'Due'} ${homeDate(task.nextDueDate, timeZone)}` : 'No due date',
    });
  }
  return status;
}

/**
 * Open maintenance by room. A task belongs to the room it names, otherwise to the room of the item it is for; almost every task has only
 * the second. A task with neither is the whole home's (most seasonal ones are). Every open task is counted once, and a room missing here
 * means "nothing is linked to it", never "nothing is due".
 */
export function roomTaskStatus(tasks: RoomTaskRow[], now: Date, timeZone: string): HomeTaskStatus {
  const byRoom = new Map<string, RoomTaskRow[]>();
  const unplaced: RoomTaskRow[] = [];
  for (const task of tasks) {
    const roomId = task.roomId ?? task.inventoryItem?.roomId;
    if (roomId) byRoom.set(roomId, [...(byRoom.get(roomId) ?? []), task]);
    else unplaced.push(task);
  }
  return {
    rooms: [...byRoom].map(([roomId, own]) => ({ roomId, ...openTaskStatus(own, now, timeZone) })),
    wholeHome: unplaced.length ? openTaskStatus(unplaced, now, timeZone) : null,
  };
}

export async function getRoomTaskStatus(userId: string, propertyId: string): Promise<HomeTaskStatus> {
  const [tasks, property] = await Promise.all([
    PropertyMaintenanceTaskService.getTasksForProperty(userId, propertyId),
    prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true } }),
  ]);
  return roomTaskStatus(tasks, new Date(), safeTimezone(property?.timezone));
}
