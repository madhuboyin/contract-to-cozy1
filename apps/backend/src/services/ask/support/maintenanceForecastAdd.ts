import { MaintenanceTaskPriority, RecurrenceFrequency } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { logger } from '../../../lib/logger';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import { taskMeetsNeed, type ForecastObligationDTO } from '../../maintenancePrediction.service';
import type { MaintenanceTaskWorkflowInput } from './commandInputs';

/** One forecast need. Its row opens to its details in the app, whether or not there is something to press. */
export const MAINTENANCE_FORECAST_ENTITY_TYPE = 'MAINTENANCE_FORECAST';
/** Opens the ordinary task form, filled in from the forecast. Nothing is saved until the task is confirmed (FRD v1.670). */
export const MAINTENANCE_FORECAST_ADD_ACTION = {
  id: 'maintenance-forecast-add', label: 'Add to maintenance', message: 'Add this expected maintenance to my tasks.',
} as const;

const FREQUENCY_BY_MONTHS: Readonly<Record<number, RecurrenceFrequency>> = {
  1: RecurrenceFrequency.MONTHLY, 3: RecurrenceFrequency.QUARTERLY, 6: RecurrenceFrequency.SEMI_ANNUALLY, 12: RecurrenceFrequency.ANNUALLY,
};
const PRIORITY: Readonly<Record<number, MaintenanceTaskPriority>> = { 5: MaintenanceTaskPriority.URGENT, 4: MaintenanceTaskPriority.HIGH, 3: MaintenanceTaskPriority.MEDIUM };

/** The form's starting values. A date that has already passed becomes today: the task is about doing it now. */
export function forecastTaskPrefill(need: ForecastObligationDTO, today: string): Partial<MaintenanceTaskWorkflowInput> {
  const expected = need.predictedDate.toISOString().slice(0, 10);
  const frequency = need.intervalMonths ? FREQUENCY_BY_MONTHS[need.intervalMonths] : undefined;
  return {
    title: (need.inventoryItem ? `${need.taskName} for ${need.inventoryItem.name}` : need.taskName).slice(0, 160),
    priority: PRIORITY[need.priority] ?? MaintenanceTaskPriority.LOW,
    nextDueDate: expected < today ? today : expected,
    isRecurring: Boolean(frequency), frequency,
    inventoryItemId: need.inventoryItem?.id,
    description: need.reasoning?.slice(0, 1000) || undefined,
  };
}

type OpenTask = { title: string; forecastRule?: string | null; inventoryItemId: string | null };

/** A need already has a task when an open one for the same item was made for it, whatever it is called now. */
export const forecastHasTask = (need: Pick<ForecastObligationDTO, 'taskName' | 'inventoryItem'>, tasks: OpenTask[]) => Boolean(need.inventoryItem)
  && tasks.some((task) => task.inventoryItemId === need.inventoryItem!.id && taskMeetsNeed(task, need.taskName));

/** Null when they could not be read: then nothing is offered, so the same task is never added twice by mistake. */
export async function openTasksForItems(propertyId: string): Promise<OpenTask[] | null> {
  try {
    return await prisma.propertyMaintenanceTask.findMany({
      where: {
        propertyId, inventoryItemId: { not: null },
        // A finished repeating task comes back by itself, so it still covers the need.
        OR: [{ status: { notIn: ['COMPLETED', 'CANCELLED'] } }, { status: 'COMPLETED', isRecurring: true, frequency: { not: null }, nextDueDate: { not: null }, seasonalChecklistItemId: null }],
      },
      select: { title: true, forecastRule: true, inventoryItemId: true },
    });
  } catch (error) {
    logger.warn({ err: error, propertyId }, 'Forecast rows shown without "Add to maintenance"');
    return null;
  }
}

/** Every recorded item a task can be for, each with its room; the app's list is searched. Null when they could not be read, which is not the same as having none. */
export async function taskItemOptions(propertyId: string): Promise<Array<{ label: string; value: string }> | null> {
  try {
    const items = await prisma.inventoryItem.findMany({
      where: { propertyId, ...visibleInventoryItemWhere() }, select: { id: true, name: true, room: { select: { name: true } } }, orderBy: { name: 'asc' },
    });
    return items.map((item) => ({ label: item.room?.name ? `${item.name} (${item.room.name})` : item.name, value: item.id }));
  } catch (error) {
    logger.warn({ err: error, propertyId }, 'Task form shown without the item choice');
    return null;
  }
}
