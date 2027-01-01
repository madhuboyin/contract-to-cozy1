// SU-55: attach a Home Record (a manual, warranty, receipt …) to one inventory item, in Ask. Typed ("Attach the furnace manual to my furnace."): the message's words only
// narrow two lists of THIS home's current items and active Home Records; the person chooses one of each, reviews, and confirms. Nothing is chosen by list order, by title
// similarity alone or across homes, and nothing is linked before the confirmation. The link is written through homeRecordsService.addLink, the service the Home Records
// link route uses, which checks the record is active and visible to the person's role and the item belongs to this home. Confirmation-gated, CONTRIBUTOR floor.
import { createHash } from 'node:crypto';
import { HouseholdRole } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { APIError } from '../../../middleware/error.middleware';
import { type AskCaptureRequest, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { registerConfirmCapabilityHandler, type ConfirmCapabilityContext, type ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { visibleRecordWhere } from '../../homeRecordsAccess';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import { homeRecordsService } from '../../homeRecords.service';
import {
  INVENTORY_RECORD_LINK_CAPTURE_KEY, INVENTORY_RECORD_LINK_OPERATION, InventoryRecordLinkAnswerSchema, RECORD_LINK_LAUNCH_MESSAGE, narrowByWords, parseRecordLinkMessage, recordLinkPurposeOf,
  type InventoryRecordLinkAnswer, type RecordLinkPurpose, type RecordLinkRequest,
} from '../support/inventoryRecordLink';

type Launch = CreateAskExecutionRequest['launchContext'];
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const writeError = (message: string, code: string) => Object.assign(new Error(message), { code });
const MAX_OPTIONS = 25;
/** Started from a record, no words narrow the items, so every item that fits a form is offered. */
const MAX_ITEMS_FROM_RECORD = 100;
const PURPOSE_WORD: Record<RecordLinkPurpose, string> = { MANUAL: 'manual', WARRANTY: 'warranty', RECEIPT: 'receipt', ATTACHMENT: 'record' };

const boundary = (title: string, body: string, status: 'BLOCKED' | 'NOT_APPLICABLE', reasonCode: string): AskOperationResult => ({
  status, reasonCode, suggestions: [],
  blocks: [{ type: 'BOUNDARY', id: 'inventory-record-link-boundary', title, body, severity: 'INFO', suggestions: ['Show my home inventory', 'Show my documents'] }],
});

interface ItemRow { id: string; name: string; category: string; updatedAt: Date; room: { name: string } | null }
interface RecordRow { id: string; title: string; description: string | null; recordType: string; updatedAt: Date; currentVersionId: string | null }

async function currentItems(propertyId: string): Promise<ItemRow[]> {
  return prisma.inventoryItem.findMany({
    where: { propertyId, ...visibleInventoryItemWhere() }, orderBy: { name: 'asc' },
    select: { id: true, name: true, category: true, updatedAt: true, room: { select: { name: true } } },
  }) as unknown as ItemRow[];
}
async function activeRecords(propertyId: string, role: HouseholdRole): Promise<RecordRow[]> {
  return prisma.propertyRecord.findMany({
    where: { propertyId, lifecycleStatus: 'ACTIVE', ...visibleRecordWhere(role) }, orderBy: { updatedAt: 'desc' },
    select: { id: true, title: true, description: true, recordType: true, updatedAt: true, currentVersionId: true },
  }) as unknown as RecordRow[];
}

/** The candidates the form offers, narrowed by the message's words. The form and its answer are bound to exactly this set. */
async function candidates(propertyId: string, role: HouseholdRole, request: RecordLinkRequest) {
  const items = narrowByWords(await currentItems(propertyId), (item) => `${item.name} ${item.category.replace(/_/g, ' ')} ${item.room?.name ?? ''}`, request.itemWords);
  const records = (await activeRecords(propertyId, role)).filter((record) => !request.recordId || record.id === request.recordId);
  if (request.recordId) return { items: items.rows.slice(0, MAX_ITEMS_FROM_RECORD), itemsNarrowed: false, records, recordsNarrowed: false };
  const kind = narrowByWords(records, (record) => `${recordLabel(record)} ${record.description ?? ''} ${record.recordType.replace(/_/g, ' ')}`, request.recordWord === 'record' || request.recordWord === 'document' || request.recordWord === 'file' ? [] : [request.recordWord]);
  const named = narrowByWords(kind.rows, (record) => `${recordLabel(record)} ${record.description ?? ''}`, request.recordQualifiers);
  return { items: items.rows.slice(0, MAX_OPTIONS), itemsNarrowed: items.narrowed, records: named.rows.slice(0, MAX_OPTIONS), recordsNarrowed: kind.narrowed };
}

export const recordLinkFormVersion = (itemIds: readonly string[], recordIds: readonly string[]) => sha(`inventory-record-link:${[...itemIds].sort().join(',')}|${[...recordIds].sort().join(',')}`);
export const recordLinkConfirmVersion = (item: { id: string; updatedAt: Date }, record: { id: string; updatedAt: Date }) => sha(`inventory-record-link:${item.id}:${item.updatedAt.toISOString()}:${record.id}:${record.updatedAt.toISOString()}`);
// A record saved under its file name ("manual_furnace_carrier_59mn7") reads as an internal code to the answer check, which replaced the whole success receipt
// with "details could not be shown" (prod re-run 2026-12-15). Ask shows the title with its underscores as spaces; the record itself is not renamed.
const recordLabel = (record: { title: string }) => record.title.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
const itemLabel = (item: ItemRow) => `${item.name}${item.room?.name ? ` (${item.room.name})` : ' (Whole home or no room)'}`;

function captureRequest(items: ItemRow[], records: RecordRow[], request: RecordLinkRequest, version: string): AskCaptureRequest {
  const from = request.recordId ? records[0] : null;
  return {
    requirementId: 'inventory-record-link-inputs', captureKey: INVENTORY_RECORD_LINK_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
    title: from ? `Link “${recordLabel(from)}”` : `Attach a ${PURPOSE_WORD[request.purpose]} to an item`, question: from ? 'Which item does it belong to?' : `Which item, and which ${PURPOSE_WORD[request.purpose]}?`,
    helpText: from ? 'Nothing is linked until you confirm.' : 'Choose the exact item and the exact Home Record. Ask never picks one for you, and nothing is linked until you confirm.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'itemId', label: 'Item', required: true, inputSchema: { type: 'SINGLE_SELECT', options: items.map((item) => ({ label: itemLabel(item), value: item.id })) } },
      ...(from ? [] : [{ key: 'recordId', label: 'Home Record', required: true, inputSchema: { type: 'SINGLE_SELECT', options: records.map((record) => ({ label: recordLabel(record), value: record.id })) } }]),
    ] } as unknown as AskCaptureRequest['inputSchema'],
    currentAnswer: {}, allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: 'Used to prepare this link; nothing is linked until you confirm', confirmationText: null,
    expectedContextVersion: version,
  };
}

