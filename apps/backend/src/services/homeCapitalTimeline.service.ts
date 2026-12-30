// apps/backend/src/services/homeCapitalTimeline.service.ts
import { CAPITAL_TIMELINE_MODEL_VERSION } from './capitalTimelineModelVersion';
import { prisma } from '../lib/prisma';
import { expectedLifeYears } from './itemLifecycle';
import { APIError } from '../middleware/error.middleware';
import {
  Prisma,
  HomeCapitalTimelineCategory,
  HomeCapitalTimelineEventType,
  HomeCapitalTimelineConfidence,
  HomeCapitalTimelinePriority,
  HomeCapitalTimelineStatus,
  HomeCapitalTimelineOverrideType,
  InventoryItemCategory,
  InventoryItemCondition,
} from '@prisma/client';
import {
  FinancialAssumptionInput,
  FinancialAssumptionService,
  deriveExpenseGrowthRate,
} from './financialAssumption.service';
import { projectValueAtYear } from './tools/financialProjectionMath';
import { NotificationService } from './notification.service';
import { homeReserveFundCalculationService } from './homeReserveFundCalculation.service';
import { getFinancialContextDecisions } from './financialContext/context';
import { logger } from '../lib/logger';

// ─── Phase-3: Seasonal/climate wear adjustment by state ────────────
// Multiplicative factor applied to lifespan (<1 shortens, >1 lengthens).
// Drives earlier window predictions for high-wear climates.
const CLIMATE_WEAR_FACTOR_BY_STATE: Record<string, Record<string, number>> = {
  FL: { HVAC: 0.82, ROOF: 0.85, EXTERIOR: 0.80, PLUMBING: 0.92 },   // Heat, humidity, hurricane
  TX: { HVAC: 0.85, ROOF: 0.87, EXTERIOR: 0.85 },                    // Heat, hail, convective storms
  LA: { HVAC: 0.82, ROOF: 0.83, EXTERIOR: 0.78, PLUMBING: 0.90 },   // Gulf humidity, flooding
  AZ: { HVAC: 0.88, ROOF: 0.90 },                                    // Extreme heat/UV
  CA: { ROOF: 0.93, EXTERIOR: 0.92 },                                // Wildfire smoke, UV
  MN: { PLUMBING: 0.88, EXTERIOR: 0.90, ROOF: 0.92 },               // Freeze/thaw cycles
  IL: { PLUMBING: 0.90, EXTERIOR: 0.92 },                           // Freeze/thaw
  WI: { PLUMBING: 0.88, EXTERIOR: 0.90 },                           // Severe freeze/thaw
};

function getClimateWearFactor(state: string, category: string): number {
  const stateFactors = CLIMATE_WEAR_FACTOR_BY_STATE[state.toUpperCase().trim()];
  return stateFactors?.[category] ?? 1.0;
}

// ─── Phase-3: Bundle coordination ───────────────────────────────────
// Items within BUNDLE_WINDOW_MONTHS of each other get a bundleGroup tag,
// enabling "coordinate these together for potential 10-15% contractor savings."
const BUNDLE_WINDOW_MONTHS = 6;

function assignBundleGroups(items: Array<{ windowStart: Date; windowEnd: Date }>) {
  const bundleGroupIds: (string | null)[] = new Array(items.length).fill(null);
  let groupCounter = 0;

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const startI = items[i].windowStart.getTime();
      const startJ = items[j].windowStart.getTime();
      const diffMonths = Math.abs(startI - startJ) / (30.44 * 24 * 60 * 60 * 1000);
      if (diffMonths <= BUNDLE_WINDOW_MONTHS) {
        const existingGroupI = bundleGroupIds[i];
        const existingGroupJ = bundleGroupIds[j];
        const groupId = existingGroupI ?? existingGroupJ ?? `bundle-${++groupCounter}`;
        bundleGroupIds[i] = groupId;
        bundleGroupIds[j] = groupId;
      }
    }
  }

  return bundleGroupIds;
}

// ─── Category defaults ─────────────────────────────────────────────
type CategoryDefault = {
  lifespanYears: number;
  costMinCents: number;
  costMaxCents: number;
  eventType: HomeCapitalTimelineEventType;
};

