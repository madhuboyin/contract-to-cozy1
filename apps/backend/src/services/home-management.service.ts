// apps/backend/src/services/home-management.service.ts

import { policyFactValue, saveHomeownerPolicyTerms, type HomeownerPolicyTerms, type PolicyTermFactValues } from './insurancePolicyTerms.service';
import { PrismaClient, Prisma, Document, DocumentType } from '@prisma/client';
import { 
  CreateWarrantyDTO, UpdateWarrantyDTO, Warranty, 
  CreateInsurancePolicyDTO, UpdateInsurancePolicyDTO, InsurancePolicy,
  CreateExpenseDTO, UpdateExpenseDTO, Expense 
} from '../types'; 

import { prisma } from '../lib/prisma';
import JobQueueService from './JobQueue.service';
import { HomeEventsAutoGen } from './homeEvents/homeEvents.autogen';
import { markCoverageAnalysisStale, markItemCoverageAnalysesStale } from './coverageAnalysis.service';
import { markRiskPremiumOptimizerStale } from './riskPremiumOptimizer.service';
import { markDoNothingRunsStale } from './doNothingSimulator.service';
import { logger } from '../lib/logger';
import { uploadDocumentBuffer } from './storage/reportStorage';
import { presignGetObject } from './storage/presign';
import { evaluateCoverageRecord } from './coverage/contextPolicy';
import { markCoverageReviewsStale } from './coverageReview.service';
import { emitPropertyChangeWithTransaction } from '../propertyChanges/propertyChange.service';
import { getConflictedWarrantyGroups } from './coverageConflict.service';
import { assertCanonicalWarrantyScope } from './warrantyCanonicalModel';
import { assertProjectDocuments } from './projectDocuments.service';
import { APIError } from '../middleware/error.middleware';

// Helper interface for safe Decimal conversion (the object must have a toNumber method)
interface DecimalLike {
  toNumber: () => number;
}

// Helper type to check for Decimal fields which need conversion
type PrismaOutputWithDecimals<T> = T & { 
  amount?: DecimalLike;
  cost?: DecimalLike | null;
  premiumAmount?: DecimalLike | null;
};

/**
 * Safely converts a Decimal-like object to a number.
 * Returns null if the value is null/undefined or if conversion method is missing.
 */
const safeToNumber = (value: DecimalLike | null | undefined): number | null => {
    // This explicit check prevents the runtime crash when the object is not a valid Decimal instance
    if (value && typeof value.toNumber === 'function') {
        return value.toNumber();
    }
    return null;
};


// --- MAPPING HELPERS (CRITICAL DEBUG AND FIX) ---

/**
 * Helper function to map raw expense to expected Expense interface (explicitly)
 */
const mapRawExpenseToExpense = (rawExpense: any): Expense => {
    const expenseWithNumber = rawExpense as PrismaOutputWithDecimals<typeof rawExpense>;
    let amount = 0;
    
    try {
        // High-granularity check for 'amount'
        amount = safeToNumber(expenseWithNumber.amount) ?? 0;
        if (amount === null) throw new Error("Conversion resulted in null.");
    } catch (e) {
        logger.error({ rawAmount: expenseWithNumber.amount }, `FATAL MAPPING ERROR (Expense ID ${rawExpense.id}): Failed to convert 'amount'`);
        throw new Error(`Expense conversion failed for ID ${rawExpense.id} on 'amount' field.`);
    }

    // Explicitly list ALL fields
    const mapped = {
        id: rawExpense.id,
        homeownerProfileId: rawExpense.homeownerProfileId,
        propertyId: rawExpense.propertyId,
        bookingId: rawExpense.bookingId,
        description: rawExpense.description,
        category: rawExpense.category,
        amount: amount, // CONVERTED
        merchant: rawExpense.merchant ?? null,
        notes: rawExpense.notes ?? null,
        roomId: rawExpense.roomId ?? null,
        inventoryItemId: rawExpense.inventoryItemId ?? null,
        transactionDate: rawExpense.transactionDate,
        createdAt: rawExpense.createdAt,
        updatedAt: rawExpense.updatedAt,
    } as Expense;
    return mapped;
};

/**
 * Helper function to map raw warranty to expected Warranty interface (explicitly)
 */
