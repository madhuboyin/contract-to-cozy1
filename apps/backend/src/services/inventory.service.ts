// apps/backend/src/services/inventory.service.ts
import { prisma } from '../lib/prisma';
import { findRoomNameClash, normalizeRoomName } from './inventoryRoomRules';
import { APIError } from '../middleware/error.middleware';
import { InventoryItemCategory, Prisma } from '@prisma/client';
import { analyticsEmitter, AnalyticsEvent, AnalyticsModule, AnalyticsFeature } from './analytics';
import crypto from 'crypto';
import { HomeEventsAutoGen } from './homeEvents/homeEvents.autogen';
import { NextFunction } from 'express';
import { applianceOracleService } from './applianceOracle.service';
import { generateForecast } from './maintenancePrediction.service';
import {
  formatMajorApplianceType,
  inferMajorApplianceType,
  classifiedApplianceType,
  planApplianceIdentityTags,
  majorApplianceIdentityForCreate,
  APPLIANCE_TYPE_TAG_PREFIX,
  PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX,
} from './majorAppliance.util';
import { assertSafeUrl } from '../utils/ssrfGuard';
import { logger } from '../lib/logger';
import { visibleInventoryItemWhere } from './riskAssetApplicability';
import { buildInventoryCoveragePresentation } from './inventoryCoverageState.service';
import JobQueueService from './JobQueue.service';
import { markThreadStaleOnFactCorrection } from './decisionPlatform/decisionThreadService';
import { emitPropertyChangeWithTransaction } from '../propertyChanges/propertyChange.service';
import { isWaterHeaterInventoryName } from './repairReplaceEligibility';
import type { HouseholdRole } from '@prisma/client';
import { entityIdsWithLinkedRecords } from './entityLinkedRecords.service';

function normalize(v: any) {
  return String(v ?? '').trim().toLowerCase();
}
export function computeInventorySourceHash(input: {
  propertyId: string;
  roomName?: string;
  name: string;
  brand?: string;
  model?: string;
  serialNo?: string;
  upc?: string;
  sku?: string;
}) {
  const key = [
    input.propertyId,
    normalize(input.roomName),
    normalize(input.name),
    normalize(input.brand),
    normalize(input.model),
    normalize(input.serialNo),
    normalize(input.upc),
    normalize(input.sku),
  ].join('|');

  return crypto.createHash('sha256').update(key).digest('hex');
}

type ListItemsQuery = {
  /** The caller's household role, applied to Home Records linked to an item when `hasDocuments` is filtered. Omitted means the least privileged. */
  role?: HouseholdRole;
  q?: string;
  roomId?: string;
  category?: InventoryItemCategory;
  hasDocuments?: boolean;
};

function norm(v?: string | null) {
  return v ? v.toLowerCase().replace(/[^a-z0-9]/g, '') : null;
}
async function fetchJsonWithTimeout(url: string, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await assertSafeUrl(url);
    const res = await fetch(url, { signal: ctrl.signal });
    const text = await res.text();
    // UPCitemdb returns JSON; keep error body if not
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new APIError(`Barcode lookup returned non-JSON response (${res.status})`, 502, 'BARCODE_LOOKUP_BAD_RESPONSE');
    }
    if (!res.ok) {
      throw new APIError(json?.message || `Barcode lookup failed (${res.status})`, 502, 'BARCODE_LOOKUP_FAILED');
    }
    return json;
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      throw new APIError('Barcode lookup timed out', 504, 'BARCODE_LOOKUP_TIMEOUT');
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const TAG_PROPERTY_APPLIANCE = 'PROPERTY_APPLIANCE';
export const ROOM_REQUIRED_CATEGORIES = new Set(['APPLIANCE', 'FURNITURE', 'ELECTRONICS', 'OTHER']);
const INVENTORY_ITEMS_FACT_KEY = 'inventory.items';

type InventoryItemMutation = 'CREATED' | 'REVISED' | 'DELETED';

async function emitInventoryItemPropertyChange(
  tx: Prisma.TransactionClient,
  input: {
    propertyId: string;
    itemId: string;
    mutation: InventoryItemMutation;
    sourceRevision: string;
    changedAt: Date;
  },
) {
  const changeType = input.mutation === 'CREATED'
    ? 'SOURCE_RECORD_CREATED'
    : input.mutation === 'DELETED'
      ? 'SOURCE_LIFECYCLE_CHANGED'
      : 'PROPERTY_FACT_CHANGED';

  await emitPropertyChangeWithTransaction(tx, {
    propertyId: input.propertyId,
    // The consumer registry intentionally matches inventory-backed facts via
    // PROPERTY_FACT; INVENTORY_ITEM remains the canonical affected reference.
    sourceType: 'PROPERTY_FACT',
    sourceEntityId: input.itemId,
    sourceRevision: input.sourceRevision,
    changeType,
    changedFactKeys: [INVENTORY_ITEMS_FACT_KEY],
    canonicalReferences: [{ entityType: 'INVENTORY_ITEM', entityId: input.itemId }],
    occurredAt: input.changedAt,
    detectedAt: input.changedAt,
    confidence: 1,
    sourceHealth: 'CURRENT',
    signals: {
      homeownerRelevant: true,
      lifecycleAdvanced: input.mutation !== 'REVISED',
      propertyEffectConfirmed: true,
      urgentSafetyCondition: false,
      canonicalActionPriority: null,
    },
  });
}

