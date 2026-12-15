// apps/backend/src/services/inventoryDraft.service.ts
import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';
import { applianceOracleService } from './applianceOracle.service';
import { logger } from '../lib/logger';
import { formatMajorApplianceType, inferMajorApplianceType, majorApplianceIdentityForCreate } from './majorAppliance.util';
import { emitPropertyChangeWithTransaction } from '../propertyChanges/propertyChange.service';
import type { Prisma } from '@prisma/client';

// Home Intelligence FRD §8.7 (HI-DOC-005), Phase 5 remediation item (d) —
// shared so confirmDraftToInventoryItem and bulkConfirm emit an identical
// PropertyChange shape for the same lifecycle transition.
async function emitInventoryDraftConfirmedChange(
  tx: Prisma.TransactionClient,
  params: { propertyId: string; draftId: string; itemId: string },
) {
  await emitPropertyChangeWithTransaction(tx, {
    propertyId: params.propertyId,
    sourceType: 'DOCUMENT',
    sourceEntityId: params.draftId,
    sourceRevision: 'CONFIRMED',
    changeType: 'SOURCE_LIFECYCLE_CHANGED',
    changedFactKeys: ['inventory.items'],
    canonicalReferences: [{ entityType: 'INVENTORY_ITEM', entityId: params.itemId }],
    occurredAt: new Date(),
    detectedAt: new Date(),
    confidence: 1,
    sourceHealth: 'CURRENT',
    signals: {
      homeownerRelevant: true,
      lifecycleAdvanced: true,
      propertyEffectConfirmed: true,
      urgentSafetyCondition: false,
      canonicalActionPriority: null,
    },
  });
}

/** Home systems a label can name. Checked only when the label is not one of the one-per-home appliances (majorAppliance.util). Order matters: a water heater
 *  label can mention "gas" or "heat"; "heat pump" is checked before "air conditioner" because heat-pump plates often say "air conditioner / heat pump". */