const mapRawWarrantyToWarranty = (rawWarranty: any): Warranty => {
    const warrantyWithNumber = rawWarranty as PrismaOutputWithDecimals<typeof rawWarranty>;
    let cost: number | null = null;

    try {
        // High-granularity check for 'cost'
        cost = safeToNumber(warrantyWithNumber.cost);
    } catch (e) {
        logger.error({ rawCost: warrantyWithNumber.cost }, `FATAL MAPPING ERROR (Warranty ID ${rawWarranty.id}): Failed to convert 'cost'`);
        throw new Error(`Warranty conversion failed for ID ${rawWarranty.id} on 'cost' field.`);
    }

    // Explicitly list ALL fields
    const mapped = {
        id: rawWarranty.id,
        homeownerProfileId: rawWarranty.homeownerProfileId,
        propertyId: rawWarranty.propertyId,
        inventoryItemId: rawWarranty.inventoryItemId,
        category: rawWarranty.category,       // ADDED for specific categorization
        providerName: rawWarranty.providerName,
        policyNumber: rawWarranty.policyNumber,
        coverageDetails: rawWarranty.coverageDetails,
        cost: cost, // CONVERTED (nullable)
        startDate: rawWarranty.startDate,
        expiryDate: rawWarranty.expiryDate,
        createdAt: rawWarranty.createdAt,
        updatedAt: rawWarranty.updatedAt,
        documents: rawWarranty.documents || [],
    } as Warranty;
    if (rawWarranty.propertyId) {
      mapped.applicability = evaluateCoverageRecord(rawWarranty, rawWarranty.propertyId);
    } else {
      mapped.applicability = {
        status: 'NOT_APPLICABLE', lifecycle: 'INVALID', reasonCodes: ['COVERAGE_PROPERTY_UNLINKED'],
        evaluatedAt: new Date().toISOString(), validUntil: null,
      };
    }
    return mapped;
};

/**
 * Helper function to map raw policy to expected InsurancePolicy interface (explicitly)
 */
const mapRawPolicyToInsurancePolicy = (rawPolicy: any): InsurancePolicy => {
    const policyWithNumber = rawPolicy as PrismaOutputWithDecimals<typeof rawPolicy>;
    let premiumAmount: number | null = null;

    try {
        premiumAmount = safeToNumber(policyWithNumber.premiumAmount);
    } catch (e) {
        logger.error({ rawPremiumAmount: policyWithNumber.premiumAmount }, `FATAL MAPPING ERROR (Policy ID ${rawPolicy.id}): Failed to convert 'premiumAmount'`);
        throw new Error(`Policy conversion failed for ID ${rawPolicy.id} on 'premiumAmount' field.`);
    }


    // Explicitly list ALL fields
    const mapped = {
        id: rawPolicy.id,
        homeownerProfileId: rawPolicy.homeownerProfileId,
        propertyId: rawPolicy.propertyId,
        carrierName: rawPolicy.carrierName,
        policyNumber: rawPolicy.policyNumber,
        coverageType: rawPolicy.coverageType,
        premiumAmount: premiumAmount, // CONVERTED
        personalPropertyLimitCents: rawPolicy.personalPropertyLimitCents ?? null,
        deductibleCents: rawPolicy.deductibleCents ?? null,
        isVerified: Boolean(rawPolicy.isVerified),
        lastVerifiedAt: rawPolicy.lastVerifiedAt ?? null,
        startDate: rawPolicy.startDate,
        expiryDate: rawPolicy.expiryDate,
        createdAt: rawPolicy.createdAt,
        updatedAt: rawPolicy.updatedAt,
        documents: rawPolicy.documents || [],
    } as InsurancePolicy;
    if (rawPolicy.propertyId) {
      mapped.applicability = evaluateCoverageRecord(rawPolicy, rawPolicy.propertyId);
    } else {
      mapped.applicability = {
        status: 'NOT_APPLICABLE', lifecycle: 'INVALID', reasonCodes: ['COVERAGE_PROPERTY_UNLINKED'],
        evaluatedAt: new Date().toISOString(), validUntil: null,
      };
    }
    return mapped;
};

// --- EXPENSE SERVICE LOGIC (USING MAPPED HELPERS) ---

/** Receipts to keep with an expense. `shown` are the ones the person could see: a receipt they could not is left as it is. */
export interface ExpenseReceipts { userId: string; ids: readonly string[]; shown?: readonly string[] }

/** A room or item an expense names has to be in the same home. */
async function assertExpensePlace(propertyId: string | null | undefined, place: { roomId?: string | null; inventoryItemId?: string | null }): Promise<void> {
  const gone = (what: string) => new APIError(`That ${what} is not in this home.`, 400, 'EXPENSE_PLACE_UNAVAILABLE');
  if (place.roomId && !(propertyId && await prisma.inventoryRoom.findFirst({ where: { id: place.roomId, propertyId }, select: { id: true } }))) throw gone('room');
  if (place.inventoryItemId && !(propertyId && await prisma.inventoryItem.findFirst({ where: { id: place.inventoryItemId, propertyId }, select: { id: true } }))) throw gone('item');
}