export interface RecordLinkLaunch { request: RecordLinkRequest; itemIds: string[]; recordIds: string[] }

/** The typed request: the form (or a plain reason nothing can be linked), and, with the person's answer, the confirmation. */
export async function inventoryRecordLinkResult(userId: string, propertyId: string, request: RecordLinkRequest, submitted?: { answer: InventoryRecordLinkAnswer; launch: RecordLinkLaunch }): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) return boundary('A contributor or owner is needed', 'Only a contributor or owner can attach a record to an item. Nothing was changed.', 'BLOCKED', 'INVENTORY_RECORD_LINK_PERMISSION_REQUIRED');
  const found = await candidates(propertyId, access.role, request);
  if (!found.items.length) return boundary('No items to attach it to', 'This home has no inventory items yet. Add the item first, then attach the record. Nothing was changed.', 'NOT_APPLICABLE', 'INVENTORY_RECORD_LINK_NO_ITEMS');
  if (!found.records.length && request.recordId) return boundary('That document is no longer available', 'It may have been archived or removed. Nothing was changed.', 'NOT_APPLICABLE', 'INVENTORY_RECORD_LINK_RECORD_UNAVAILABLE');
  if (!found.records.length) return boundary('No Home Records to attach', `This home has no Home Records you can attach. Save the ${PURPOSE_WORD[request.purpose]} to your Home Records first. Nothing was changed.`, 'NOT_APPLICABLE', 'INVENTORY_RECORD_LINK_NO_RECORDS');
  const itemIds = found.items.map((item) => item.id); const recordIds = found.records.map((record) => record.id);
  const version = recordLinkFormVersion(itemIds, recordIds);
  const launch: RecordLinkLaunch = { request, itemIds, recordIds };
  if (!submitted) {
    const itemNote = found.itemsNarrowed ? `${found.items.length === 1 ? 'One item matches' : `${found.items.length} items match`} “${request.itemWords.join(' ')}”` : `No item is named “${request.itemWords.join(' ')}”, so every item is listed`;
    const recordNote = found.recordsNarrowed ? `${found.records.length === 1 ? 'one Home Record is' : `${found.records.length} Home Records are`} titled as a ${request.recordWord}` : `no Home Record is titled as a ${request.recordWord}, so every active record is listed`;
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'INVENTORY_RECORD_LINK_INPUT_REQUIRED', contextVersion: version, parameters: { recordLinkLaunch: launch },
      blocks: [{ type: 'SUMMARY', id: 'inventory-record-link-input', title: request.recordId ? `Link “${recordLabel(found.records[0])}” to an item` : `Attach a ${PURPOSE_WORD[request.purpose]} to an item`, body: request.recordId ? 'Choose the item it belongs to. Nothing is linked until you confirm.' : `${itemNote}; ${recordNote}. Choose one of each. Nothing is linked until you confirm.`, tone: 'DEFAULT', actions: [] }],
      captureRequests: [captureRequest(found.items, found.records, request, version)], suggestions: [],
    };
  }
  // The answer must be one of the options this form offered, and both must still be current.
  if (submitted.launch.itemIds.join(',') !== itemIds.join(',') || submitted.launch.recordIds.join(',') !== recordIds.join(',')) {
    throw writeError('Your items or Home Records changed while this form was open. Ask again to see the current ones.', 'ASK_CONTEXT_VERSION_CONFLICT');
  }
  const item = found.items.find((candidate) => candidate.id === submitted.answer.itemId);
  const record = found.records.find((candidate) => candidate.id === (request.recordId ?? submitted.answer.recordId));
  if (!item || !record) return boundary('Choose from the list', 'That item or record is not one of the options offered for this home. Nothing was changed.', 'NOT_APPLICABLE', 'INVENTORY_RECORD_LINK_OPTION_UNAVAILABLE');
  const already = await prisma.propertyRecordLink.findFirst({ where: { recordId: record.id, entityType: 'INVENTORY_ITEM', entityId: item.id, purpose: request.purpose }, select: { id: true } });
  if (already) {
    return {
      status: 'COMPLETED', reasonCode: 'INVENTORY_RECORD_ALREADY_LINKED', suggestions: [],
      blocks: [{ type: 'WORKFLOW_PROGRESS', id: `inventory-record-link-${item.id}`, title: 'Already attached', status: 'COMPLETED', description: `“${recordLabel(record)}” is already attached to ${item.name} as its ${PURPOSE_WORD[request.purpose]}. Nothing was changed.`, details: [{ label: 'Item', value: itemLabel(item) }, { label: 'Home Record', value: recordLabel(record) }], actions: [] }],
    };
  }
  const confirmVersion = recordLinkConfirmVersion(item, record);
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INVENTORY_RECORD_LINK_CONFIRMATION_REQUIRED', contextVersion: confirmVersion,
    parameters: { recordLinkLaunch: launch, recordLinkItemId: item.id, recordLinkRecordId: record.id, recordLinkPurpose: request.purpose, recordLinkVersion: confirmVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'inventory-record-link-review', title: `Attach “${recordLabel(record)}” to ${item.name}`, body: 'Nothing has changed yet. Confirm to attach this Home Record to the item.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `inventory-record-link-${item.id}-${record.id}-1`, version: 1, title: `Attach this ${PURPOSE_WORD[request.purpose]}?`,
      description: 'The record stays in your Home Records and is linked to this item. The item and the record are not otherwise changed.',
      fields: [{ label: 'Item', value: itemLabel(item) }, { label: 'Home Record', value: recordLabel(record) }, { label: 'Attached as', value: PURPOSE_WORD[request.purpose] }],
      editableFields: [], confirmLabel: `Attach ${PURPOSE_WORD[request.purpose]}`, consentText: 'I confirm this record belongs to this item.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function confirmInventoryRecordLink(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw writeError('A contributor or owner is required to attach a record.', 'ASK_PERMISSION_REQUIRED');
  const itemId = typeof parameters.recordLinkItemId === 'string' ? parameters.recordLinkItemId : null;
  const recordId = typeof parameters.recordLinkRecordId === 'string' ? parameters.recordLinkRecordId : null;
  const purpose = parameters.recordLinkPurpose as RecordLinkPurpose | undefined;
  if (!itemId || !recordId || !purpose || !(purpose in PURPOSE_WORD)) throw writeError('The selection is invalid.', 'ASK_CONFIRMATION_NOT_ACTIVE');
  const item = (await currentItems(execution.propertyId)).find((row) => row.id === itemId);
  const record = (await activeRecords(execution.propertyId, access.role)).find((row) => row.id === recordId);
  if (!item || !record) throw writeError('That item or record is no longer available for this home.', 'ASK_CONFIRMATION_NOT_ACTIVE');
  if (parameters.recordLinkVersion !== recordLinkConfirmVersion(item, record)) throw writeError('The item or the record changed while this confirmation was open. Review it again.', 'ASK_CONTEXT_VERSION_CONFLICT');
  const existing = await prisma.propertyRecordLink.findFirst({ where: { recordId, entityType: 'INVENTORY_ITEM', entityId: itemId, purpose }, select: { id: true } });
  let linkId = existing?.id ?? null;
  if (!linkId) {
    try {
      const link = await homeRecordsService.addLink({ propertyId: execution.propertyId, recordId, userId, role: access.role, entityType: 'INVENTORY_ITEM', entityId: itemId, purpose, label: `${item.name} ${PURPOSE_WORD[purpose]}` });
      linkId = link.id;
    } catch (error) {
      if (error instanceof APIError && error.statusCode < 500) throw writeError(error.message, 'ASK_CONFIRMATION_NOT_ACTIVE');
      throw error;
    }
  }
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: existing ? 'INVENTORY_RECORD_ALREADY_LINKED' : 'INVENTORY_RECORD_LINKED', suggestions: [],
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `inventory-record-link-${itemId}`, title: existing ? 'Already attached' : `${PURPOSE_WORD[purpose].charAt(0).toUpperCase()}${PURPOSE_WORD[purpose].slice(1)} attached`, status: 'COMPLETED',
      description: `“${recordLabel(record)}” is attached to ${item.name}. It stays in your Home Records.`,
      details: [{ label: 'Item', value: itemLabel(item) }, { label: 'Home Record', value: recordLabel(record) }, { label: 'Attached as', value: PURPOSE_WORD[purpose] }], actions: [],
    }],
  };
  return { result, artifactType: 'PROPERTY_RECORD_LINK', artifactId: linkId as string, refreshedExecutions: [] };
}