export const LABEL_SYSTEM_KINDS = {
  WATER_HEATER: { label: 'Water heater', category: 'PLUMBING', pattern: /\b(water\s*heater|tankless)\b/ },
  BOILER: { label: 'Boiler', category: 'HVAC', pattern: /\bboiler\b/ },
  FURNACE: { label: 'Furnace', category: 'HVAC', pattern: /\b(furnace|air\s*handler)\b/ },
  HEAT_PUMP: { label: 'Heat pump', category: 'HVAC', pattern: /\bheat\s*pump\b/ },
  AIR_CONDITIONER: { label: 'Air conditioner', category: 'HVAC', pattern: /\b(air\s*conditioner|condensing\s*unit|central\s*air)\b/ },
} as const;
export type LabelSystemKind = keyof typeof LABEL_SYSTEM_KINDS;
export function inferLabelSystemKind(text: string | null | undefined): LabelSystemKind | null {
  const normalized = String(text ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ');
  if (!normalized.trim()) return null;
  return (Object.keys(LABEL_SYSTEM_KINDS) as LabelSystemKind[]).find((kind) => LABEL_SYSTEM_KINDS[kind].pattern.test(normalized)) ?? null;
}

export class InventoryDraftService {
  async createDraftFromOcr(args: {
    propertyId: string;
    userId: string;
    // InventoryOcrSession.id (the single-label OCR scan), not
    // InventoryRoomScanSession.id — these are two distinct FK'd models on
    // InventoryDraftItem (sessionId vs. scanSessionId). This was previously
    // written into scanSessionId, a real foreign key to
    // InventoryRoomScanSession, which would reject an InventoryOcrSession id
    // as a constraint violation. Found and fixed while hardening this path
    // into the registered HI-DOC-003 promotion adapter.
    ocrSessionId: string;
    manufacturer?: string | null;
    modelNumber?: string | null;
    serialNumber?: string | null;
    upc?: string | null;
    sku?: string | null;
    confidenceJson?: any;
  }) {
    return prisma.inventoryDraftItem.create({
      data: {
        propertyId: args.propertyId,
        userId: args.userId,
        sessionId: args.ocrSessionId,
        status: 'DRAFT',

        manufacturer: args.manufacturer || null,
        modelNumber: args.modelNumber || null,
        serialNumber: args.serialNumber || null,
        upc: args.upc || null,
        sku: args.sku || null,

        // best-effort legacy sync (optional)
        brand: args.manufacturer || null,
        model: args.modelNumber || null,
        serialNo: args.serialNumber || null,

        confidenceJson: args.confidenceJson || {},
      },
    });
  }

  async listDrafts(propertyId: string, userId: string) {
    return prisma.inventoryDraftItem.findMany({
      where: { propertyId, userId, status: 'DRAFT' },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async dismissDraft(propertyId: string, userId: string, draftId: string) {
    const d = await prisma.inventoryDraftItem.findFirst({ where: { id: draftId, propertyId, userId } });
    if (!d) throw new APIError('Draft not found', 404, 'DRAFT_NOT_FOUND');

    return prisma.inventoryDraftItem.update({
      where: { id: draftId },
      data: { status: 'DISMISSED' },
    });
  }  
  async confirmDraftToInventoryItem(propertyId: string, userId: string, draftId: string) {
    const d = await prisma.inventoryDraftItem.findFirst({ where: { id: draftId, propertyId, userId } });
    if (!d) throw new APIError('Draft not found', 404, 'DRAFT_NOT_FOUND');
    if (d.status !== 'DRAFT') throw new APIError('Draft not in DRAFT state', 409, 'DRAFT_NOT_CONFIRMABLE');

    // Build technical specs from OCR draft data
    const technicalSpecs: Record<string, string | null> = {};
    if (d.manufacturer) technicalSpecs.manufacturer = d.manufacturer;
    if (d.modelNumber) technicalSpecs.modelNumber = d.modelNumber;
    if (d.serialNumber) technicalSpecs.serialNumber = d.serialNumber;
    if (d.upc) technicalSpecs.upc = d.upc;
    if (d.sku) technicalSpecs.sku = d.sku;

    const hasTechSpecs = Object.keys(technicalSpecs).length > 0;
    // Browser re-run 2026-12-15: a label draft has no name or category, so the item was named after its model number ("SHP78CM5N") and the
    // one-per-major-appliance rule never saw it. The appliance type comes from the name the person typed, else from the label's own text.
    const namedType = inferMajorApplianceType(d.name);
    const namedSystem = namedType ? null : inferLabelSystemKind(d.name);
    const session = !namedType && !d.category && d.sessionId
      ? await Promise.resolve().then(() => prisma.inventoryOcrSession.findUnique({ where: { id: d.sessionId as string }, select: { rawText: true } })).catch(() => null)
      : null;
    const labelType = namedType ?? inferMajorApplianceType(session?.rawText ?? null);
    // Browser re-run 2026-12-15 (later): a water-heater label is not one of the one-per-home appliances, so it was named "RHEEM XE50T10H45U0", filed as Other and
    // added beside the existing Water Heater. A home system named on the label (water heater, furnace, boiler, heat pump, air conditioner) names and files the item.
    const systemKind = labelType ? null : (namedSystem ?? inferLabelSystemKind(session?.rawText ?? null));
    const category = d.category || (labelType ? 'APPLIANCE' : systemKind ? LABEL_SYSTEM_KINDS[systemKind].category : null);
    const itemName = d.name || (labelType ? formatMajorApplianceType(labelType) : systemKind ? LABEL_SYSTEM_KINDS[systemKind].label : null)
      || [d.manufacturer, d.modelNumber].filter(Boolean).join(' ') || 'New item';
    const applianceIdentity = majorApplianceIdentityForCreate({ name: labelType ? formatMajorApplianceType(labelType) : itemName, category });

    // HI-DOC-003/005 promotion-adapter hardening: transactional (the item
    // create and draft-status transition previously ran as two independent
    // calls — a failure between them could leave a CONFIRMED-looking draft
    // with no item, or an orphaned item with a still-DRAFT source), with
    // durable OCR provenance (sourceOcrSessionId) and a PropertyChange
    // emission so dependent recommendations recompute.
    const item = await prisma.$transaction(async (tx) => {
      if (applianceIdentity) {
        const existing = await tx.inventoryItem.findUnique({
          where: { propertyId_sourceHash: { propertyId, sourceHash: applianceIdentity.sourceHash } },
          select: { id: true },
        });
        if (existing) throw new APIError(`A ${formatMajorApplianceType(applianceIdentity.type).toLowerCase()} is already in your inventory, so nothing was added. Add these details to that item instead.`, 409, 'APPLIANCE_ALREADY_EXISTS', { existingItemId: existing.id });
      }
      // The same physical item scanned twice: an identical serial number already on this home's inventory.
      const serial = (d.serialNumber || d.serialNo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (serial.length >= 4) {
        const sameSerial = (await tx.inventoryItem.findMany({
          where: { propertyId, OR: [{ serialNumber: { not: null } }, { serialNo: { not: null } }] }, select: { id: true, name: true, serialNumber: true, serialNo: true },
        })).find((row) => [row.serialNumber, row.serialNo].some((value) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') === serial));
        if (sameSerial) throw new APIError(`“${sameSerial.name}” already has this serial number, so nothing was added.`, 409, 'INVENTORY_ITEM_DUPLICATE_SERIAL', { existingItemId: sameSerial.id });
      }
      // A home can have two furnaces, so a system is not one-per-home. But an existing item of the same kind that could be this unit (no serial recorded,
      // or the same model) is a likely duplicate: nothing is added, and the person is pointed at that item. A unit whose serial differs from every existing one is added.
      if (systemKind) {
        const sameKind = (await tx.inventoryItem.findMany({
          where: { propertyId }, select: { id: true, name: true, serialNumber: true, serialNo: true, modelNumber: true, model: true },
        })).filter((row) => inferLabelSystemKind(row.name) === systemKind);
        const norm = (value: string | null | undefined) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const model = norm(d.modelNumber || d.model);
        const likely = sameKind.find((row) => (!norm(row.serialNumber) && !norm(row.serialNo)) || (model.length >= 4 && [row.modelNumber, row.model].some((value) => norm(value) === model)));
        if (likely) {
          const kind = LABEL_SYSTEM_KINDS[systemKind].label.toLowerCase();
          throw new APIError(`“${likely.name}” is already in your inventory and may be this same ${kind}, so nothing was added. Add these details to “${likely.name}” instead.`, 409, 'INVENTORY_ITEM_LIKELY_DUPLICATE', { existingItemId: likely.id });
        }
      }
      const created = await tx.inventoryItem.create({
        data: {
          propertyId,
          // Same as bulkConfirm: the room chosen on the draft (Ask label scan, 2026-12-15) goes onto the item.
          roomId: d.roomId || null,
          name: itemName,
          category: category || 'OTHER',
          condition: d.condition || 'UNKNOWN',
          brand: d.brand || null,
          model: d.model || null,
          serialNo: d.serialNo || null,

          manufacturer: d.manufacturer || null,
          modelNumber: d.modelNumber || null,
          serialNumber: d.serialNumber || null,
          upc: d.upc || null,
          sku: d.sku || null,

          manufacturerNorm: d.manufacturer ? d.manufacturer.toLowerCase().replace(/[^a-z0-9]/g, '') : null,
          modelNumberNorm: d.modelNumber ? d.modelNumber.toLowerCase().replace(/[^a-z0-9]/g, '') : null,

          // Verification: OCR-confirmed items are auto-verified
          isVerified: true,
          verificationSource: 'OCR_LABEL',
          sourceOcrSessionId: d.sessionId ?? null,
          sourceHash: applianceIdentity?.sourceHash ?? null,
          tags: applianceIdentity?.tags ?? [],
          ...(hasTechSpecs ? { technicalSpecs } : {}),
        },
      });

      await tx.inventoryDraftItem.update({
        where: { id: draftId },
        data: { status: 'CONFIRMED' },
      });

      await emitInventoryDraftConfirmedChange(tx, { propertyId, draftId, itemId: created.id });

      return created;
    });

    // Fire-and-forget lifespan recalculation for OCR-verified item
    applianceOracleService.recalculateLifespan(item.id).catch((err) => {
      logger.error({ err }, '[OCR_CONFIRM] Lifespan recalculation failed (non-blocking)');
    });

    return item;
  }

  // ADD these methods to InventoryDraftService

  async listDraftsFiltered(args: {
    propertyId: string;
    userId: string;
    roomId?: string | null;
    scanSessionId?: string | null;
  }) {
    return prisma.inventoryDraftItem.findMany({
      where: {
        propertyId: args.propertyId,
        userId: args.userId,
        status: 'DRAFT',
        ...(args.roomId ? { roomId: args.roomId } : {}),
        ...(args.scanSessionId ? { scanSessionId: args.scanSessionId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async bulkDismiss(propertyId: string, userId: string, draftIds: string[]) {
    if (!draftIds.length) return { updated: 0 };

    const r = await prisma.inventoryDraftItem.updateMany({
      where: { id: { in: draftIds }, propertyId, userId, status: 'DRAFT' },
      data: { status: 'DISMISSED' },
    });

    return { updated: r.count };
  }

  async bulkConfirm(propertyId: string, userId: string, draftIds: string[]) {
    if (!draftIds.length) return { created: 0, itemIds: [] as string[] };

    // Confirm each draft into an InventoryItem (transaction keeps state consistent)
    const items = await prisma.$transaction(async (tx) => {
      const drafts = await tx.inventoryDraftItem.findMany({
        where: { id: { in: draftIds }, propertyId, userId, status: 'DRAFT' },
      });

      const created: string[] = [];
      const claimedMajorApplianceHashes = new Set((await tx.inventoryItem.findMany({
        where: { propertyId, sourceHash: { startsWith: 'property_appliance::' } },
        select: { sourceHash: true },
      })).flatMap((item) => item.sourceHash ? [item.sourceHash] : []));

      for (const d of drafts) {
        const technicalSpecs: Record<string, string | null> = {};
        if (d.manufacturer) technicalSpecs.manufacturer = d.manufacturer;
        if (d.modelNumber) technicalSpecs.modelNumber = d.modelNumber;
        if (d.serialNumber) technicalSpecs.serialNumber = d.serialNumber;
        if (d.upc) technicalSpecs.upc = d.upc;
        if (d.sku) technicalSpecs.sku = d.sku;
        const hasTechSpecs = Object.keys(technicalSpecs).length > 0;
        const itemName = d.name || d.modelNumber || d.manufacturer || 'New item';
        const applianceIdentity = majorApplianceIdentityForCreate({ name: itemName, category: d.category });
        if (applianceIdentity && claimedMajorApplianceHashes.has(applianceIdentity.sourceHash)) {
          throw new APIError('A matching major appliance already exists for this property.', 409, 'APPLIANCE_ALREADY_EXISTS');
        }
        if (applianceIdentity) claimedMajorApplianceHashes.add(applianceIdentity.sourceHash);

        const item = await tx.inventoryItem.create({
          data: {
            propertyId,
            roomId: d.roomId || null,

            name: itemName,
            category: d.category || 'OTHER',
            condition: d.condition || 'UNKNOWN',

            brand: d.brand || null,
            model: d.model || null,
            serialNo: d.serialNo || null,

            manufacturer: d.manufacturer || null,
            modelNumber: d.modelNumber || null,
            serialNumber: d.serialNumber || null,
            upc: d.upc || null,
            sku: d.sku || null,

            manufacturerNorm: d.manufacturer ? d.manufacturer.toLowerCase().replace(/[^a-z0-9]/g, '') : null,
            modelNumberNorm: d.modelNumber ? d.modelNumber.toLowerCase().replace(/[^a-z0-9]/g, '') : null,

            // HI-DOC-003/005 promotion-adapter hardening: bring bulkConfirm
            // to parity with confirmDraftToInventoryItem — same
            // verification/provenance fields, same PropertyChange emission.
            isVerified: true,
            verificationSource: 'OCR_LABEL',
            sourceOcrSessionId: d.sessionId ?? null,
            sourceHash: applianceIdentity?.sourceHash ?? null,
            tags: applianceIdentity?.tags ?? [],
            ...(hasTechSpecs ? { technicalSpecs } : {}),
          },
          select: { id: true },
        });

        created.push(item.id);

        await tx.inventoryDraftItem.update({
          where: { id: d.id },
          data: { status: 'CONFIRMED' },
        });

        await emitInventoryDraftConfirmedChange(tx, { propertyId, draftId: d.id, itemId: item.id });
      }

      return created;
    });

    return { created: items.length, itemIds: items };
  }
  async updateDraft(args: {
    propertyId: string;
    userId: string;
    draftId: string;
    patch: {
      name?: string;
      category?: string;
      roomId?: string | null;

      condition?: string;
      brand?: string | null;
      model?: string | null;
      serialNo?: string | null;

      manufacturer?: string | null;
      modelNumber?: string | null;
      serialNumber?: string | null;
      upc?: string | null;
      sku?: string | null;
    };
  }) {
    const d = await prisma.inventoryDraftItem.findFirst({
      where: { id: args.draftId, propertyId: args.propertyId, userId: args.userId },
    });
    if (!d) throw new APIError('Draft not found', 404, 'DRAFT_NOT_FOUND');
    if (d.status !== 'DRAFT') throw new APIError('Draft not editable', 409, 'DRAFT_NOT_EDITABLE');

    if (args.patch.roomId) {
      const room = await prisma.inventoryRoom.findFirst({
        where: { id: args.patch.roomId, propertyId: args.propertyId },
        select: { id: true },
      });
      if (!room) throw new APIError('Room not found', 404, 'ROOM_NOT_FOUND');
    }

    // Track edits (optional)
    const edits = {
      at: new Date().toISOString(),
      patch: args.patch,
    };

    return prisma.inventoryDraftItem.update({
      where: { id: args.draftId },
      data: {
        ...args.patch,

        // Optional “legacy sync” for consistency with your item model conventions
        ...(args.patch.manufacturer !== undefined ? { brand: args.patch.manufacturer } : {}),
        ...(args.patch.modelNumber !== undefined ? { model: args.patch.modelNumber } : {}),
        ...(args.patch.serialNumber !== undefined ? { serialNo: args.patch.serialNumber } : {}),

        editsJson: edits as any,
      } as any,
    });
  }

}