/** Links the chosen Home Records to the expense and unlinks the ones taken off. The records themselves are kept. */
async function syncExpenseReceipts(tx: Prisma.TransactionClient, propertyId: string, expenseId: string, receipts: ExpenseReceipts): Promise<void> {
  const removed = (receipts.shown ?? []).filter((id) => !receipts.ids.includes(id));
  if (removed.length) await tx.propertyRecordLink.deleteMany({ where: { entityType: 'EXPENSE', entityId: expenseId, purpose: 'RECEIPT', recordId: { in: removed } } });
  const added = receipts.ids.filter((id) => !receipts.shown?.includes(id));
  if (!added.length) return;
  const records = await assertProjectDocuments(propertyId, added, { message: 'One of the chosen receipts is no longer available.', status: 409, code: 'EXPENSE_RECEIPT_UNAVAILABLE' }, { db: tx });
  for (const record of records) {
    await tx.propertyRecordLink.upsert({
      where: { recordId_entityType_entityId_purpose: { recordId: record.id, entityType: 'EXPENSE', entityId: expenseId, purpose: 'RECEIPT' } },
      create: { recordId: record.id, versionId: record.versionId, entityType: 'EXPENSE', entityId: expenseId, purpose: 'RECEIPT', createdByUserId: receipts.userId },
      update: {},
    });
  }
}

export async function createExpense(
  homeownerProfileId: string, 
  data: CreateExpenseDTO,
  receipts?: ExpenseReceipts
): Promise<Expense> {
  logger.info({ propertyId: data.propertyId, category: data.category }, 'Recording an expense');

  try {
    await assertExpensePlace(data.propertyId, data);
    const create = (db: Prisma.TransactionClient) => db.expense.create({
      data: {
        homeownerProfile: { connect: { id: homeownerProfileId } },
        property: data.propertyId && data.propertyId !== "" ? { connect: { id: data.propertyId } } : undefined,
        booking: data.bookingId && data.bookingId !== "" ? { connect: { id: data.bookingId } } : undefined,
        description: data.description,
        category: data.category,
        amount: data.amount,
        transactionDate: new Date(data.transactionDate),
        merchant: data.merchant || null,
        notes: data.notes || null,
        room: data.roomId ? { connect: { id: data.roomId } } : undefined,
        inventoryItem: data.inventoryItemId ? { connect: { id: data.inventoryItemId } } : undefined,
      } as Prisma.ExpenseCreateInput,
    });
    // The expense and its receipts are saved together, or not at all.
    const rawExpense = receipts?.ids.length && data.propertyId
      ? await prisma.$transaction(async (tx) => {
        const created = await create(tx);
        await syncExpenseReceipts(tx, data.propertyId!, created.id, receipts);
        return created;
      })
      : await create(prisma);
    // AUTO-GEN HomeEvent (only if propertyId exists)
    if (data.propertyId && data.propertyId !== "") {
      try {
        await HomeEventsAutoGen.onExpenseCreated({
          propertyId: data.propertyId,
          expenseId: rawExpense.id,
          userId: null, // home-management module is homeowner-profile scoped; ok to keep null

          category: rawExpense.category ?? data.category ?? null,
          description: rawExpense.description ?? data.description ?? null,
          roomId: rawExpense.roomId ?? null,
          inventoryItemId: rawExpense.inventoryItemId ?? null,

          transactionDate: rawExpense.transactionDate,
          amount: typeof data.amount === 'number' ? data.amount : Number(rawExpense.amount as any),
          currency: null, // if you add currency to Expense later, wire it here
        });
      } catch (e) {
        // Never break expense creation if timeline autogen fails
        logger.error({ err: e }, '[HOME_EVENTS_AUTOGEN] Failed onExpenseCreated');
      }
    }

    return mapRawExpenseToExpense(rawExpense);
  } catch (error) {
    logger.error({ err: error }, 'FATAL ERROR (POST /expenses): Prisma operation failed.');
    throw error;
  }
}

export async function listExpenses(
  homeownerProfileId: string, 
  propertyId?: string
): Promise<Expense[]> {
  const where: Prisma.ExpenseWhereInput = {
    homeownerProfileId,
    ...(propertyId && { propertyId }),
  };
  
  const rawExpenses = await prisma.expense.findMany({
    where,
    orderBy: { transactionDate: 'desc' },
  });

  return rawExpenses.map(mapRawExpenseToExpense);
}