const CATEGORY_DEFAULTS: Record<HomeCapitalTimelineCategory, CategoryDefault> = {
  ROOF:         { lifespanYears: 25, costMinCents: 800000,  costMaxCents: 1500000, eventType: 'REPLACE' },
  HVAC:         { lifespanYears: 15, costMinCents: 500000,  costMaxCents: 1200000, eventType: 'REPLACE' },
  WATER_HEATER: { lifespanYears: 12, costMinCents: 100000,  costMaxCents: 300000,  eventType: 'REPLACE' },
  APPLIANCE:    { lifespanYears: 12, costMinCents: 80000,   costMaxCents: 250000,  eventType: 'REPLACE' },
  PLUMBING:     { lifespanYears: 30, costMinCents: 300000,  costMaxCents: 800000,  eventType: 'MAJOR_REPAIR' },
  ELECTRICAL:   { lifespanYears: 30, costMinCents: 200000,  costMaxCents: 600000,  eventType: 'MAJOR_REPAIR' },
  EXTERIOR:     { lifespanYears: 20, costMinCents: 300000,  costMaxCents: 1000000, eventType: 'MAJOR_REPAIR' },
  FOUNDATION:   { lifespanYears: 50, costMinCents: 500000,  costMaxCents: 2000000, eventType: 'MAJOR_REPAIR' },
  OTHER:        { lifespanYears: 15, costMinCents: 100000,  costMaxCents: 500000,  eventType: 'REPLACE' },
};

/** The planning default for a category (expected life and cost range in today's dollars), for answers that must quote the timeline's own assumption. */
export function capitalCategoryDefault(category: HomeCapitalTimelineCategory): { lifespanYears: number; costMinCents: number; costMaxCents: number } {
  const { lifespanYears, costMinCents, costMaxCents } = CATEGORY_DEFAULTS[category];
  return { lifespanYears, costMinCents, costMaxCents };
}

const SHARED_LIFE_CATEGORIES: ReadonlySet<HomeCapitalTimelineCategory> = new Set<HomeCapitalTimelineCategory>(['APPLIANCE', 'HVAC', 'WATER_HEATER', 'ROOF']);

// ─── Helpers ────────────────────────────────────────────────────────
/**
 * The timeline category for an inventory item. A water heater or a roof is recorded under a broad inventory category (Plumbing, Roof & exterior),
 * but the timeline has its own WATER_HEATER and ROOF defaults: a 10-year-old water heater planned on the 30-year plumbing default fell outside the
 * horizon and vanished from the timeline and reserve answers (browser run 2026-12-13).
 */
export function mapInventoryCategory(cat: InventoryItemCategory, item?: { name?: string | null; assetType?: string | null }): HomeCapitalTimelineCategory {
  const label = `${item?.name ?? ''} ${item?.assetType ?? ''}`.toLowerCase().replace(/_/g, ' ');
  if (/\b(?:water heater|hot water (?:heater|tank)|tankless)\b/.test(label)) return 'WATER_HEATER';
  if (/\broof(?:ing)?\b/.test(label) && (cat === 'ROOF_EXTERIOR' || cat === 'EXTERIOR' || cat === 'OTHER')) return 'ROOF';
  switch (cat) {
    case 'HVAC':          return 'HVAC';
    case 'PLUMBING':      return 'PLUMBING';
    case 'ELECTRICAL':    return 'ELECTRICAL';
    case 'ROOF_EXTERIOR': return 'EXTERIOR';
    case 'APPLIANCE':     return 'APPLIANCE';
    case 'SAFETY':        return 'ELECTRICAL';
    case 'SMART_HOME':    return 'ELECTRICAL';
    default:              return 'OTHER';
  }
}

function conditionMultiplier(cond: InventoryItemCondition): number {
  switch (cond) {
    case 'NEW':     return 1.10;
    case 'GOOD':    return 1.00;
    case 'FAIR':    return 0.85;
    case 'POOR':    return 0.70;
    case 'UNKNOWN': return 1.00;
    default:        return 1.00;
  }
}

function ageInYears(date: Date | null | undefined, fallback: number): number {
  if (!date) return fallback;
  const ms = Date.now() - new Date(date).getTime();
  return Math.max(0, ms / (365.25 * 24 * 60 * 60 * 1000));
}

function addYears(date: Date, years: number): Date {
  const d = new Date(date);
  d.setFullYear(d.getFullYear() + Math.floor(years));
  d.setMonth(d.getMonth() + Math.round((years % 1) * 12));
  return d;
}

function centsToUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function scoreConfidence(
  hasInstallDate: boolean,
  hasCondition: boolean,
  hasReplacementCost: boolean,
): HomeCapitalTimelineConfidence {
  const score = (hasInstallDate ? 1 : 0) + (hasCondition ? 1 : 0) + (hasReplacementCost ? 1 : 0);
  if (score >= 3) return 'HIGH';
  if (score >= 1) return 'MEDIUM';
  return 'LOW';
}

function scorePriority(yearsUntil: number): HomeCapitalTimelinePriority {
  if (yearsUntil <= 2) return 'HIGH';
  if (yearsUntil <= 5) return 'MEDIUM';
  return 'LOW';
}

function overallConfidence(confidences: HomeCapitalTimelineConfidence[]): HomeCapitalTimelineConfidence {
  if (confidences.length === 0) return 'MEDIUM';
  if (confidences.includes('LOW')) return 'LOW';
  if (confidences.includes('MEDIUM')) return 'MEDIUM';
  return 'HIGH';
}

// ─── Confidence factor helpers ───────────────────────────────────────
const INVENTORY_CONFIDENCE_SELECT = {
  name: true,
  brand: true,
  model: true,
  installedOn: true,
  purchasedOn: true,
  condition: true,
  replacementCostCents: true,
} as const;

function computeMissingFactors(inv: {
  installedOn: Date | null;
  purchasedOn: Date | null;
  condition: string;
  replacementCostCents: number | null;
} | null): string[] {
  if (!inv) return [];
  const missing: string[] = [];
  if (!inv.purchasedOn) missing.push('INSTALL_DATE');
  if (inv.condition === 'UNKNOWN') missing.push('CONDITION');
  if (inv.replacementCostCents == null) missing.push('REPLACEMENT_COST');
  return missing;
}

// Strips the extra confidence-select fields from inventoryItem and attaches
// missingFactors directly on each timeline item before returning to the controller.
function attachMissingFactors(analysis: any): any {
  if (!analysis) return analysis;
  return {
    ...analysis,
    items: (analysis.items ?? []).map((item: any) => {
      const inv = item.inventoryItem ?? null;
      return {
        ...item,
        inventoryItem: inv ? { name: inv.name, brand: inv.brand, model: inv.model } : null,
        missingFactors: computeMissingFactors(inv),
      };
    }),
  };
}

// ─── Home Digital Twin evidence ──────────────────────────────────────

type TwinTimelineEvidence = {
  installYear: number | null;
  isReported: boolean; // REPORTED/VERIFIED/DOCUMENT_DERIVED — safe to use in place of the flat age fallback
  hasConflict: boolean;
  componentLabel: string;
};

/**
 * Loads install-year evidence the Home Digital Twin already resolved for
 * this property's inventory-backed components, keyed by inventoryItemId.
 * Capital Timeline's own lifespan/window/cost math is untouched — this
 * only replaces the flat "assume 5 years old" fallback when a real,
 * evidence-bounded age exists, and flags conflicting records it has no
 * way to detect on its own (it never looks at the property profile).
 */
async function loadTwinTimelineEvidence(
  propertyId: string,
): Promise<Map<string, TwinTimelineEvidence>> {
  const evidence = new Map<string, TwinTimelineEvidence>();

  const twin = await prisma.homeDigitalTwin.findUnique({
    where: { propertyId },
    select: { id: true },
  });
  if (!twin) return evidence;

  const components = await prisma.homeTwinComponent.findMany({
    where: {
      digitalTwinId: twin.id,
      lifecycleState: 'ACTIVE',
      sourceType: 'INVENTORY',
      sourceReferenceId: { not: null },
    },
    select: {
      label: true,
      componentType: true,
      sourceReferenceId: true,
      projectedFacts: {
        where: { fieldName: 'installYear' },
        select: { valueNumeric: true, factState: true },
      },
    },
  });

  for (const component of components) {
    const inventoryItemId = component.sourceReferenceId;
    if (!inventoryItemId) continue;
    const fact = component.projectedFacts[0];
    if (!fact) continue;

    evidence.set(inventoryItemId, {
      installYear: fact.valueNumeric,
      isReported: fact.factState === 'REPORTED' || fact.factState === 'VERIFIED' || fact.factState === 'DOCUMENT_DERIVED',
      hasConflict: fact.factState === 'CONFLICTED',
      componentLabel: component.label ?? component.componentType,
    });
  }

  return evidence;
}

