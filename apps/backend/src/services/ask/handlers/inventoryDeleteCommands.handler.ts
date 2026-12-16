import { z } from 'zod';
import { createHash } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import type { CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import type { AskOperationResult } from '../askOperationRegistry';
import type { ConfirmCapabilityContext, ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { ensurePropertyAccess, exactEntityMatch } from '../askHandlerSupport';
import { inventoryItemContextVersion, roomContextVersion } from '../suggestedActions/domainVersions';
import { INVENTORY_DELETE_MESSAGE, ROOM_DELETE_MESSAGE } from '../support/inventoryDeleteCommand';
import { reconcileAskExecutionSideEffects } from '../execution/executeOperation';
import { receiptFollowUpAction } from '../support/receiptFollowUps';
import { InventoryService } from '../../inventory.service';
import { markCoverageAnalysisStale, markItemCoverageAnalysesStale } from '../../coverageAnalysis.service';
import { markReplaceRepairStale } from '../../replaceRepairAnalysis.service';
import { markRiskPremiumOptimizerStale } from '../../riskPremiumOptimizer.service';
import { markDoNothingRunsStale } from '../../doNothingSimulator.service';

const inventoryService = new InventoryService();

type Launch = CreateAskExecutionRequest['launchContext'];

const DeleteInputSchema = z.object({ kind: z.enum(['ITEM', 'ROOM']), id: z.string().min(1) });

const gone = (kind: 'item' | 'room'): AskOperationResult => ({
  status: 'NOT_APPLICABLE', reasonCode: kind === 'item' ? 'INVENTORY_DELETE_TARGET_MISSING' : 'ROOM_DELETE_TARGET_MISSING',
  blocks: [{ type: 'SUMMARY', id: `${kind}-delete-missing`, title: `That ${kind} is no longer available`, body: 'Nothing changed.', tone: 'CAUTION', actions: [] }], suggestions: [],
});

const confirmationFor = (kind: 'item' | 'room', id: string, name: string, description: string, fields: Array<{ label: string; value: string }>, expiresAt: Date) => ({
  confirmationId: `${kind}-delete-${id}-1`, version: 1, title: `Delete ${kind} "${name}"?`, description, fields, editableFields: [],
  confirmLabel: `Delete ${kind}`, consentText: `I authorize deleting this ${kind} from the shared home record.`, expiresAt: expiresAt.toISOString(),
});

// RI-50: the review names every record linked to the item and what deleting does to it. Kept-and-unlinked follows the schema's SetNull
// relations (documents, warranties, Home Timeline events, maintenance tasks); saved analyses are deleted with the item (Cascade).
const ITEM_DELETE_SELECT = {
  id: true, name: true, category: true, updatedAt: true, room: { select: { name: true } },
  _count: { select: { documents: true, linkedWarranties: true, homeEvents: true, maintenanceTasks: true, coverageAnalyses: true, replaceRepairAnalyses: true, warrantyApplicabilities: true } },
} as const;
type ItemDeleteCounts = { documents: number; linkedWarranties?: number; homeEvents?: number; maintenanceTasks?: number; coverageAnalyses?: number; replaceRepairAnalyses?: number; warrantyApplicabilities?: number };

function itemDeleteContextVersion(item: { id: string; updatedAt: Date; room?: { name: string } | null; _count: ItemDeleteCounts }): string {
  return createHash('sha256').update(JSON.stringify({
    item: inventoryItemContextVersion(item),
    room: item.room?.name ?? null,
    relationships: {
      documents: item._count.documents ?? 0,
      linkedWarranties: item._count.linkedWarranties ?? 0,
      homeEvents: item._count.homeEvents ?? 0,
      maintenanceTasks: item._count.maintenanceTasks ?? 0,
      coverageAnalyses: item._count.coverageAnalyses ?? 0,
      replaceRepairAnalyses: item._count.replaceRepairAnalyses ?? 0,
      warrantyApplicabilities: item._count.warrantyApplicabilities ?? 0,
    },
  })).digest('hex');
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function itemDeleteDisclosure(counts: ItemDeleteCounts): { description: string; fields: Array<{ label: string; value: string }> } {
  const n = (value?: number) => value ?? 0;
  const analyses = n(counts.coverageAnalyses) + n(counts.replaceRepairAnalyses) + n(counts.warrantyApplicabilities);
  const fields = [
    { label: 'Linked documents', value: n(counts.documents) ? `${n(counts.documents)}, kept in Home Records and unlinked` : 'None' },
    { label: 'Warranties', value: n(counts.linkedWarranties) ? `${plural(n(counts.linkedWarranties), 'warranty', 'warranties')}, kept and unlinked from this item` : 'None' },
    { label: 'Home Timeline history', value: n(counts.homeEvents) ? `${plural(n(counts.homeEvents), 'event')}, kept on the timeline and unlinked` : 'None' },
    { label: 'Maintenance tasks', value: n(counts.maintenanceTasks) ? `${plural(n(counts.maintenanceTasks), 'task')}, kept and unlinked` : 'None' },
    { label: 'Saved analyses', value: analyses ? `${plural(analyses, 'coverage or repair-or-replace analysis', 'coverage or repair-or-replace analyses')}, deleted with the item` : 'None' },
  ];
  const kept = n(counts.documents) + n(counts.linkedWarranties) + n(counts.homeEvents) + n(counts.maintenanceTasks);
  const description = [
    'This removes the item from the shared home inventory.',
    kept ? 'Its documents, warranties, history and tasks are kept but no longer linked to it.' : 'Nothing else is linked to it.',
    analyses ? 'Coverage and repair-or-replace analyses saved for this item are deleted with it; home-wide analyses are marked for refresh.' : 'Home-wide coverage analyses are marked for refresh.',
  ].join(' ');
  return { description, fields };
}

const TYPED_ROOM_DELETE_PATTERN = /^\s*(?:please\s+)?(?:delete|remove)\s+(?:the\s+|my\s+)?(?:[a-z0-9'\- ]{1,40}\s+)?room\b(?!\s+(?:checklist|item|plant|note|task)\b)/i;
const TYPED_INVENTORY_DELETE_PATTERN = /^\s*(?:please\s+)?(?:delete|remove)\s+(?:the\s+|my\s+)?(?:inventory\s+item\s+)?(?!.*(?:\broom\b|\bwarrant(?:y|ies)\b|\bpolic(?:y|ies)\b|\bchecklist\b|\btask\b|\bconversation\b|\bnote\b|\bpreference\b|\bevent\b|\bdocument\b|\bclaim\b|\bproject\b|\breminder\b))[a-z0-9'\- ]{2,50}[.!?]?\s*$/i;

export const isInventoryDeleteMessage = (message: string) => message.trim() === INVENTORY_DELETE_MESSAGE || TYPED_INVENTORY_DELETE_PATTERN.test(message);
export const isRoomDeleteMessage = (message: string) => message.trim() === ROOM_DELETE_MESSAGE || TYPED_ROOM_DELETE_PATTERN.test(message);

export async function inventoryDeleteResult(userId: string, propertyId: string, launch: Launch, message?: string): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);
  let item = launch?.entityId ? await prisma.inventoryItem.findFirst({
    where: { id: launch.entityId, propertyId }, select: ITEM_DELETE_SELECT,
  }) : null;
  if (!item && message) {
    const items = await prisma.inventoryItem.findMany({
      where: { propertyId }, select: ITEM_DELETE_SELECT, take: 200,
    });
    const matched = exactEntityMatch(items.map((row) => ({ ...row, title: row.name })), message, launch);
    item = matched ? items.find((row) => row.id === matched.id) ?? null : null;
  }
  if (!item) return gone('item');
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const contextVersion = itemDeleteContextVersion(item);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INVENTORY_DELETE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { inventoryDelete: { kind: 'ITEM', id: item.id }, inventoryItemId: item.id, inventoryDeleteContextVersion: contextVersion, sourceExecutionId: launch?.sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'inventory-delete-review', title: `Review deleting ${item.name}`, body: 'No shared-home record has changed yet. Deleting cannot be undone.', tone: 'CAUTION', actions: [] }],
    confirmation: (() => {
      const disclosure = itemDeleteDisclosure(item._count);
      return confirmationFor('item', item.id, item.name, disclosure.description,
        [{ label: 'Item', value: item.name }, ...(item.room?.name ? [{ label: 'Room', value: item.room.name }] : []), ...disclosure.fields], expiresAt);
    })(),
    suggestions: [],
  };
}

// RI-38 (owner ruling 2026-12-15, option a): a room that still holds inventory is never deleted, so no item is left without a room or moved
// without the homeowner choosing where. The answer names the items; nothing changes.
async function roomNotEmptyResult(propertyId: string, room: { id: string; name: string; _count: { items: number } }): Promise<AskOperationResult> {
  const items = await prisma.inventoryItem.findMany({ where: { propertyId, roomId: room.id }, select: { name: true }, orderBy: { name: 'asc' }, take: 10 });
  const names = items.map((item) => item.name);
  const more = room._count.items - names.length;
  const listed = names.length ? ` (${names.join(', ')}${more > 0 ? `, and ${more} more` : ''})` : '';
  return {
    status: 'NOT_APPLICABLE', reasonCode: 'ROOM_DELETE_HAS_ITEMS',
    parameters: { inventoryRoomId: room.id, roomItemCount: room._count.items },
    blocks: [{
      type: 'SUMMARY', id: 'room-delete-has-items', title: `${room.name} still has ${plural(room._count.items, 'item')}`,
      body: `A room is deleted only when it is empty, so no item is left without a room. Move ${room._count.items === 1 ? 'the item' : 'the items'}${listed} to another room or delete ${room._count.items === 1 ? 'it' : 'them'}, then ask again. Nothing changed.`,
      tone: 'CAUTION', actions: [],
    }],
    suggestions: [],
  };
}

export async function roomDeleteResult(userId: string, propertyId: string, launch: Launch, message?: string): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);
  let room = launch?.entityId ? await prisma.inventoryRoom.findFirst({
    where: { id: launch.entityId, propertyId }, select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true, _count: { select: { items: true } } },
  }) : null;
  if (!room && message) {
    const rooms = await prisma.inventoryRoom.findMany({
      where: { propertyId }, select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true, _count: { select: { items: true } } }, take: 200,
    });
    const matched = exactEntityMatch(rooms.map((row) => ({ ...row, title: row.name })), message, launch);
    room = matched ? rooms.find((row) => row.id === matched.id) ?? null : null;
  }
  if (!room) return gone('room');
  if (room._count.items > 0) return roomNotEmptyResult(propertyId, room);
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const contextVersion = roomContextVersion(room as never);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'ROOM_DELETE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { inventoryDelete: { kind: 'ROOM', id: room.id }, inventoryDeleteContextVersion: contextVersion, sourceExecutionId: launch?.sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'room-delete-review', title: `Review deleting ${room.name}`, body: 'No shared-home record has changed yet. Deleting cannot be undone.', tone: 'CAUTION', actions: [] }],
    confirmation: confirmationFor('room', room.id, room.name, 'The room is empty, so no inventory is affected. Dependent coverage analysis is marked for refresh.',
      [{ label: 'Room', value: room.name }, { label: 'Items in the room', value: 'None' }], expiresAt),
    suggestions: [],
  };
}