export async function updateExpense(
  expenseId: string, 
  homeownerProfileId: string, 
  data: UpdateExpenseDTO,
  receipts?: ExpenseReceipts
): Promise<Expense> {
  const before = data.propertyId !== undefined || data.roomId || data.inventoryItemId || receipts
    ? await prisma.expense.findFirst({ where: { id: expenseId, homeownerProfileId }, select: { propertyId: true } })
    : null;
  const propertyId = data.propertyId !== undefined ? data.propertyId : before?.propertyId;
  // A room, an item and receipts belong to one home: they do not follow an expense moved to another.
  const moved = !!before && (propertyId || null) !== before.propertyId;
  await assertExpensePlace(propertyId, data);
  const rawUpdatedExpense = await prisma.$transaction(async (tx) => {
    const updated = await tx.expense.update({
      where: { id: expenseId, homeownerProfileId },
      data: {
        ...(moved && { roomId: null, inventoryItemId: null }),
        ...data,
        ...(data.transactionDate && { transactionDate: new Date(data.transactionDate) }),
      } as Prisma.ExpenseUpdateInput,
    });
    if (moved) await tx.propertyRecordLink.deleteMany({ where: { entityType: 'EXPENSE', entityId: expenseId } });
    if (receipts && propertyId) await syncExpenseReceipts(tx, propertyId, expenseId, receipts);
    return updated;
  });
  // Keep HomeEvent in sync (optional, safe)
  if (rawUpdatedExpense.propertyId) {
    try {
      await HomeEventsAutoGen.onExpenseUpdated({
        propertyId: rawUpdatedExpense.propertyId,
        expenseId: rawUpdatedExpense.id,
        userId: null,

        category: rawUpdatedExpense.category ?? null,
        description: rawUpdatedExpense.description ?? null,
        roomId: rawUpdatedExpense.roomId ?? null,
        inventoryItemId: rawUpdatedExpense.inventoryItemId ?? null,

        transactionDate: rawUpdatedExpense.transactionDate,
        amount: typeof data.amount === 'number'
          ? data.amount
          : (rawUpdatedExpense.amount as any)?.toNumber?.() ?? Number(rawUpdatedExpense.amount as any),
        currency: null,
      });
    } catch (e) {
      logger.error({ err: e }, '[HOME_EVENTS_AUTOGEN] Failed onExpenseUpdated');
    }
  }

  return mapRawExpenseToExpense(rawUpdatedExpense);
}

export async function deleteExpense(
  expenseId: string, 
  homeownerProfileId: string
): Promise<Expense> {
  const rawDeletedExpense = await prisma.$transaction(async (tx) => {
    const deleted = await tx.expense.delete({ where: { id: expenseId, homeownerProfileId } });
    // Record links have no foreign key: the receipts stay in Home Records, no longer pointing at a deleted expense.
    await tx.propertyRecordLink.deleteMany({ where: { entityType: 'EXPENSE', entityId: expenseId } });
    return deleted;
  });
  
  return mapRawExpenseToExpense(rawDeletedExpense);
}

// --- WARRANTY SERVICE LOGIC (USING MAPPED HELPERS) ---

export async function createWarranty(
  homeownerProfileId: string, 
  data: CreateWarrantyDTO
): Promise<Warranty> {
  try {
    const inventoryItemId = data.inventoryItemId || null;
    const scopeKind = assertCanonicalWarrantyScope({ ...data, inventoryItemId });
    const property = await prisma.property.findFirst({
      where: { id: data.propertyId, homeownerProfileId },
      select: { id: true },
    });
    if (!property) throw new Error('Warranty property does not belong to this homeowner.');
    if (inventoryItemId) {
      const item = await prisma.inventoryItem.findFirst({ where: { id: inventoryItemId, propertyId: property.id }, select: { id: true } });
      if (!item) throw new Error('Warranty inventory item does not belong to the selected property.');
    }
    
    const rawWarranty = await prisma.warranty.create({
      data: {
        homeownerProfile: { connect: { id: homeownerProfileId } },
        property: { connect: { id: property.id } },
        category: data.category, 
        scopeKind,
        // Warranty ownership is canonicalized through the inventory relation.
        inventoryItem: inventoryItemId && inventoryItemId !== "" 
          ? { connect: { id: inventoryItemId } } 
          : undefined,
        providerName: data.providerName,
        policyNumber: data.policyNumber,
        coverageDetails: data.coverageDetails,
        cost: data.cost,
        startDate: new Date(data.startDate),
        expiryDate: new Date(data.expiryDate),
      } as Prisma.WarrantyCreateInput,
      include: { documents: true }
    });

    if (rawWarranty.propertyId) {
      await markCoverageAnalysisStale(rawWarranty.propertyId);
      await markItemCoverageAnalysesStale(rawWarranty.propertyId);
      await markRiskPremiumOptimizerStale(rawWarranty.propertyId);
      await markDoNothingRunsStale(rawWarranty.propertyId);
    }

    return mapRawWarrantyToWarranty(rawWarranty);
  } catch (error) {
    logger.error({ err: error }, 'Error creating warranty');
    throw error;
  }
}

export async function listWarranties(homeownerProfileId: string): Promise<Warranty[]> {
  const rawWarranties = await prisma.warranty.findMany({
    where: { homeownerProfileId },
    orderBy: { expiryDate: 'asc' },
    include: {
      documents: true
    }
  });

  return rawWarranties.map(mapRawWarrantyToWarranty);
}
export const WARRANTY_VERSION_CONFLICT = 'WARRANTY_VERSION_CONFLICT';