// ─── Service ────────────────────────────────────────────────────────
export class HomeCapitalTimelineService {
  private financialAssumptionService = new FinancialAssumptionService();

  // ── Get latest READY analysis ─────────────────────────────────────
  async getLatestTimeline(propertyId: string) {
    const analysis = await prisma.homeCapitalTimelineAnalysis.findFirst({
      where: { propertyId },
      orderBy: { computedAt: 'desc' },
      include: {
        items: {
          orderBy: { windowStart: 'asc' },
          include: {
            inventoryItem: { select: INVENTORY_CONFIDENCE_SELECT },
          },
        },
      },
    });
    return attachMissingFactors(analysis);
  }

  // ── Run timeline computation ──────────────────────────────────────
  async runTimeline(
    propertyId: string,
    homeownerProfileId: string,
    horizonYears: number,
    options?: {
      assumptionSetId?: string;
      financialAssumptions?: FinancialAssumptionInput;
      createdByUserId?: string | null;
      propertyContextVersion?: string | null;
      awaitReserveFundSync?: boolean;
    }
  ) {
    // 1. Fetch inputs (Phase-3: also fetch property state for climate adjustments)
    const [propertyRecord, inventoryItems, homeEvents, overrides, twinEvidenceByItem] = await Promise.all([
      prisma.property.findUnique({ where: { id: propertyId }, select: { state: true } }),
      prisma.inventoryItem.findMany({
        where: { propertyId },
        select: {
          id: true, name: true, category: true, assetType: true, condition: true,
          installedOn: true, purchasedOn: true, lastServicedOn: true,
          replacementCostCents: true, brand: true, model: true,
        },
      }),
      prisma.homeEvent.findMany({
        where: {
          propertyId,
          type: { in: ['REPAIR', 'MAINTENANCE', 'INSPECTION'] as any },
        },
        select: { id: true, inventoryItemId: true, type: true, occurredAt: true },
      }),
      prisma.homeCapitalTimelineOverride.findMany({
        where: { propertyId },
      }),
      loadTwinTimelineEvidence(propertyId),
    ]);

    const financialContext = await this.financialAssumptionService.resolveForTool({
      propertyId,
      toolKey: 'HOME_CAPITAL_TIMELINE',
      assumptionSetId: options?.assumptionSetId,
      requestOverrides: options?.financialAssumptions,
      canonicalDefaults: {
        inflationRate: 0.035,
        maintenanceGrowthRate: 0.045,
        insuranceGrowthRate: 0.05,
        propertyTaxGrowthRate: 0.035,
        appreciationRate: 0.04,
        rentGrowthRate: 0.03,
        interestRate: 0.065,
        sellingCostPercent: 0.06,
      },
      createdByUserId: options?.createdByUserId ?? null,
    });
    const capitalCostGrowthRate = deriveExpenseGrowthRate(financialContext.assumptions);

    // Index overrides by inventoryItemId
    const overridesByItem = new Map<string | null, typeof overrides>();
    for (const o of overrides) {
      const key = o.inventoryItemId;
      if (!overridesByItem.has(key)) overridesByItem.set(key, []);
      overridesByItem.get(key)!.push(o);
    }

    // Index events by inventoryItemId
    const eventsByItem = new Map<string, typeof homeEvents>();
    for (const e of homeEvents) {
      if (!e.inventoryItemId) continue;
      if (!eventsByItem.has(e.inventoryItemId)) eventsByItem.set(e.inventoryItemId, []);
      eventsByItem.get(e.inventoryItemId)!.push(e);
    }

    const propertyState = String(propertyRecord?.state || '').toUpperCase().trim();
    const now = new Date();
    const horizonEnd = addYears(now, horizonYears);
    const itemsToCreate: Array<{
      propertyId: string;
      inventoryItemId: string | null;
      category: HomeCapitalTimelineCategory;
      eventType: HomeCapitalTimelineEventType;
      windowStart: Date;
      windowEnd: Date;
      estimatedCostMinCents: number | null;
      estimatedCostMaxCents: number | null;
      currency: string;
      confidence: HomeCapitalTimelineConfidence;
      priority: HomeCapitalTimelinePriority;
      why: string;
    }> = [];

    // 2. Process each inventory item
    for (const item of inventoryItems) {
      const timelineCat = mapInventoryCategory(item.category, item);
      const defaults = CATEGORY_DEFAULTS[timelineCat];

      // Check DISABLE_ITEM override
      const itemOverrides = [
        ...(overridesByItem.get(item.id) || []),
        ...(overridesByItem.get(null) || []).filter(o => o.type === 'DISABLE_ITEM'),
      ];
      if (itemOverrides.some(o => o.type === 'DISABLE_ITEM')) continue;

      // Home Digital Twin evidence for this inventory item, if any.
      const twinEvidence = twinEvidenceByItem.get(item.id);
      const age = ageInYears(item.purchasedOn, 5);

      // Adjusted lifespan (Phase-3: apply climate/seasonal wear factor)
      const climateFactor = getClimateWearFactor(propertyState, timelineCat);
      // One appliance, one life: the table the Status Board and failure risk read, not a single figure for every appliance.
      const typicalLife = SHARED_LIFE_CATEGORIES.has(timelineCat) ? expectedLifeYears({ name: item.name, assetType: item.assetType, category: item.category }) : defaults.lifespanYears;
      let adjustedLifespan = typicalLife * conditionMultiplier(item.condition) * climateFactor;

      // Repair frequency adjustment
      const repairEvents = eventsByItem.get(item.id) || [];
      const repairCount = repairEvents.filter(e => String(e.type) === 'REPAIR').length;
      if (repairCount >= 3) adjustedLifespan *= 0.80;
      else if (repairCount >= 1) adjustedLifespan *= 0.90;

      // ADJUST_REMAINING_LIFE override
      const remainingLifeOverride = itemOverrides.find(o => o.type === 'ADJUST_REMAINING_LIFE');
      let remainingLife: number;
      if (remainingLifeOverride) {
        const payload = remainingLifeOverride.payload as any;
        remainingLife = Number(payload?.remainingYears ?? (adjustedLifespan - age));
      } else {
        remainingLife = adjustedLifespan - age;
      }

      // Window calculation
      let windowStart: Date;
      let windowEnd: Date;

      const plannedDateOverride = itemOverrides.find(o => o.type === 'PLANNED_DATE');
      const plannedWindowOverride = itemOverrides.find(o => o.type === 'PLANNED_WINDOW');

      if (plannedDateOverride) {
        const payload = plannedDateOverride.payload as any;
        const d = new Date(payload?.date);
        windowStart = addYears(d, -0.5);
        windowEnd = addYears(d, 0.5);
      } else if (plannedWindowOverride) {
        const payload = plannedWindowOverride.payload as any;
        windowStart = new Date(payload?.start);
        windowEnd = new Date(payload?.end);
      } else {
        windowStart = addYears(now, Math.max(0, remainingLife - 1));
        windowEnd = addYears(now, Math.max(0.5, remainingLife + 1));
      }

      // Skip if past horizon
      if (windowStart > horizonEnd) continue;
      // If window already passed, clamp start to now
      if (windowEnd < now) continue;

      // Cost calculation
      let costMin = defaults.costMinCents;
      let costMax = defaults.costMaxCents;

      const costOverride = itemOverrides.find(o => o.type === 'COST_OVERRIDE');
      if (costOverride) {
        const payload = costOverride.payload as any;
        if (payload?.minCents != null) costMin = Number(payload.minCents);
        if (payload?.maxCents != null) costMax = Number(payload.maxCents);
      } else if (item.replacementCostCents) {
        // Use item's known cost as midpoint, ±20%
        costMin = Math.round(item.replacementCostCents * 0.8);
        costMax = Math.round(item.replacementCostCents * 1.2);
      }

      const windowMid = new Date((windowStart.getTime() + windowEnd.getTime()) / 2);
      const yearsUntilEvent = Math.max(
        0,
        (windowMid.getTime() - now.getTime()) / (365.25 * 24 * 60 * 60 * 1000)
      );
      costMin = Math.round(projectValueAtYear(costMin, capitalCostGrowthRate, yearsUntilEvent));
      costMax = Math.round(projectValueAtYear(costMax, capitalCostGrowthRate, yearsUntilEvent));

      // Confidence & priority
      const hasInstallDate = !!item.purchasedOn;
      const hasCondition = item.condition !== 'UNKNOWN';
      const hasReplacementCost = !!(item.replacementCostCents || costOverride);
      let confidence = scoreConfidence(hasInstallDate, hasCondition, hasReplacementCost);
      // Conflicting Home Record sources mean this window rests on a
      // disputed date — never present that as HIGH confidence, regardless
      // of what the other factors say.
      if (twinEvidence?.hasConflict && confidence === 'HIGH') confidence = 'MEDIUM';

      const yearsUntil = Math.max(0, remainingLife);
      const priority = scorePriority(yearsUntil);

      // Generate "why" explanation
      const whyParts: string[] = [];
      const itemLabel = item.name || timelineCat;
      whyParts.push(`${itemLabel} is estimated at ~${age.toFixed(1)} years old.`);
      whyParts.push(`Typical ${timelineCat.toLowerCase().replace(/_/g, ' ')} lifespan is ${typicalLife} years.`);
      if (item.condition !== 'UNKNOWN') {
        whyParts.push(`Condition is ${item.condition.toLowerCase()}, adjusting expected lifespan.`);
      }
      if (repairCount > 0) {
        whyParts.push(`${repairCount} repair event(s) on record suggest increased wear.`);
      }
      if (climateFactor < 1.0 && propertyState) {
        whyParts.push(`Climate/seasonal wear factor applied for ${propertyState} (${(climateFactor * 100).toFixed(0)}% of standard lifespan).`);
      }
      if (remainingLifeOverride) {
        whyParts.push(`Remaining life manually set to ${(remainingLifeOverride.payload as any)?.remainingYears} years.`);
      }
      if (twinEvidence?.hasConflict) {
        whyParts.push(
          `Your Home Record has two different install dates on file for ${twinEvidence.componentLabel} — confirm which is right before relying on this window.`,
        );
      }
      whyParts.push(
        `Future cost projected with ${(capitalCostGrowthRate * 100).toFixed(1)}% annual capital-cost growth.`
      );
      whyParts.push(`Estimated cost range: ${centsToUsd(costMin)} – ${centsToUsd(costMax)}.`);

      itemsToCreate.push({
        propertyId,
        inventoryItemId: item.id,
        category: timelineCat,
        eventType: defaults.eventType,
        windowStart,
        windowEnd,
        estimatedCostMinCents: costMin,
        estimatedCostMaxCents: costMax,
        currency: 'USD',
        confidence,
        priority,
        why: whyParts.join(' '),
      });
    }

    // 3. Sort by windowStart
    itemsToCreate.sort((a, b) => a.windowStart.getTime() - b.windowStart.getTime());

    // Phase-3: Bundling coordination — tag items close in time as a bundle group
    const bundleGroups = assignBundleGroups(itemsToCreate);
    const bundleGroupCounts = new Map<string, number>();
    for (const gid of bundleGroups) {
      if (gid) bundleGroupCounts.set(gid, (bundleGroupCounts.get(gid) ?? 0) + 1);
    }
    for (let i = 0; i < itemsToCreate.length; i++) {
      const gid = bundleGroups[i];
      if (gid && (bundleGroupCounts.get(gid) ?? 0) >= 2) {
        // Append bundling note to why text
        const existing = itemsToCreate[i].why;
        if (!existing.includes('bundle')) {
          (itemsToCreate[i] as any).why =
            existing +
            ` Bundling with other items in a similar timeframe (group ${gid}) may reduce contractor costs by 10–15%.`;
        }
      }
    }

    // 4. Overall confidence & summary
    const confidences = itemsToCreate.map(i => i.confidence);
    const totalConfidence = overallConfidence(confidences);

    const totalMin = itemsToCreate.reduce((s, i) => s + (i.estimatedCostMinCents ?? 0), 0);
    const totalMax = itemsToCreate.reduce((s, i) => s + (i.estimatedCostMaxCents ?? 0), 0);
    const savingsSignalNote =
      financialContext.savingsRealizationAnnual !== null && financialContext.savingsRealizationAnnual > 0
        ? ` Savings realization context (~$${Math.round(financialContext.savingsRealizationAnnual).toLocaleString()}/yr) was considered for planning posture.`
        : '';
    const summary = itemsToCreate.length > 0
      ? `${itemsToCreate.length} major expense(s) totaling ${centsToUsd(totalMin)} – ${centsToUsd(totalMax)} expected over the next ${horizonYears} years.${savingsSignalNote}`
      : `No major capital expenses predicted within the next ${horizonYears} years.`;

    // 5. Persist (delete prior, create new)
    await prisma.$transaction(async (tx) => {
      // Delete old analyses for this property
      await tx.homeCapitalTimelineItem.deleteMany({
        where: { analysis: { propertyId } },
      });
      await tx.homeCapitalTimelineAnalysis.deleteMany({
        where: { propertyId },
      });
    });

    const timelineJson: Prisma.InputJsonArray = itemsToCreate.map((item, index): Prisma.InputJsonObject => {
      const bundleGroup = bundleGroups[index];
      const hasBundleGroup =
        typeof bundleGroup === 'string' && (bundleGroupCounts.get(bundleGroup) ?? 0) >= 2;

      const timelineItem: Prisma.InputJsonObject = {
        propertyId: item.propertyId,
        inventoryItemId: item.inventoryItemId,
        category: item.category,
        eventType: item.eventType,
        windowStart: item.windowStart.toISOString(),
        windowEnd: item.windowEnd.toISOString(),
        estimatedCostMinCents: item.estimatedCostMinCents,
        estimatedCostMaxCents: item.estimatedCostMaxCents,
        currency: item.currency,
        confidence: item.confidence,
        priority: item.priority,
        why: item.why,
        ...(hasBundleGroup
          ? { bundleGroupId: bundleGroup }
          : {}),
      };

      return timelineItem;
    });

    const itemsForCreate: Prisma.HomeCapitalTimelineItemCreateWithoutAnalysisInput[] =
      itemsToCreate.map((item) => ({
        property: { connect: { id: item.propertyId } },
        ...(item.inventoryItemId ? { inventoryItem: { connect: { id: item.inventoryItemId } } } : {}),
        category: item.category,
        eventType: item.eventType,
        windowStart: item.windowStart,
        windowEnd: item.windowEnd,
        estimatedCostMinCents: item.estimatedCostMinCents,
        estimatedCostMaxCents: item.estimatedCostMaxCents,
        currency: item.currency,
        confidence: item.confidence,
        priority: item.priority,
        why: item.why,
      }));

    const analysis = await prisma.homeCapitalTimelineAnalysis.create({
      data: {
        homeownerProfileId,
        propertyId,
        status: 'READY',
        confidence: totalConfidence,
        horizonYears,
        summary,
        inputsSnapshot: {
          _propertyContextVersion: options?.propertyContextVersion ?? null,
          _modelVersion: CAPITAL_TIMELINE_MODEL_VERSION,
          inventoryItemCount: inventoryItems.length,
          overrideCount: overrides.length,
          horizonYears,
          assumptionSetId: financialContext.assumptionSetId,
          preferenceProfileId: financialContext.preferenceProfileId,
          financialAssumptions: financialContext.assumptions,
          sharedSignalsUsed: financialContext.sharedSignalsUsed,
          readPriorityOrder: [
            'CANONICAL',
            'ASSUMPTION_SET',
            'PREFERENCE_PROFILE',
            'SIGNALS',
            'SNAPSHOT',
          ],
        },
        timelineJson,
        items: {
          create: itemsForCreate,
        },
      },
      include: {
        items: {
          orderBy: { windowStart: 'asc' },
          include: {
            inventoryItem: { select: INVENTORY_CONFIDENCE_SELECT },
          },
        },
      },
    });

    // The generated timeline becomes part of FINANCIAL context itself. Refresh
    // once after persistence and stamp the stable post-generation version so
    // the output does not report itself stale immediately.
    let effectiveContextVersion = options?.propertyContextVersion ?? null;
    let contextAllowsEffects = true;
    if (options?.createdByUserId) {
      const refreshedContext = await getFinancialContextDecisions(
        propertyId,
        options.createdByUserId,
        'CAPITAL_TIMELINE',
      );
      effectiveContextVersion = refreshedContext.contextVersion;
      contextAllowsEffects = refreshedContext.decisions.capitalPlanning.status === 'APPLICABLE';
      const currentSnapshot = analysis.inputsSnapshot && typeof analysis.inputsSnapshot === 'object'
        && !Array.isArray(analysis.inputsSnapshot)
        ? analysis.inputsSnapshot as Prisma.JsonObject
        : {};
      analysis.inputsSnapshot = {
        ...currentSnapshot,
        _propertyContextVersion: effectiveContextVersion,
      };
      await prisma.homeCapitalTimelineAnalysis.update({
        where: { id: analysis.id },
        data: { inputsSnapshot: analysis.inputsSnapshot as Prisma.InputJsonObject },
      });
    }

    // Fire-and-forget in-app alerts for HIGH priority items due within 18 months
    const enriched = attachMissingFactors(analysis);
    if (options?.createdByUserId && contextAllowsEffects) {
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() + 18);
      const urgentItems = (enriched.items ?? []).filter(
        (item: any) =>
          item.priority === 'HIGH' && new Date(item.windowStart) <= cutoff
      );
      if (urgentItems.length > 0) {
        const userId = options.createdByUserId;
        Promise.all(
          urgentItems.map((item: any) => {
            const name = item.inventoryItem?.name || String(item.category).replace(/_/g, ' ');
            const startYear = new Date(item.windowStart).getFullYear();
            return NotificationService.create({
              userId,
              type: 'CAPITAL_TIMELINE_ALERT',
              title: `Upcoming capital expense: ${name}`,
              message: `Your ${name} is projected for replacement around ${startYear}. Start planning now to avoid surprises.`,
              actionUrl: `/dashboard/properties/${propertyId}/tools/capital-timeline`,
              entityType: 'HOME_CAPITAL_TIMELINE',
              entityId: enriched.id,
              metadata: { propertyId, itemId: item.id, category: item.category, windowStart: item.windowStart },
            });
          })
        ).catch(() => {/* never throw — notifications are best-effort */});
      }
    }