export async function confirmInventoryDelete(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult | null> {
  const { execution, userId, parameters } = ctx;
  const parsed = DeleteInputSchema.safeParse(parameters.inventoryDelete);
  if (!parsed.success) return null;
  const propertyId = execution.propertyId!;
  const { kind, id } = parsed.data;
  const item = kind === 'ITEM' ? await prisma.inventoryItem.findFirst({ where: { id, propertyId }, select: ITEM_DELETE_SELECT }) : null;
  const room = kind === 'ROOM' ? await prisma.inventoryRoom.findFirst({ where: { id, propertyId }, select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true, _count: { select: { items: true } } } }) : null;
  if (room && room._count.items > 0) throw Object.assign(new Error(`${room.name} now has ${plural(room._count.items, 'item')}. A room is deleted only when it is empty; nothing changed.`), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  const target = item ?? room;
  if (!target) throw Object.assign(new Error(`This ${kind === 'ITEM' ? 'item' : 'room'} is no longer available. It may have been deleted.`), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
  {
    const version = item ? itemDeleteContextVersion(item) : roomContextVersion(room as never);
    if (parameters.inventoryDeleteContextVersion !== version) throw Object.assign(new Error(item
      ? 'This item or its linked records changed while confirmation was open. Review the current deletion consequences and try again.'
      : 'This room changed while confirmation was open. Review it and try again.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' });
    if (item) {
      await inventoryService.deleteItem(propertyId, item.id);
      await markCoverageAnalysisStale(propertyId);
      await markItemCoverageAnalysesStale(propertyId, item.id);
      await markReplaceRepairStale(propertyId, item.id);
    } else {
      await inventoryService.deleteRoom(propertyId, id);
    }
    // The traditional DELETE controllers (not the services) mark these stale; repeat them for the same downstream effect.
    if (!item) await markCoverageAnalysisStale(propertyId);
    await markRiskPremiumOptimizerStale(propertyId);
    await markDoNothingRunsStale(propertyId);
  }
  const name = target.name;
  const label = kind === 'ITEM' ? 'Item' : 'Room';
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: kind === 'ITEM' ? 'INVENTORY_ITEM_DELETED' : 'ROOM_DELETED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `${kind.toLowerCase()}-deleted-${id}`, title: `${label} deleted`, status: 'COMPLETED',
      description: kind === 'ITEM' ? 'The item was removed from the home inventory. Linked records were kept and unlinked; home-wide analyses were marked for refresh.' : 'The empty room was removed.',
      details: [{ label, value: name }], actions: [receiptFollowUpAction(kind === 'ITEM' ? 'INVENTORY' : 'ROOMS')],
    }],
    suggestions: [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({ type: 'LIMITATION', id: `${kind.toLowerCase()}-delete-refresh-failed-${id}`, severity: 'CAUTION', title: 'Deleted; view could not refresh', body: `The ${label.toLowerCase()} was deleted. The result you were viewing could not refresh automatically -- ask "${kind === 'ITEM' ? 'Show my home inventory' : 'Show my rooms'}" to see the current state.` });
  }
  return { result, artifactType: kind === 'ITEM' ? 'INVENTORY_ITEM' : 'INVENTORY_ROOM', artifactId: id, refreshedExecutions: refresh.refreshedExecutions };
}