export async function updateWarranty(
  warrantyId: string, 
  homeownerProfileId: string, 
  data: UpdateWarrantyDTO,
  // Compare-and-swap for multi-field callers (Ask's WARRANTY_UPDATE): the write lands only if the row still has this
  // updatedAt, in the same statement, so a concurrent edit cannot be silently overwritten. Scalar fields only.
  options?: { expectedUpdatedAt?: Date }
): Promise<Warranty> {
  const existing = await prisma.warranty.findFirst({ where: { id: warrantyId, homeownerProfileId } });
  if (!existing) throw new Error('Warranty not found.');
  const nextPropertyId = data.propertyId ?? existing.propertyId;
  const nextInventoryItemId = data.inventoryItemId === undefined ? existing.inventoryItemId : (data.inventoryItemId || null);
  const scopeKind = assertCanonicalWarrantyScope({
    category: data.category ?? existing.category,
    scopeKind: data.scopeKind ?? existing.scopeKind,
    propertyId: nextPropertyId,
    inventoryItemId: nextInventoryItemId,
  });
  if (nextInventoryItemId) {
    const item = await prisma.inventoryItem.findFirst({ where: { id: nextInventoryItemId, propertyId: nextPropertyId! }, select: { id: true } });
    if (!item) throw new Error('Warranty inventory item does not belong to the selected property.');
  }
  let rawUpdatedWarranty;
  if (options?.expectedUpdatedAt) {
    const claimed = await prisma.warranty.updateMany({
      where: { id: warrantyId, homeownerProfileId, updatedAt: options.expectedUpdatedAt },
      data: { ...data, scopeKind, inventoryItemId: nextInventoryItemId } as Prisma.WarrantyUpdateManyMutationInput,
    });
    if (claimed.count !== 1) throw Object.assign(new Error('This warranty changed while the edit was open.'), { code: WARRANTY_VERSION_CONFLICT });
    rawUpdatedWarranty = await prisma.warranty.findUniqueOrThrow({ where: { id: warrantyId }, include: { documents: true } });
  } else {
    rawUpdatedWarranty = await prisma.warranty.update({
      where: { id: warrantyId, homeownerProfileId },
      data: {
        ...data,
        scopeKind,
        ...(data.startDate && { startDate: new Date(data.startDate) }),
        ...(data.expiryDate && { expiryDate: new Date(data.expiryDate) }),
        // Handle inventoryItemId update (supports both old and new field names)
        ...(data.inventoryItemId !== undefined ? {
          inventoryItem: data.inventoryItemId ? { connect: { id: data.inventoryItemId } } : { disconnect: true },
        } : {}),
      } as Prisma.WarrantyUpdateInput,
      include: { documents: true }
    });
  }

  // 🔑 ADD THIS SECTION - Trigger risk report regeneration
  if (rawUpdatedWarranty.propertyId) {
    try {
      logger.info(`[WARRANTY-SERVICE] Triggering risk update for property ${rawUpdatedWarranty.propertyId}`);
      await JobQueueService.enqueuePropertyIntelligenceJobs(rawUpdatedWarranty.propertyId);
    } catch (error) {
      logger.error({ err: error }, `[WARRANTY-SERVICE] Failed to enqueue risk update job`);
    }
    await markCoverageAnalysisStale(rawUpdatedWarranty.propertyId);
    await markItemCoverageAnalysesStale(rawUpdatedWarranty.propertyId);
    await markRiskPremiumOptimizerStale(rawUpdatedWarranty.propertyId);
    await markDoNothingRunsStale(rawUpdatedWarranty.propertyId);
  }
  // 🔑 END NEW SECTION

  return mapRawWarrantyToWarranty(rawUpdatedWarranty);
}

export async function deleteWarranty(
  warrantyId: string, 
  homeownerProfileId: string
): Promise<Warranty> {
  // 🔑 ADD THIS - Get warranty before deletion to access propertyId
  const warrantyToDelete = await prisma.warranty.findUnique({
    where: { id: warrantyId, homeownerProfileId },
  });

  if (!warrantyToDelete) {
    throw new Error('Warranty not found');
  }

  const propertyId = warrantyToDelete.propertyId;
  // 🔑 END NEW SECTION

  const rawDeletedWarranty = await prisma.warranty.delete({
    where: { id: warrantyId, homeownerProfileId },
  });

  // 🔑 ADD THIS SECTION - Trigger risk report regeneration after deletion
  if (propertyId) {
    try {
      logger.info(`[WARRANTY-SERVICE] Triggering risk update for property ${propertyId} after deletion`);
      await JobQueueService.enqueuePropertyIntelligenceJobs(propertyId);
    } catch (error) {
      logger.error({ err: error }, `[WARRANTY-SERVICE] Failed to enqueue risk update job`);
    }
    await markCoverageAnalysisStale(propertyId);
    await markItemCoverageAnalysesStale(propertyId);
    await markRiskPremiumOptimizerStale(propertyId);
    await markDoNothingRunsStale(propertyId);
  }
  // 🔑 END NEW SECTION

  return mapRawWarrantyToWarranty(rawDeletedWarranty);
}

