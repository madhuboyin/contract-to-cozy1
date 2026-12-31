// One recorded item (an appliance, a system, any inventory item) with everything the home record knows about it, for the mobile app's card.
// Read-only: it computes no advice and writes nothing. Each part is read on its own, so one that fails is `null` ("could not be read") and
// never looks like "none recorded".
import type { HouseholdRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { APIError } from '../middleware/error.middleware';
import { INVENTORY_EDIT_MESSAGE, inventoryCategoryLabel, inventoryMissingFacts } from './ask/handlers/inventory.handler';
import { WARRANTY_ADD_MESSAGE } from './ask/handlers/homeRecordWrites.handler';
import { warrantyStatus, type WarrantyRecord, type WarrantyStatusKey } from './ask/handlers/warranties.handler';
import { ITEM_DOCUMENTS_MESSAGE } from './ask/support/roomDetailCommand';
import { safeTimezone } from './ask/support/propertyContext';
import { warrantyName } from './ask/support/warrantyName';
import { linkedRecordsByEntity } from './entityLinkedRecords.service';
import { readItemHistory } from './itemHistory.service';
import { readItemLifecycle } from './itemLifecycle';
import { isGenericApplianceRepairReplaceEligible } from './repairReplaceEligibility';
import { visibleInventoryItemWhere } from './riskAssetApplicability';
import { formatAskMaintenanceTitle } from './ask/askMaintenancePresentation';
import { maintenanceHowTo, type MaintenanceHowTo } from './ask/support/maintenanceHowTo';
import { homeDate, openTaskStatus, stateOf, type OpenTaskStatus } from './roomTaskStatus.service';

/** A question or change Ask already handles, about this item. The app sends it as it is. */
export interface ItemCardAsk { label: string; message: string; operationId: string; entityType?: 'INVENTORY_ITEM' | 'MAINTENANCE_TASK'; entityId?: string }

type CardDocument = { kind: 'record' | 'legacy'; id: string; title: string };
/** One open task and what can be done with it. */
export interface ItemCardTask { id: string; title: string; state: ReturnType<typeof stateOf>; timing: string; asks: ItemCardAsk[]; howTo: MaintenanceHowTo | null }
/** `documents` null: they could not be read. */
export interface ItemCardEvent { id: string; title: string; date: string; repair: boolean; note: string | null; cost: string | null; documents: CardDocument[] | null }

/** Newest first. `more` is how many are older than the ones sent; `next` asks for them (getItemCardHistory). */
export interface ItemCardHistory { items: ItemCardEvent[]; more: number; next: string | null }

export interface ItemCard {
  id: string;
  name: string;
  /** "Appliance", "Kitchen": what it is and where. */
  about: string[];
  facts: Array<{ label: string; value: string }>;
  /** Details the record does not have yet. */
  missing: string[];
  /** `share`: how much of its expected life has gone, 0 to 1. */
  life: { text: string; past: boolean; share: number | null } | null;
  recalls: Array<{ id: string; title: string; hazard: string | null; confirmed: boolean }> | null;
  warranties: Array<{ id: string; name: string; status: WarrantyStatusKey; timing: string }> | null;
  /** The person chose not to track cover for this item. */
  coverNotNeeded: boolean;
  /** `all`: every open task, soonest first, however far off. */
  tasks: (OpenTaskStatus & { all: ItemCardTask[] }) | null;
  history: ItemCardHistory | null;
  documents: CardDocument[] | null;
  advice: { verdict: string; summary: string | null; asOf: string } | null;
  asks: { recall: ItemCardAsk | null; warranty: ItemCardAsk | null; repairOrReplace: ItemCardAsk | null; save: ItemCardAsk | null; edit: ItemCardAsk | null; documents: ItemCardAsk | null };
}

/** Far more than most items collect. Older ones are asked for a page at a time. */
const HISTORY_PAGE = 200;
/** Saving is offered from the middle of its expected life: near the end there is little time left to spread the cost. */
const SAVE_FROM_SHARE = 0.5;
const VERDICTS: Record<string, string> = {
  REPLACE_NOW: 'Replace it now', REPLACE_SOON: 'Plan to replace it soon', REPAIR_AND_MONITOR: 'Repair it and keep an eye on it', REPAIR_ONLY: 'Repair it',
};
/** Best cover first: one that is in force says more than one that ended. */
const COVER_ORDER: WarrantyStatusKey[] = ['ACTIVE', 'EXPIRING', 'STARTS_LATER', 'NEEDS_REVIEW', 'EXPIRED'];

export function warrantyTiming(status: WarrantyStatusKey, record: Pick<WarrantyRecord, 'startDate' | 'expiryDate'>, timeZone: string): string {
  if (status === 'NEEDS_REVIEW') return 'Its dates need a look';
  if (status === 'STARTS_LATER') return `Starts ${homeDate(record.startDate, timeZone)}`;
  return `${status === 'EXPIRED' ? 'Ended' : 'Until'} ${homeDate(record.expiryDate, timeZone)}`;
}

/** A date recorded only to the month or year is never shown as a day. */
function recordedDate(value: Date | null, precision: string | null, timeZone: string): string | null {
  if (!value) return null;
  if (precision === 'YEAR') return String(value.getUTCFullYear());
  if (precision === 'MONTH') return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(value);
  if (precision && precision !== 'EXACT_DATE') return `About ${value.getUTCFullYear()}`;
  return homeDate(value, timeZone);
}

/**
 * Its age, from the purchase date, against the end of life recorded for it, or else the expected life every other surface uses. The recorded
 * date wins because Ask's inventory rows already say "Past expected life" from it.
 */
export function lifeOf(item: Parameters<typeof readItemLifecycle>[0] & { expectedExpiryDate?: Date | null }, now: Date, timeZone: string): ItemCard['life'] {
  const life = readItemLifecycle(item, now);
  const end = item.expectedExpiryDate ?? null;
  const past = end ? end < now : life?.stage === 'PAST_EXPECTED_LIFE';
  const until = end && (past ? `Past its expected life (${homeDate(end, timeZone)}).` : `Expected to last until about ${homeDate(end, timeZone)}.`);
  if (!life) return until ? { text: until, past, share: null } : null;
  const years = Math.floor(life.ageYears);
  const age = years < 1 ? 'Less than a year old' : `About ${years} ${years === 1 ? 'year' : 'years'} old`;
  const span = end ? end.getTime() - life.start.getTime() : 0;
  const share = past ? 1 : span > 0 ? (now.getTime() - life.start.getTime()) / span : life.ageYears / life.lifeYears;
  return { text: `${age}. ${until ?? `This kind usually lasts about ${life.lifeYears} years.`}`, past, share: Math.min(1, share) };
}

const moneyOf = (amount: { toString(): string } | null, currency: string | null) => {
  const value = amount === null ? 0 : Number(amount.toString());
  return value > 0 ? new Intl.NumberFormat('en-US', { style: 'currency', currency: currency ?? 'USD' }).format(value).replace(/\.00$/, '') : null;
};

const centsOf = (cents: number | null | undefined, currency: string | null) => (cents ? moneyOf(cents / 100, currency) : null);

/** What was done to it, newest first, with what it cost and the invoice or photo kept with it. */
/** Purchase entries were titled with the kind of appliance guessed from the name: "Purchased: Washer Dryer" on a washer. Here it is this item. */
const purchaseTitle = (event: { type: string; title: string }, itemName: string) => (event.type === 'PURCHASE' && event.title.startsWith('Purchased: ') ? `Purchased: ${itemName}` : event.title);

async function readHistory(input: { userId: string; propertyId: string; itemId: string; role: HouseholdRole; timeZone: string; taskIds?: string[]; after?: string; itemName: string }): Promise<ItemCardHistory> {
  const { propertyId, itemId, role, timeZone } = input;
  const { events, more, next } = await readItemHistory({ ...input, take: HISTORY_PAGE });
  const records = await linkedRecordsByEntity({ propertyId, entityType: 'HOME_EVENT', entityIds: events.map((event) => event.id), role }).catch((error: unknown) => {
    logger.warn({ error, propertyId, itemId, part: 'history documents' }, '[item-card] a part could not be read');
    return null;
  });
  return {
    items: events.map((event) => ({
      id: event.id, title: purchaseTitle(event, input.itemName), date: recordedDate(event.occurredAt, event.datePrecision, timeZone)!, repair: event.type === 'REPAIR',
      note: event.summary?.trim() || null, cost: moneyOf(event.amount, event.currency),
      documents: records && [
        ...(records.get(event.id) ?? []).map((record) => ({ kind: 'record' as const, id: record.recordId, title: record.title })),
        ...event.documents.map(({ document }) => ({ kind: 'legacy' as const, id: document.id, title: document.name })),
      ],
    })),
    more, next,
  };
}

/** The entries older than the ones a card, or an earlier page, already has. */
export async function getItemCardHistory(userId: string, propertyId: string, itemId: string, role: HouseholdRole, after: string): Promise<ItemCardHistory> {
  const item = await prisma.inventoryItem.findFirst({ where: { AND: [{ id: itemId, propertyId }, visibleInventoryItemWhere()] }, select: { name: true, property: { select: { timezone: true } } } });
  if (!item) throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');
  return readHistory({ userId, propertyId, itemId, role, timeZone: safeTimezone(item.property.timezone), after, itemName: item.name });
}

export async function getItemCard(userId: string, propertyId: string, itemId: string, role: HouseholdRole, now = new Date()): Promise<ItemCard> {
  const item = await prisma.inventoryItem.findFirst({
    where: { AND: [{ id: itemId, propertyId }, visibleInventoryItemWhere()] },
    select: {
      id: true, name: true, assetType: true, category: true, condition: true, brand: true, manufacturer: true, model: true, modelNumber: true, serialNo: true, serialNumber: true,
      installedOn: true, installedOnPrecision: true, purchasedOn: true, purchasedOnPrecision: true, lastServicedOn: true, expectedExpiryDate: true, insurancePolicyId: true,
      purchaseCostCents: true, replacementCostCents: true, currency: true, notes: true,
      coverageNotRequired: true, coverageEvidenceStatus: true, room: { select: { name: true } }, property: { select: { timezone: true } },
      documents: { select: { id: true, name: true }, orderBy: { createdAt: 'desc' } },
    },
  });
  if (!item) throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');
  const timeZone = safeTimezone(item.property.timezone);
  const about = { propertyId, inventoryItemId: itemId };
  const part = <T>(name: string, read: Promise<T>): Promise<T | null> =>
    read.catch((error: unknown) => { logger.warn({ error, propertyId, itemId, part: name }, '[item-card] a part could not be read'); return null; });

  // Finished ones too: their history is found through them.
  const itemTasks = part('tasks', prisma.propertyMaintenanceTask.findMany({ where: about, select: { id: true, title: true, nextDueDate: true, status: true } }));
  const [recalls, warrantyRows, everyTask, history, linked, analysis] = await Promise.all([
    part('recalls', prisma.recallMatch.findMany({
      where: { ...about, status: { in: ['OPEN', 'NEEDS_CONFIRMATION'] }, recall: { status: 'ACTIVE' } },
      select: { id: true, status: true, recall: { select: { title: true, hazard: true } } }, orderBy: { createdAt: 'desc' },
    })),
    // Its own warranties, and a whole-home plan marked as covering it.
    part('warranties', prisma.warranty.findMany({
      where: { propertyId, OR: [{ inventoryItemId: itemId }, { applicabilities: { some: { inventoryItemId: itemId, status: 'COVERED' } } }] },
    })),
    itemTasks,
    // Without its tasks some of the history would be missing with nothing to show for it.
    itemTasks.then((tasks) => tasks && part('history', readHistory({ userId, propertyId, itemId, role, timeZone, taskIds: tasks.map((task) => task.id), itemName: item.name }))),
    part('documents', linkedRecordsByEntity({ propertyId, entityType: 'INVENTORY_ITEM', entityIds: [itemId], role }).then((byItem) => byItem.get(itemId) ?? [])),
    // The last saved answer that still matches the item's facts, for the person whose analysis it is (as replaceRepairAnalysis.getLatestForItem).
    // Heating and cooling have their own decision, so a general analysis of one is never shown as advice.
    part('advice', item.category === 'HVAC' ? Promise.resolve(null) : prisma.replaceRepairAnalysis.findFirst({
      where: { ...about, currentMarker: 'CURRENT', status: 'READY', homeownerProfile: { userId } }, orderBy: { computedAt: 'desc' },
      select: { verdict: true, summary: true, computedAt: true },
    })),
  ]);

  const warranties = warrantyRows?.map((row) => ({ row, status: warrantyStatus(row as unknown as WarrantyRecord, propertyId, now).key }))
    .sort((a, b) => COVER_ORDER.indexOf(a.status) - COVER_ORDER.indexOf(b.status) || b.row.expiryDate.getTime() - a.row.expiryDate.getTime())
    .map(({ row, status }) => ({ id: row.id, name: warrantyName(row.providerName), status, timing: warrantyTiming(status, row, timeZone) })) ?? null;
  const canEdit = role !== 'VIEWER';
  const tasks = everyTask?.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED') ?? null;
  const self = { entityType: 'INVENTORY_ITEM' as const, entityId: itemId };
  const fact = (label: string, value: string | null | undefined) => (value?.trim() ? [{ label, value: value.trim() }] : []);
  // A part that could not be read is not reported as missing.
  const missing = inventoryMissingFacts({
    ...item, homeRecordLinks: linked ?? ['unread'], linkedWarranties: warranties ?? ['unread'],
  });
  const life = lifeOf(item, now, timeZone);
  return {
    id: item.id, name: item.name, about: [inventoryCategoryLabel(item.category), item.room?.name].filter((v): v is string => Boolean(v)),
    facts: [
      ...fact('Brand', item.brand ?? item.manufacturer), ...fact('Model', item.model ?? item.modelNumber), ...fact('Serial number', item.serialNo ?? item.serialNumber),
      ...fact('Purchased', recordedDate(item.purchasedOn, item.purchasedOnPrecision, timeZone)), ...fact('Installed', recordedDate(item.installedOn, item.installedOnPrecision, timeZone)),
      ...fact('Last serviced', item.lastServicedOn ? homeDate(item.lastServicedOn, timeZone) : null),
      ...fact('Paid', centsOf(item.purchaseCostCents, item.currency)), ...fact('Cost to replace', centsOf(item.replacementCostCents, item.currency)),
      ...fact('Condition', item.condition === 'UNKNOWN' ? null : item.condition[0] + item.condition.slice(1).toLowerCase().replace(/_/g, ' ')),
      ...fact('Notes', item.notes),
    ],
    missing, life,
    recalls: recalls?.map((match) => ({ id: match.id, title: match.recall.title, hazard: match.recall.hazard, confirmed: match.status === 'OPEN' })) ?? null,
    warranties, coverNotNeeded: item.coverageNotRequired,
    tasks: tasks && {
      ...openTaskStatus(tasks, now, timeZone),
      all: [...tasks].sort((a, b) => (a.nextDueDate?.getTime() ?? Infinity) - (b.nextDueDate?.getTime() ?? Infinity) || a.title.localeCompare(b.title)).map((task) => {
        const state = stateOf(task.nextDueDate, now);
        const target = { entityType: 'MAINTENANCE_TASK' as const, entityId: task.id };
        return {
          id: task.id, title: formatAskMaintenanceTitle(task.title), state,
          timing: task.nextDueDate ? `${state === 'OVERDUE' ? 'Was due' : 'Due'} ${homeDate(task.nextDueDate, timeZone)}` : 'No due date',
          // The same two steps as the row in the maintenance answer; each is reviewed before anything is saved.
          asks: canEdit ? [
            { label: 'Complete', message: 'Complete this maintenance task.', operationId: 'MAINTENANCE_TASK_COMPLETE', ...target },
            { label: 'Reschedule', message: 'Reschedule this maintenance task.', operationId: 'MAINTENANCE_TASK_UPDATE', ...target },
          ] : [],
          howTo: maintenanceHowTo(task.title),
        };
      }),
    },
    history,
    documents: linked && [
      ...linked.map((record) => ({ kind: 'record' as const, id: record.recordId, title: record.title })),
      ...item.documents.map((document) => ({ kind: 'legacy' as const, id: document.id, title: document.name })),
    ],
    advice: analysis && { verdict: VERDICTS[analysis.verdict], summary: analysis.summary, asOf: homeDate(analysis.computedAt, timeZone) },
    asks: {
      recall: recalls?.length ? { label: 'Review the recall', message: 'Show my open recall matches', operationId: 'RECALL_REVIEW' } : null,
      warranty: canEdit && warranties?.length === 0 && !item.coverageNotRequired
        ? { label: 'Add its warranty', message: WARRANTY_ADD_MESSAGE, operationId: 'CAPTURE_WARRANTY_CONFIRM', ...self } : null,
      repairOrReplace: item.category === 'HVAC' || isGenericApplianceRepairReplaceEligible(item)
        ? { label: 'Should I repair or replace it?', message: `Should I repair or replace ${item.name}?`, operationId: 'REPLACEMENT_GUIDANCE', ...self } : null,
      save: life && (life.past || (life.share ?? 0) >= SAVE_FROM_SHARE)
        ? { label: 'How much should I save?', message: `How much should I save to replace my ${item.name}?`, operationId: 'CAPITAL_ITEM_FUNDING_GOAL', ...self } : null,
      edit: canEdit ? { label: 'Edit details', message: INVENTORY_EDIT_MESSAGE, operationId: 'INVENTORY_ITEM_CORRECT', ...self } : null,
      documents: canEdit ? { label: 'Add or remove documents', message: ITEM_DOCUMENTS_MESSAGE, operationId: 'INVENTORY_ITEM_CORRECT', ...self } : null,
    },
  };
}