    // Keep the Reserve Fund Planner's target in sync with this fresh timeline.
    // Normal timeline runs retain the fire-and-forget behavior; the inline
    // Reserve Fund flow can await synchronization before refreshing its UI.
    if (contextAllowsEffects) {
      const reserveContext = options?.createdByUserId
        ? await getFinancialContextDecisions(propertyId, options.createdByUserId, 'RESERVE_FUND')
        : null;
      const reserveSync = homeReserveFundCalculationService.recalculate(
        propertyId,
        'TIMELINE_REFRESH',
        reserveContext?.contextVersion ?? null,
        options?.createdByUserId ?? null,
      );
      if (options?.awaitReserveFundSync) {
        await reserveSync;
      } else {
        reserveSync.catch((err) =>
          logger.warn({ err, propertyId }, '[HomeCapitalTimeline] reserve fund recalculation failed')
        );
      }
    }

    return enriched;
  }

  // ── Overrides CRUD ────────────────────────────────────────────────
  async listOverrides(propertyId: string, filters?: { inventoryItemId?: string }) {
    const where: any = { propertyId };
    if (filters?.inventoryItemId) where.inventoryItemId = filters.inventoryItemId;
    return prisma.homeCapitalTimelineOverride.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  async createOverride(propertyId: string, body: {
    inventoryItemId?: string | null;
    type: HomeCapitalTimelineOverrideType;
    payload: any;
    note?: string | null;
  }) {
    const override = await prisma.homeCapitalTimelineOverride.create({
      data: {
        propertyId,
        inventoryItemId: body.inventoryItemId ?? null,
        type: body.type,
        payload: body.payload,
        note: body.note ?? null,
      },
    });
    await this.markLatestStale(propertyId);
    return override;
  }

  async updateOverride(propertyId: string, overrideId: string, body: any) {
    const existing = await prisma.homeCapitalTimelineOverride.findFirst({
      where: { id: overrideId, propertyId },
    });
    if (!existing) throw new APIError('Override not found', 404, 'OVERRIDE_NOT_FOUND');

    const updated = await prisma.homeCapitalTimelineOverride.update({
      where: { id: overrideId },
      data: body,
    });
    await this.markLatestStale(propertyId);
    return updated;
  }

  async deleteOverride(propertyId: string, overrideId: string) {
    const existing = await prisma.homeCapitalTimelineOverride.findFirst({
      where: { id: overrideId, propertyId },
    });
    if (!existing) throw new APIError('Override not found', 404, 'OVERRIDE_NOT_FOUND');

    await prisma.homeCapitalTimelineOverride.delete({ where: { id: overrideId } });
    await this.markLatestStale(propertyId);
  }

  // ── Mark latest analysis as STALE ─────────────────────────────────
  private async markLatestStale(propertyId: string) {
    const latest = await prisma.homeCapitalTimelineAnalysis.findFirst({
      where: { propertyId, status: 'READY' },
      orderBy: { computedAt: 'desc' },
      select: { id: true },
    });
    if (latest) {
      await prisma.homeCapitalTimelineAnalysis.update({
        where: { id: latest.id },
        data: { status: 'STALE' },
      });
    }
  }
}