/** Explicit homeowner resolution for a relational warranty conflict. */
export async function resolveWarrantyConflict(
  selectedWarrantyId: string,
  homeownerProfileId: string,
): Promise<{ keptWarrantyId: string; removedWarrantyIds: string[]; propertyId: string }> {
  const selected = await prisma.warranty.findFirst({
    where: { id: selectedWarrantyId, homeownerProfileId },
    select: { id: true, propertyId: true, category: true },
  });
  if (!selected?.propertyId) throw new Error('Property-linked warranty not found');
  const groups = await getConflictedWarrantyGroups(selected.propertyId, prisma);
  const group = groups.find((candidate) => candidate.warranties.some((warranty) => warranty.id === selected.id));
  if (!group) throw new Error('This warranty is not part of an unresolved conflict');
  const removedWarrantyIds = group.warranties
    .map((warranty) => warranty.id)
    .filter((id) => id !== selected.id);

  await prisma.$transaction(async (tx) => {
    await tx.warranty.deleteMany({
      where: {
        id: { in: removedWarrantyIds },
        homeownerProfileId,
        propertyId: selected.propertyId,
      },
    });
    await emitPropertyChangeWithTransaction(tx, {
      propertyId: selected.propertyId!,
      sourceType: 'USER',
      sourceEntityId: selected.id,
      sourceRevision: `warranty-conflict-resolved:${removedWarrantyIds.sort().join(',')}`,
      changeType: 'SOURCE_LIFECYCLE_CHANGED',
      changedFactKeys: ['coverage.warranties'],
      canonicalReferences: [{ entityType: 'WARRANTY', entityId: selected.id }],
      occurredAt: new Date(),
      detectedAt: new Date(),
      confidence: 1,
      sourceHealth: 'CURRENT',
      signals: { homeownerRelevant: true, lifecycleAdvanced: true, propertyEffectConfirmed: true, urgentSafetyCondition: false, canonicalActionPriority: null },
    });
  });

  await Promise.all([
    markCoverageAnalysisStale(selected.propertyId),
    markItemCoverageAnalysesStale(selected.propertyId),
    markRiskPremiumOptimizerStale(selected.propertyId),
    markDoNothingRunsStale(selected.propertyId),
    markCoverageReviewsStale(selected.propertyId),
  ]);
  return { keptWarrantyId: selected.id, removedWarrantyIds, propertyId: selected.propertyId };
}

// --- INSURANCE POLICY SERVICE LOGIC (USING MAPPED HELPERS) ---

export async function createInsurancePolicy(
  homeownerProfileId: string, 
  data: CreateInsurancePolicyDTO,
  confirmedByUserId?: string,
  /** Terms beyond the premium, type and deductible (limits, a percentage deductible), as confirmed facts. */
  termFacts: PolicyTermFactValues = {},
): Promise<InsurancePolicy> {
  try {
    const rawPolicy = await prisma.$transaction(async (tx) => {
      if (data.propertyId && data.propertyId !== "") {
        const ownedProperty = await tx.property.findFirst({
          where: { id: data.propertyId, homeownerProfileId },
          select: { id: true },
        });
        if (!ownedProperty) {
          throw new Error('The selected property does not belong to this homeowner.');
        }
      }
      const confirmedAt = new Date();
      const policy = await tx.insurancePolicy.create({
        data: {
          homeownerProfile: { connect: { id: homeownerProfileId } },
          property: data.propertyId && data.propertyId !== "" ? { connect: { id: data.propertyId } } : undefined,

          carrierName: data.carrierName,
          policyNumber: data.policyNumber,
          coverageType: data.coverageType,
          premiumAmount: data.premiumAmount,
          personalPropertyLimitCents: data.personalPropertyLimitCents ?? null,
          deductibleCents: data.deductibleCents ?? null,
          isVerified: true,
          lastVerifiedAt: confirmedAt,
          startDate: new Date(data.startDate),
          expiryDate: new Date(data.expiryDate),
        } as Prisma.InsurancePolicyCreateInput,
      });

      if (policy.propertyId) {
        const profile = await tx.homeownerProfile.findUnique({
          where: { id: homeownerProfileId },
          select: { userId: true },
        });
        const facts: Prisma.InsurancePolicyFactCreateWithoutPolicyTermInput[] = [
          {
            factKey: 'ANNUAL_PREMIUM',
            valueType: 'AMOUNT',
            amountValue: data.premiumAmount,
            currency: 'USD',
            extractionMethod: 'HOMEOWNER_ENTRY',
            confirmationStatus: 'CONFIRMED',
            confirmedByUserId: confirmedByUserId ?? profile?.userId,
            confirmedAt,
            effectiveFrom: new Date(data.startDate),
            effectiveTo: new Date(data.expiryDate),
          },
          ...(data.coverageType
            ? [{
                factKey: 'POLICY_FORM',
                valueType: 'TEXT',
                textValue: data.coverageType,
                extractionMethod: 'HOMEOWNER_ENTRY',
                confirmationStatus: 'CONFIRMED',
                confirmedByUserId: confirmedByUserId ?? profile?.userId,
                confirmedAt,
                effectiveFrom: new Date(data.startDate),
                effectiveTo: new Date(data.expiryDate),
              }]
            : []),
          ...(data.deductibleCents != null
            ? [{
                factKey: 'ALL_PERIL_DEDUCTIBLE',
                valueType: 'AMOUNT',
                amountValue: data.deductibleCents / 100,
                currency: 'USD',
                extractionMethod: 'HOMEOWNER_ENTRY',
                confirmationStatus: 'CONFIRMED',
                confirmedByUserId: confirmedByUserId ?? profile?.userId,
                confirmedAt,
                effectiveFrom: new Date(data.startDate),
                effectiveTo: new Date(data.expiryDate),
              }]
            : []),
        ];
        const recorded = new Set(facts.map((fact) => fact.factKey));
        for (const [factKey, value] of Object.entries(termFacts)) {
          if (value === null || recorded.has(factKey)) continue;
          facts.push({ factKey, ...policyFactValue(value), extractionMethod: 'HOMEOWNER_ENTRY', confirmationStatus: 'CONFIRMED', confirmedByUserId: confirmedByUserId ?? profile?.userId, confirmedAt, effectiveFrom: new Date(data.startDate), effectiveTo: new Date(data.expiryDate) });
        }
        const term = await tx.insurancePolicyTerm.create({
          data: {
            insurancePolicyId: policy.id,
            propertyId: policy.propertyId,
            termStart: new Date(data.startDate),
            termEnd: new Date(data.expiryDate),
            annualPremium: data.premiumAmount,
            status: 'REVIEWED',
            verificationStatus: 'VERIFIED',
            verifiedAt: confirmedAt,
            facts: { create: facts },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: confirmedByUserId ?? profile?.userId,
            action: 'insurance_policy_term_confirmed',
            entityType: 'InsurancePolicyTerm',
            entityId: term.id,
            newValues: {
              policyId: policy.id,
              propertyId: policy.propertyId,
              source: 'HOMEOWNER_ENTRY',
              factCount: facts.length,
            },
          },
        });
      }
      return policy;
    });
    
    if (rawPolicy.propertyId) {
      await markCoverageAnalysisStale(rawPolicy.propertyId);
      await markItemCoverageAnalysesStale(rawPolicy.propertyId);
      await markRiskPremiumOptimizerStale(rawPolicy.propertyId);
      await markDoNothingRunsStale(rawPolicy.propertyId);
      await markCoverageReviewsStale(rawPolicy.propertyId);
    }

    return mapRawPolicyToInsurancePolicy(rawPolicy);
  } catch (error) {
    logger.error({ err: error }, 'FATAL ERROR (POST /insurance-policies): Prisma operation failed.');
    throw error;
  }
}