registerCapabilityHandler('inventory.record-link', async (envelope) => {
  const launch = envelope.launchContext as Launch;
  if (envelope.message === RECORD_LINK_LAUNCH_MESSAGE && envelope.propertyId && launch?.surface !== 'ASK_REFRESH' && launch?.entityType === 'PROPERTY_RECORD' && launch.entityId) {
    const access = await ensurePropertyAccess(envelope.userId, envelope.propertyId);
    const record = (await activeRecords(envelope.propertyId, access.role)).find((row) => row.id === launch.entityId);
    return inventoryRecordLinkResult(envelope.userId, envelope.propertyId, { recordWord: 'record', recordQualifiers: [], itemWords: [], purpose: recordLinkPurposeOf(record?.recordType ?? ''), recordId: launch.entityId });
  }
  const request = launch?.surface === 'ASK_REFRESH' ? null : parseRecordLinkMessage(envelope.message);
  if (!request || !envelope.propertyId) return boundary('Say which record and which item', 'For example: “Attach the furnace manual to my furnace.” Nothing was changed.', 'NOT_APPLICABLE', 'INVENTORY_RECORD_LINK_NOT_UNDERSTOOD');
  return inventoryRecordLinkResult(envelope.userId, envelope.propertyId, request);
});
registerConfirmCapabilityHandler('inventory.record-link', confirmInventoryRecordLink);

export { INVENTORY_RECORD_LINK_OPERATION };