function mergeTags(
  existing: string[] | null | undefined,
  incoming: string[] | null | undefined,
  enforced: string[]
): string[] {
  return Array.from(new Set([
    ...(existing || []),
    ...(incoming || []),
    ...enforced,
  ]));
}

export class InventoryService {
  private roomDisplayNameFromType(type: string) {
    // e.g. "LIVING_ROOM" -> "Living Room"
    return String(type || 'OTHER')
      .toLowerCase()
      .split('_')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
      .join(' ');
  }

  // ---------------- Rooms ----------------

  async listRooms(propertyId: string) {
    const rooms = await prisma.inventoryRoom.findMany({
      where: { propertyId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            items: { where: visibleInventoryItemWhere() },
          },
        },
      },
    });

    return rooms.map(({ _count, ...room }) => ({
      ...room,
      itemCount: _count.items,
    }));
  }
  /**
   * Check if a major appliance already exists for this property.
   * Used for inline validation before save.
   */
  async checkDuplicateAppliance(
    propertyId: string, 
    name: string, 
    category: string
  ): Promise<{ isDuplicate: boolean; message?: string; applianceType?: string }> {
    // Only check for APPLIANCE category
    if (category !== 'APPLIANCE') {
      return { isDuplicate: false };
    }

    const inferredType = inferMajorApplianceType(name);
    
    // Not a recognized major appliance type
    if (!inferredType) {
      return { isDuplicate: false };
    }

    const sourceHash = `${PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX}${inferredType}`;

    const existing = await prisma.inventoryItem.findFirst({
      where: { propertyId, sourceHash },
      select: { id: true, name: true },
    });

    if (existing) {
      const friendlyName = formatMajorApplianceType(inferredType).toLowerCase();
      return {
        isDuplicate: true,
        message: `A ${friendlyName} already exists for this property.`,
        applianceType: friendlyName,
      };
    }

    return { isDuplicate: false };
  }

  async createRoom(
    propertyId: string,
    input: { type: any; name?: string; floorLevel?: number | null; sortOrder?: number; profile?: any | null }
  ) {
    const type = String((input as any)?.type || 'OTHER');
    const name =
      (input as any)?.name && String((input as any).name).trim()
        ? normalizeRoomName(String((input as any).name))
        : this.roomDisplayNameFromType(type);
    // The unique index compares names exactly; "basement" must not sit beside "Basement".
    if (await findRoomNameClash(propertyId, name)) {
      throw new APIError('Room name already exists for this property', 409, 'ROOM_ALREADY_EXISTS');
    }

    try {
      return await prisma.inventoryRoom.create({
        data: {
          propertyId,
          type: type as any,
          name,
          floorLevel: (input as any).floorLevel ?? null,
          sortOrder: (input as any).sortOrder ?? 0,
          profile: (input as any).profile ?? undefined,
        },
      });
    } catch (e: any) {
      // unique(propertyId,name) violation
      if (e?.code === 'P2002') {
        throw new APIError('Room name already exists for this property', 409, 'ROOM_ALREADY_EXISTS');
      }
      throw e;
    }
  }

  /** A new room inside another write's transaction. Its name was checked first; the unique index settles a race. */
  private async createRoomWith(tx: Prisma.TransactionClient, propertyId: string, room: { type: any; name: string }) {
    try {
      return await tx.inventoryRoom.create({ data: { propertyId, type: room.type, name: room.name }, select: { id: true } });
    } catch (e: any) {
      if (e?.code === 'P2002') throw new APIError(`A room named "${room.name}" already exists in this home.`, 409, 'ROOM_ALREADY_EXISTS');
      throw e;
    }
  }

  async updateRoom(propertyId: string, roomId: string, patch: any) {
    const room = await prisma.inventoryRoom.findFirst({
      where: { id: roomId, propertyId },
      select: { id: true },
    });
    if (!room) throw new APIError('Room not found', 404, 'ROOM_NOT_FOUND');
    if (typeof patch?.name === 'string') {
      patch = { ...patch, name: normalizeRoomName(patch.name) };
      if (await findRoomNameClash(propertyId, patch.name, roomId)) {
        throw new APIError('Room name already exists for this property', 409, 'ROOM_ALREADY_EXISTS');
      }
    }

    try {
      return await prisma.inventoryRoom.update({
        where: { id: roomId },
        data: patch,
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new APIError('Room name already exists for this property', 409, 'ROOM_ALREADY_EXISTS');
      }
      throw e;
    }
  }

  async deleteRoom(propertyId: string, roomId: string) {
    let lastConflict: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await prisma.$transaction(async (tx) => {
          const room = await tx.inventoryRoom.findFirst({
            where: { id: roomId, propertyId },
            select: { id: true, name: true, _count: { select: { items: true } } },
          });
          if (!room) throw new APIError('Room not found', 404, 'ROOM_NOT_FOUND');

          // RI-38: the emptiness decision and delete share one serializable snapshot. A concurrent assignment either makes this read
          // non-empty or forces a serialization retry; it cannot land between a standalone count and an onDelete:SetNull delete.
          if (room._count.items > 0) {
            const count = room._count.items;
            throw new APIError(`${room.name} still has ${count} item${count === 1 ? '' : 's'}. Move or delete ${count === 1 ? 'it' : 'them'} before deleting the room.`, 409, 'ROOM_NOT_EMPTY');
          }
          await tx.inventoryRoom.delete({ where: { id: room.id } });
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        const retryable = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
        if (!retryable) throw error;
        lastConflict = error;
      }
    }
    throw lastConflict;
  }

  // ---------------- Items ----------------
  async getItem(propertyId: string, itemId: string) {
    const [item, responsibilities] = await Promise.all([
      prisma.inventoryItem.findFirst({
        where: { id: itemId, propertyId },
        include: {
          room: true,
          linkedWarranties: { orderBy: { createdAt: 'desc' }, take: 1 },
          warrantyApplicabilities: { where: { status: 'COVERED' }, include: { warranty: true }, take: 1 },
          insurancePolicy: true,
          documents: { orderBy: { createdAt: 'desc' } },
        },
      }),
      prisma.propertyResponsibility.findMany({ where: { propertyId }, select: { scope: true, party: true } }),
    ]);
    if (!item) throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');
    const canonicalWarranty = item.linkedWarranties?.[0] ?? item.warrantyApplicabilities?.[0]?.warranty;
    return { ...item, itemWarrantyId: canonicalWarranty?.id ?? null, ...buildInventoryCoveragePresentation({ ...item, warranty: canonicalWarranty }, responsibilities) };
  }
  async listItems(propertyId: string, query: ListItemsQuery) {
    const where: any = { propertyId, ...visibleInventoryItemWhere() };

    if (query.roomId) where.roomId = query.roomId;
    if (query.category) where.category = query.category;

    if (query.q?.trim()) {
      const term = query.q.trim();
      where.OR = [
        { name: { contains: term, mode: 'insensitive' } },
        { brand: { contains: term, mode: 'insensitive' } },
        { model: { contains: term, mode: 'insensitive' } },
        { serialNo: { contains: term, mode: 'insensitive' } },

        // ✅ helpful for barcode / recall fields
        { manufacturer: { contains: term, mode: 'insensitive' } },
        { modelNumber: { contains: term, mode: 'insensitive' } },
        { serialNumber: { contains: term, mode: 'insensitive' } },
        { upc: { contains: term, mode: 'insensitive' } },
        { sku: { contains: term, mode: 'insensitive' } },
      ];
    }

    // An item "has documents" if a legacy document is attached to it OR a visible Home Record is linked to it (Findings Phase 6, F6-3).
    if (query.hasDocuments !== undefined) {
      const linkedIds = [...await entityIdsWithLinkedRecords({ propertyId, entityType: 'INVENTORY_ITEM', role: query.role })];
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        query.hasDocuments
          ? { OR: [{ documents: { some: {} } }, { id: { in: linkedIds } }] }
          : { AND: [{ documents: { none: {} } }, { id: { notIn: linkedIds } }] },
      ];
    }

    const [items, responsibilities] = await Promise.all([
      prisma.inventoryItem.findMany({
        where,
        include: {
          room: true,
          linkedWarranties: { orderBy: { createdAt: 'desc' }, take: 1 },
          warrantyApplicabilities: { where: { status: 'COVERED' }, include: { warranty: true }, take: 1 },
          insurancePolicy: true,
          documents: { orderBy: { createdAt: 'desc' } },
        },
        orderBy: [{ updatedAt: 'desc' }],
      }),
      prisma.propertyResponsibility.findMany({ where: { propertyId }, select: { scope: true, party: true } }),
    ]);
    return items.map((item) => {
      const canonicalWarranty = item.linkedWarranties?.[0] ?? item.warrantyApplicabilities?.[0]?.warranty;
      return { ...item, itemWarrantyId: canonicalWarranty?.id ?? null, ...buildInventoryCoveragePresentation({ ...item, warranty: canonicalWarranty }, responsibilities) };
    });
  }

  async createItem(propertyId: string, data: any, userId: string | null) {
    if (String(data.category) === 'APPLIANCE' && isWaterHeaterInventoryName(data.name)) {
      throw new APIError('Water heaters are plumbing systems. Choose the PLUMBING category.', 400, 'WATER_HEATER_CATEGORY_MISMATCH');
    }
    // A room made together with this item: { type, name }. Both are written, or neither.
    const newRoom: { type: any; name: string } | null = data.newRoom ? { type: data.newRoom.type, name: normalizeRoomName(String(data.newRoom.name)) } : null;
    if (ROOM_REQUIRED_CATEGORIES.has(String(data.category)) && !data.roomId && !newRoom) {
      throw new APIError(
        'Choose a room for appliances and belongings. Whole-home systems do not require a room.',
        400,
        'ROOM_REQUIRED',
      );
    }
    if (newRoom && await findRoomNameClash(propertyId, newRoom.name)) {
      throw new APIError(`A room named "${newRoom.name}" already exists in this home.`, 409, 'ROOM_ALREADY_EXISTS');
    }
    await this.assertRoomBelongs(propertyId, data.roomId);
    await this.assertWarrantyBelongs(propertyId, data.itemWarrantyId);
    await this.assertInsuranceBelongs(propertyId, data.insurancePolicyId);
  
    const manufacturerNorm = norm(data.manufacturer);
    const modelNumberNorm = norm(data.modelNumber);
  
    // ═══════════════════════════════════════════════════════════════════════════
    // MAJOR APPLIANCE HANDLING
    // - Check if duplicate exists → simple error
    // - If no duplicate → allow creation with canonical sourceHash
    // ═══════════════════════════════════════════════════════════════════════════
  
    let sourceHash: string | null = null;
    let enforcedTags: string[] = [];
  
    if (String(data.category) === 'APPLIANCE') {
      const identity = majorApplianceIdentityForCreate({ name: data.name, category: data.category, tags: data.tags });
      const inferredType = identity?.type ?? null;
      
      if (identity) {
        sourceHash = identity.sourceHash;
        enforcedTags = identity.tags.filter((tag) => !(data.tags ?? []).includes(tag));
  
        // The first item of a major-appliance type owns the canonical downstream
        // identity. A homeowner may explicitly record a second physical appliance;
        // it keeps the type tags but not the unique canonical source hash.
        const existingCanonical = await prisma.inventoryItem.findFirst({
          where: { propertyId, sourceHash },
          select: { id: true, name: true },
        });
  
        if (existingCanonical) sourceHash = null;
      }      
    }
    // ═══════════════════════════════════════════════════════════════════════════
    // CREATE THE ITEM
    // ═══════════════════════════════════════════════════════════════════════════
  
    const changedAt = new Date();
    const sourceRevision = `created:${crypto.randomUUID()}`;
    const created = await prisma.$transaction(async (tx) => {
      const roomId = newRoom ? (await this.createRoomWith(tx, propertyId, newRoom)).id : data.roomId || null;
      const item = await tx.inventoryItem.create({
        data: {
          propertyId,
          name: data.name,
          category: data.category,
          condition: data.condition || 'UNKNOWN',
          isVerified: true,
          verificationSource: 'USER_REPORTED',

          roomId,
          insurancePolicyId: data.insurancePolicyId || null,
          assetType: data.assetType || null,
          efficiencyRating: data.efficiencyRating || null,

          brand: data.brand || null,
          model: data.model || null,
          serialNo: data.serialNo || null,
          notes: data.notes || null,

          // Apply canonical sourceHash and tags for major appliances
          sourceHash: sourceHash || null,
          tags: mergeTags([], data.tags, enforcedTags),

          purchaseCostCents: data.purchaseCostCents || null,
          replacementCostCents: data.replacementCostCents || null,
          currency: data.currency || 'USD',

          installedOn: data.installedOn ? new Date(data.installedOn) : null,
          installedOnPrecision: data.installedOnPrecision ?? null,
          installedOnRangeEnd: data.installedOnRangeEnd ?? null,
          purchasedOn: data.purchasedOn ? new Date(data.purchasedOn) : null,
          purchasedOnPrecision: data.purchasedOnPrecision ?? null,
          purchasedOnRangeEnd: data.purchasedOnRangeEnd ?? null,
          lastServicedOn: data.lastServicedOn ? new Date(data.lastServicedOn) : null,

          // Barcode/recall fields
          manufacturer: data.manufacturer || null,
          modelNumber: data.modelNumber || null,
          serialNumber: data.serialNumber || null,
          upc: data.upc || null,
          sku: data.sku || null,

          // Normalized (for matching)
          manufacturerNorm,
          modelNumberNorm,
        },
        include: {
          room: true,
          linkedWarranties: { orderBy: { createdAt: 'desc' }, take: 1 },
          warrantyApplicabilities: { where: { status: 'COVERED' }, include: { warranty: true }, take: 1 },
          insurancePolicy: true,
          documents: { orderBy: { createdAt: 'desc' } },
        },
      });
      if (data.itemWarrantyId) {
        await tx.warranty.update({ where: { id: data.itemWarrantyId }, data: { inventoryItemId: item.id } });
      }
      await emitInventoryItemPropertyChange(tx, {
        propertyId,
        itemId: item.id,
        mutation: 'CREATED',
        sourceRevision,
        changedAt,
      });
      if (!data.itemWarrantyId) return { ...item, itemWarrantyId: null };
      return {
        ...item,
        itemWarrantyId: data.itemWarrantyId,
        linkedWarranties: [await tx.warranty.findUniqueOrThrow({ where: { id: data.itemWarrantyId } })],
      };
    });
  
    // Analytics: inventory item or system added
    {
      const itemCategory = String(created.category ?? '');
      const isSystem = itemCategory === 'APPLIANCE' || itemCategory === 'HVAC';
      analyticsEmitter.track({
        eventType: isSystem ? AnalyticsEvent.SYSTEM_ADDED : AnalyticsEvent.INVENTORY_ITEM_CREATED,
        userId,
        propertyId,
        moduleKey: isSystem ? AnalyticsModule.PROPERTY : AnalyticsModule.INVENTORY,
        featureKey: isSystem ? AnalyticsFeature.PROPERTY_PROFILE : AnalyticsFeature.INVENTORY_ITEM,
        metadataJson: { category: itemCategory, sourceType: created.sourceType },
      });
    }

    // Home Timeline event generation
    try {
      await HomeEventsAutoGen.onInventoryItemCreated({
        propertyId,
        itemId: created.id,
        userId: userId ?? null,
        name: created.name,
        category: String(created.category ?? ''),
        roomId: created.roomId ?? null,
        purchasedOn: created.purchasedOn ?? null,
        purchaseCostCents: created.purchaseCostCents ?? null,
        currency: created.currency ?? null,
        brand: created.brand ?? null,
        model: created.model ?? null,
        upc: created.upc ?? null,
        sku: created.sku ?? null,
      });
    } catch (e: any) {
      logger.error({ err: e }, '[HOME_EVENTS_AUTOGEN] onInventoryItemCreated failed');
    }
    JobQueueService.enqueueHomeDigitalTwinRefresh(
      propertyId,
      'Inventory changed; the home projection is being refreshed.',
      { sourceReferenceIds: [created.id] },
    ).catch((err) => logger.error({ err }, '[INVENTORY_CREATE] Twin refresh enqueue failed'));
  
    return created;
  }
  
  async updateItem(propertyId: string, itemId: string, patch: any) {
    const existing = await prisma.inventoryItem.findFirst({
      where: { id: itemId, propertyId },
      select: {
        id: true,
        category: true,
        tags: true,
        sourceHash: true,
        name: true,
        roomId: true,
        isVerified: true,
        purchasedOn: true,
        installedOn: true,
      },
    });
    
    if (!existing) {
      throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');
    }
  
    // ═══════════════════════════════════════════════════════════════════════════
    // PREVENT DUPLICATE MAJOR APPLIANCES ON UPDATE
    // ═══════════════════════════════════════════════════════════════════════════
  
    const nextName = ('name' in patch) ? patch.name : existing.name;
    const nextCategory = ('category' in patch) ? patch.category : existing.category;
    const nextRoomId = ('roomId' in patch) ? patch.roomId : existing.roomId;
    if (String(nextCategory) === 'APPLIANCE' && isWaterHeaterInventoryName(nextName)) {
      throw new APIError('Water heaters are plumbing systems. Choose the PLUMBING category.', 400, 'WATER_HEATER_CATEGORY_MISMATCH');
    }
    if (ROOM_REQUIRED_CATEGORIES.has(String(nextCategory)) && !nextRoomId) {
      throw new APIError(
        'Choose a room for appliances and belongings. Whole-home systems do not require a room.',
        400,
        'ROOM_REQUIRED',
      );
    }
    
    if (String(nextCategory) === 'APPLIANCE') {
      // An item that is already classified keeps its classification: a rename must not reclassify it, and its
      // system-managed identity tags must survive an edit that carries no (or an empty) tag list -- the Inventory
      // drawer sends `tags: []` on every save, which used to overwrite them while the source hash survived, leaving
      // the two out of step. The name only classifies an item that has no classification yet.
      const classifiedType = classifiedApplianceType(existing);
      const effectiveType = classifiedType ?? inferMajorApplianceType(nextName);

      if (effectiveType) {
        const sourceHash = `${PROPERTY_APPLIANCE_SOURCE_HASH_PREFIX}${effectiveType}`;

        // Duplicate prevention only matters when this item is about to take ownership of the hash; an item that
        // already owns it cannot conflict with itself, and a rename of a classified item never changes its type.
        if (existing.sourceHash !== sourceHash) {
          const canonical = await prisma.inventoryItem.findFirst({
            where: { propertyId, sourceHash },
            select: { id: true },
          });

          if (canonical && canonical.id !== itemId) {
            const friendlyName = formatMajorApplianceType(effectiveType).toLowerCase();
            throw new APIError(
              `A ${friendlyName} already exists for this property.`,
              409,
              'APPLIANCE_ALREADY_EXISTS'
            );
          }

          (patch as any).sourceHash = sourceHash;
        }

        // Incoming tags are additive here, never a replacement, so system-managed identity tags cannot be erased.
        const mergedTags = mergeTags(existing.tags, patch.tags, [
          TAG_PROPERTY_APPLIANCE,
          `${APPLIANCE_TYPE_TAG_PREFIX}${effectiveType}`,
        ]);
        const existingTagSet = new Set(existing.tags ?? []);
        const tagsChanged = mergedTags.length !== existingTagSet.size || mergedTags.some((tag) => !existingTagSet.has(tag));
        if ('tags' in patch || tagsChanged) (patch as any).tags = mergedTags;
      }
    }
    // Validate relations
    if ('roomId' in patch) await this.assertRoomBelongs(propertyId, patch.roomId);
    if ('itemWarrantyId' in patch) await this.assertWarrantyBelongs(propertyId, patch.itemWarrantyId);
    if ('insurancePolicyId' in patch) await this.assertInsuranceBelongs(propertyId, patch.insurancePolicyId);
  
    // Build update payload
    const updateData: any = { ...patch };
    // Defense in depth: request validation strips the legacy field, and the
    // service also prevents a spread payload from reintroducing it.
    delete updateData.warrantyId;
  
    if ('installedOn' in patch) {
      updateData.installedOn = patch.installedOn ? new Date(patch.installedOn) : null;
    }
    if ('purchasedOn' in patch) {
      updateData.purchasedOn = patch.purchasedOn ? new Date(patch.purchasedOn) : null;
    }
    if ('lastServicedOn' in patch) {
      updateData.lastServicedOn = patch.lastServicedOn ? new Date(patch.lastServicedOn) : null;
    }
  
    // A different day saved without saying how exactly it is known is a plain day: "2021" must not stay on it.
    for (const field of ['purchasedOn', 'installedOn'] as const) {
      if (field in patch && !(`${field}Precision` in patch) && (existing[field]?.getTime() ?? null) !== (updateData[field]?.getTime() ?? null)) {
        updateData[`${field}Precision`] = null;
        updateData[`${field}RangeEnd`] = null;
      }
    }

    delete updateData.itemWarrantyId;
    if ('insurancePolicyId' in patch) updateData.insurancePolicyId = patch.insurancePolicyId || null;
    if ('roomId' in patch) updateData.roomId = patch.roomId || null;
  
    // Keep normalized fields consistent
    if ('manufacturer' in patch) updateData.manufacturerNorm = norm(patch.manufacturer);
    if ('modelNumber' in patch) updateData.modelNumberNorm = norm(patch.modelNumber);
  
    const changedAt = new Date();
    const sourceRevision = `revised:${crypto.randomUUID()}`;
    const updated = await prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.update({
        where: { id: itemId },
        data: updateData,
        include: {
          room: true,
          linkedWarranties: { orderBy: { createdAt: 'desc' }, take: 1 },
          warrantyApplicabilities: { where: { status: 'COVERED' }, include: { warranty: true }, take: 1 },
          insurancePolicy: true,
          documents: { orderBy: { createdAt: 'desc' } },
        },
      });
      if ('itemWarrantyId' in patch) {
        await tx.warranty.updateMany({ where: { propertyId, inventoryItemId: itemId }, data: { inventoryItemId: null } });
        if (patch.itemWarrantyId) {
          await tx.warranty.update({ where: { id: patch.itemWarrantyId }, data: { inventoryItemId: itemId } });
        }
      }
      await emitInventoryItemPropertyChange(tx, {
        propertyId,
        itemId,
        mutation: 'REVISED',
        sourceRevision,
        changedAt,
      });
      const linkedWarranties = 'itemWarrantyId' in patch
        ? patch.itemWarrantyId
          ? [await tx.warranty.findUniqueOrThrow({ where: { id: patch.itemWarrantyId } })]
          : []
        : item.linkedWarranties;
      return { ...item, linkedWarranties, itemWarrantyId: linkedWarranties[0]?.id ?? null };
    });

    // Recalculate lifespan if relevant fields changed on a verified item
    if (existing.isVerified && ('technicalSpecs' in patch || 'installedOn' in patch || 'purchasedOn' in patch)) {
      applianceOracleService.recalculateLifespan(itemId).catch((err) => {
        logger.error({ err }, '[INVENTORY_UPDATE] Lifespan recalculation failed (non-blocking)');
      });
    }

    const becameVerified = existing.isVerified === false && updateData.isVerified === true;
    if (becameVerified) {
      generateForecast(propertyId).catch((err) => {
        logger.error({ err }, '[INVENTORY_UPDATE] Maintenance forecast generation failed (non-blocking)');
      });
    }
    JobQueueService.enqueueHomeDigitalTwinRefresh(
      propertyId,
      'Inventory changed; the home projection is being refreshed.',
      { sourceReferenceIds: [itemId] },
    ).catch((err) => logger.error({ err }, '[INVENTORY_UPDATE] Twin refresh enqueue failed'));

    // Ask Intelligence FRD §10.4 correction/invalidation flow: a canonical
    // fact this item's active Decision Thread(s) depend on just changed.
    // The Specialist may recompute immediately after this method resolves, so
    // staleness is part of the correction contract and must be visible first.
    if (existing.category === 'HVAC' && ['condition', 'installedOn', 'purchasedOn', 'itemWarrantyId', 'replacementCostCents'].some((field) => field in patch)) {
      await markThreadStaleOnFactCorrection(propertyId, itemId, 'HVAC_ITEM_FACT_CORRECTED');
    }

    return updated;
  }

  // ✅ NEW: barcode → product lookup (server-side)
  async lookupBarcode(code: string) {
    const clean = String(code || '').trim();
    if (!clean) throw new APIError('Missing barcode code', 400, 'BARCODE_CODE_REQUIRED');

    // UPCitemdb free tier endpoint is commonly used as:
    // https://api.upcitemdb.com/prod/trial/lookup?upc=...
    const url = `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(clean)}`;

    const json = await fetchJsonWithTimeout(url, 8000);

    // best-effort “top hit”
    const item = Array.isArray(json?.items) && json.items.length ? json.items[0] : null;

    return {
      provider: 'UPCitemdb',
      code: clean,
      found: !!item,
      suggestion: item
        ? {
            title: item.title ?? null,
            brand: item.brand ?? null,
            model: item.model ?? null,
            category: item.category ?? null,
            images: Array.isArray(item.images) ? item.images : [],
          }
        : null,
      raw: json,
    };
  }

  async deleteItem(propertyId: string, itemId: string) {
    const existing = await prisma.inventoryItem.findFirst({
      where: { id: itemId, propertyId },
      select: { id: true },
    });
    if (!existing) throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');

    const changedAt = new Date();
    const sourceRevision = `deleted:${crypto.randomUUID()}`;
    await prisma.$transaction(async (tx) => {
      // Unlink docs (Document.inventoryItemId is SetNull)
      await tx.document.updateMany({
        where: { inventoryItemId: itemId },
        data: { inventoryItemId: null },
      });
      // Home Records links have no foreign key: remove this item's links so the records are kept but no longer point at a deleted item (RI-50).
      await tx.propertyRecordLink.deleteMany({
        where: { entityType: 'INVENTORY_ITEM', entityId: itemId, record: { propertyId } },
      });

      await tx.inventoryItem.delete({ where: { id: itemId } });
      await emitInventoryItemPropertyChange(tx, {
        propertyId,
        itemId,
        mutation: 'DELETED',
        sourceRevision,
        changedAt,
      });
    });
    JobQueueService.enqueueHomeDigitalTwinRefresh(
      propertyId,
      'Inventory changed; the home projection is being refreshed.',
      { sourceReferenceIds: [itemId] },
    ).catch((err) => logger.error({ err }, '[INVENTORY_DELETE] Twin refresh enqueue failed'));
  }

  // ---------------- Document linking ----------------

  async linkDocument(propertyId: string, itemId: string, documentId: string) {
    // Ensure item belongs to property
    const item = await prisma.inventoryItem.findFirst({
      where: { id: itemId, propertyId },
      select: { id: true, category: true },
    });
    if (!item) throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');

    // Ensure document exists and is for this property
    const doc = await prisma.document.findFirst({
      where: { id: documentId },
      select: { id: true, propertyId: true },
    });
    if (!doc) throw new APIError('Document not found', 404, 'DOCUMENT_NOT_FOUND');

    // If document.propertyId is nullable in your schema, enforce it here
    if (doc.propertyId && doc.propertyId !== propertyId) {
      throw new APIError('Document does not belong to this property', 400, 'DOC_PROPERTY_MISMATCH');
    }

    const updated = await prisma.document.update({
      where: { id: documentId },
      data: {
        propertyId, // ensure it is set for inventory docs
        inventoryItemId: itemId,
      },
    });
    JobQueueService.enqueueHomeDigitalTwinRefresh(
      propertyId,
      'Document evidence was linked to a home system.',
      { sourceReferenceIds: [itemId] },
    ).catch((err) => logger.error({ err }, '[INVENTORY_DOCUMENT_LINK] Twin refresh enqueue failed'));
    if (item.category === 'HVAC') {
      await markThreadStaleOnFactCorrection(propertyId, itemId, 'HVAC_DOCUMENT_EVIDENCE_LINKED');
    }
    return updated;
  }

  async unlinkDocument(propertyId: string, itemId: string, documentId: string) {
    const item = await prisma.inventoryItem.findFirst({
      where: { id: itemId, propertyId },
      select: { id: true, category: true },
    });
    if (!item) throw new APIError('Inventory item not found', 404, 'ITEM_NOT_FOUND');

    const doc = await prisma.document.findFirst({
      where: { id: documentId, inventoryItemId: itemId },
      select: { id: true },
    });
    if (!doc) throw new APIError('Document not linked to this item', 404, 'DOC_NOT_LINKED');

    await prisma.document.update({
      where: { id: documentId },
      data: { inventoryItemId: null },
    });
    JobQueueService.enqueueHomeDigitalTwinRefresh(
      propertyId,
      'Document evidence was removed from a home system.',
      { sourceReferenceIds: [itemId] },
    ).catch((err) => logger.error({ err }, '[INVENTORY_DOCUMENT_UNLINK] Twin refresh enqueue failed'));
    if (item.category === 'HVAC') {
      await markThreadStaleOnFactCorrection(propertyId, itemId, 'HVAC_DOCUMENT_EVIDENCE_REMOVED');
    }
  }

  // ---------------- Import Batches ----------------

  async listImportBatches(propertyId: string) {
    return prisma.inventoryImportBatch.findMany({
      where: { propertyId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        fileName: true,
        templateVersion: true,
        status: true,
        createdCount: true,
        skippedCount: true,
        errorCount: true,
        createdAt: true,
      },
    });
  }

  async rollbackImportBatch(propertyId: string, batchId: string) {
    // Ensure batch belongs to property
    const batch = await prisma.inventoryImportBatch.findFirst({
      where: { id: batchId, propertyId },
      select: { id: true },
    });
    if (!batch) throw new APIError('Import batch not found', 404, 'IMPORT_BATCH_NOT_FOUND');

    return prisma.$transaction(async (tx) => {
      // Find item ids first (needed to detach docs cleanly)
      const items = await tx.inventoryItem.findMany({
        where: { propertyId, sourceBatchId: batchId },
        select: { id: true },
      });

      const itemIds = items.map((x) => x.id);

      // Unlink documents (Document.inventoryItemId is SetNull in your codebase patterns)
      if (itemIds.length > 0) {
        await tx.document.updateMany({
          where: { inventoryItemId: { in: itemIds } },
          data: { inventoryItemId: null },
        });
      }

      // Delete items created by batch
      const deleted = await tx.inventoryItem.deleteMany({
        where: { propertyId, sourceBatchId: batchId },
      });

      // Mark batch as rolled back (keep record) OR delete it
      // ✅ Prefer keeping for audit/history
      await tx.inventoryImportBatch.update({
        where: { id: batchId },
        data: { status: 'ROLLED_BACK' },
      });

      return {
        batchId,
        deletedCount: deleted.count,
      };
    });
  }


  
  // ---------------- Containment guards ----------------

  private async assertRoomBelongs(propertyId: string, roomId?: string | null) {
    if (!roomId) return;
    const room = await prisma.inventoryRoom.findFirst({ where: { id: roomId, propertyId }, select: { id: true } });
    if (!room) throw new APIError('Room not found for property', 404, 'ROOM_NOT_FOUND');
  }

  private async assertWarrantyBelongs(propertyId: string, warrantyId?: string | null) {
    if (!warrantyId) return;
    const w = await prisma.warranty.findFirst({ where: { id: warrantyId, propertyId }, select: { id: true } });
    if (!w) throw new APIError('Warranty not found for property', 404, 'WARRANTY_NOT_FOUND');
  }

  private async assertInsuranceBelongs(propertyId: string, insurancePolicyId?: string | null) {
    if (!insurancePolicyId) return;
    const p = await prisma.insurancePolicy.findFirst({
      where: { id: insurancePolicyId, propertyId },
      select: { id: true },
    });
    if (!p) throw new APIError('Insurance policy not found for property', 404, 'INSURANCE_NOT_FOUND');
  }


  /**
   * One-item repair (FRD v1.174): restore an already-classified appliance's system-managed identity tags from its
   * surviving canonical source hash. Older edits overwrote the tags while the hash survived. Narrow by design: it
   * only adds the two tags, never touches the name, hash or any other field, and skips (rather than guesses) when the
   * item has no canonical hash or carries a type tag naming a different type. It deliberately does not go through
   * `updateItem`, whose room requirement would reject a legacy roomless appliance and which does far more than a
   * repair should. It still emits the standard property-change signal so derived data is recomputed.
   * Idempotent, and guarded against a concurrent edit (the write only applies to the row version that was read).
   */
  async restoreApplianceIdentityTags(propertyId: string, itemId: string) {
    const existing = await prisma.inventoryItem.findFirst({
      where: { id: itemId, propertyId },
      select: { id: true, category: true, tags: true, sourceHash: true, updatedAt: true },
    });
    if (!existing) return { status: 'NOT_FOUND' as const };

    const plan = planApplianceIdentityTags(existing);
    if (plan.action === 'SKIP') return { status: 'SKIPPED' as const, reason: plan.reason };
    if (plan.action === 'OK') return { status: 'UNCHANGED' as const, type: plan.type };
    if (plan.action === 'CONFLICT') return { status: 'CONFLICT' as const, type: plan.type, conflictingTypeTags: plan.conflictingTypeTags };

    const changedAt = new Date();
    const sourceRevision = `revised:${crypto.randomUUID()}`;
    const written = await prisma.$transaction(async (tx) => {
      const result = await tx.inventoryItem.updateMany({
        where: { id: itemId, propertyId, updatedAt: existing.updatedAt },
        data: { tags: plan.tags },
      });
      if (result.count !== 1) return false;
      await emitInventoryItemPropertyChange(tx, { propertyId, itemId, mutation: 'REVISED', sourceRevision, changedAt });
      return true;
    });
    return written
      ? { status: 'RESTORED' as const, type: plan.type, added: plan.added }
      : { status: 'CHANGED_CONCURRENTLY' as const };
  }
}