export async function listInsurancePolicies(
  homeownerProfileId: string,
  propertyId?: string
): Promise<InsurancePolicy[]> {
  const rawPolicies = await prisma.insurancePolicy.findMany({
    where: { homeownerProfileId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { expiryDate: 'asc' },
    include: {
      documents: true
    }
  });

  return rawPolicies.map(mapRawPolicyToInsurancePolicy);
}

export async function updateInsurancePolicy(
  policyId: string, 
  homeownerProfileId: string, 
  data: UpdateInsurancePolicyDTO,
  /** The terms this edit changed. A coverage review and a comparison read these, not the policy row. */
  terms?: HomeownerPolicyTerms,
): Promise<InsurancePolicy> {
  if (data.propertyId) {
    const ownedProperty = await prisma.property.findFirst({
      where: { id: data.propertyId, homeownerProfileId },
      select: { id: true },
    });
    if (!ownedProperty) {
      throw new Error('The selected property does not belong to this homeowner.');
    }
  }
  const write = async (client: Prisma.TransactionClient) => client.insurancePolicy.update({
    where: { id: policyId, homeownerProfileId },
    data: {
      ...data,
      // An edit of only the terms still makes this a newer version of the policy.
      ...(terms ? { updatedAt: new Date() } : {}),
      ...(data.startDate && { startDate: new Date(data.startDate) }),
      ...(data.expiryDate && { expiryDate: new Date(data.expiryDate) }),
    } as Prisma.InsurancePolicyUpdateInput,
    include: { documents: true }
  });
  const rawUpdatedPolicy = terms
    ? await prisma.$transaction(async (tx) => {
      const policy = await write(tx);
      await saveHomeownerPolicyTerms(tx, policy, terms);
      return policy;
    })
    : await write(prisma);
  
  if (rawUpdatedPolicy.propertyId) {
    await markCoverageAnalysisStale(rawUpdatedPolicy.propertyId);
    await markItemCoverageAnalysesStale(rawUpdatedPolicy.propertyId);
    await markRiskPremiumOptimizerStale(rawUpdatedPolicy.propertyId);
    await markDoNothingRunsStale(rawUpdatedPolicy.propertyId);
    await markCoverageReviewsStale(rawUpdatedPolicy.propertyId);
  }

  return mapRawPolicyToInsurancePolicy(rawUpdatedPolicy);
}

export async function deleteInsurancePolicy(
  policyId: string, 
  homeownerProfileId: string
): Promise<InsurancePolicy> {
  const policyToDelete = await prisma.insurancePolicy.findUnique({
    where: { id: policyId, homeownerProfileId },
    select: { propertyId: true },
  });

  const rawDeletedPolicy = await prisma.insurancePolicy.delete({
    where: { id: policyId, homeownerProfileId },
  });

  if (policyToDelete?.propertyId) {
    await markCoverageAnalysisStale(policyToDelete.propertyId);
    await markItemCoverageAnalysesStale(policyToDelete.propertyId);
    await markRiskPremiumOptimizerStale(policyToDelete.propertyId);
    await markDoNothingRunsStale(policyToDelete.propertyId);
    await markCoverageReviewsStale(policyToDelete.propertyId);
  }
  
  return mapRawPolicyToInsurancePolicy(rawDeletedPolicy);
}


// ============================================================================
// DOCUMENT SERVICE LOGIC
// ============================================================================

interface CreateDocumentDTO {
  type: string;
  name: string;
  description?: string;
  propertyId?: string;
  warrantyId?: string;
  policyId?: string;
}

type DocumentWithOptionalSignedUrl = Document & {
  fileSignedUrl?: string | null;
};

async function buildDocumentResponse(rawDocument: Document): Promise<DocumentWithOptionalSignedUrl> {
  if (!rawDocument.fileUrl) {
    return { ...rawDocument, fileSignedUrl: null };
  }

  if (rawDocument.fileUrl.startsWith('data:')) {
    return { ...rawDocument, fileSignedUrl: rawDocument.fileUrl };
  }

  const bucket = process.env.S3_BUCKET;
  if (!bucket) {
    logger.warn({ documentId: rawDocument.id }, '[HOME_MANAGEMENT] S3_BUCKET missing; returning document key without presigned URL');
    return { ...rawDocument, fileSignedUrl: null };
  }

  try {
    const fileSignedUrl = await presignGetObject({
      bucket,
      key: rawDocument.fileUrl,
      expiresInSeconds: 3600,
      downloadFilename: rawDocument.name,
    });
    return { ...rawDocument, fileSignedUrl };
  } catch (error) {
    logger.error({ err: error, documentId: rawDocument.id }, '[HOME_MANAGEMENT] Failed to presign document URL');
    return { ...rawDocument, fileSignedUrl: null };
  }
}

/**
 * Handles the upload and database record creation for a new document.
 */
export async function createDocument(
  homeownerProfileId: string, 
  data: CreateDocumentDTO,
  file: Express.Multer.File, // Assuming file is provided by multer middleware
): Promise<DocumentWithOptionalSignedUrl> {
  // 1. INPUT VALIDATION (Simplified check)
  if (data.propertyId) {
    const property = await prisma.property.findFirst({
      where: { id: data.propertyId, homeownerProfileId },
    });
    if (!property) {
      throw new Error("Property not found or does not belong to homeowner.");
    }
  }

  if (data.warrantyId) {
    const warranty = await prisma.warranty.findFirst({
      where: { id: data.warrantyId, homeownerProfileId },
      select: { id: true },
    });
    if (!warranty) {
      throw new Error('Warranty not found or does not belong to homeowner.');
    }
  }

  if (data.policyId) {
    const policy = await prisma.insurancePolicy.findFirst({
      where: { id: data.policyId, homeownerProfileId },
      select: { id: true },
    });
    if (!policy) {
      throw new Error('Policy not found or does not belong to homeowner.');
    }
  }

  const { key } = await uploadDocumentBuffer({
    buffer: file.buffer,
    fileName: data.name || file.originalname,
    mimeType: file.mimetype,
    userId: homeownerProfileId,
    propertyId: data.propertyId ?? null,
  });

  // 2. CREATE DATABASE RECORD
  const rawDocument = await prisma.document.create({
    data: {
      uploadedBy: homeownerProfileId,
      type: data.type as DocumentType, 
      name: data.name,
      fileUrl: key,
      fileSize: file.size,
      mimeType: file.mimetype,
      description: data.description,

      // Relations
      property: data.propertyId ? { connect: { id: data.propertyId } } : undefined,
      warranty: data.warrantyId ? { connect: { id: data.warrantyId } } : undefined,
      insurancePolicy: data.policyId ? { connect: { id: data.policyId } } : undefined,
    } as Prisma.DocumentCreateInput,
  });
  // Uploading a file is not itself a property event: no Timeline moment is created for it.

  return buildDocumentResponse(rawDocument as Document);
}

/**
 * Lists all documents uploaded by the homeowner.
 */
export async function listDocuments(homeownerProfileId: string): Promise<DocumentWithOptionalSignedUrl[]> {
    const documents = await prisma.document.findMany({
        where: { uploadedBy: homeownerProfileId },
        orderBy: { createdAt: 'desc' },
    });

    return Promise.all(documents.map((document) => buildDocumentResponse(document as Document)));
}
