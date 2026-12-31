import {
  ClimateRegion,
  InventoryItem,
  InventoryItemCategory,
  PredictionStatus,
  Prisma,
  ServiceCategory,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';
import { incrementStreak, StreakUpdateResult } from './gamification.service';
import { mapInventoryToServiceCategory } from '../utils/inventoryServiceCategory.util';
import { logger } from '../lib/logger';
import { addCalendarMonths as addMonths } from '../utils/calendarMonths';
import { cameAround } from './recurringTaskReturn.service';

type RuleGroupKey = 'HVAC' | 'WATER_HEATER' | 'ROOF';

type RuleDefinition = {
  /** Saved on the tasks made for it. Never change or reuse one. */
  id: string;
  taskName: string;
  intervalMonths: number;
  basePriority: number;
  seasonalTuneUp?: boolean;
};

type ForecastCandidate = {
  propertyId: string;
  inventoryItemId: string;
  taskName: string;
  predictedDate: Date;
  priority: number;
  reasoning: string;
  confidenceScore: number;
};

export const MAINTENANCE_RULES: Record<RuleGroupKey, RuleDefinition[]> = {
  HVAC: [
    {
      id: 'HVAC_FILTER_CHANGE',
      taskName: 'Filter Change',
      intervalMonths: 3,
      basePriority: 3,
    },
    {
      id: 'HVAC_TUNE_UP',
      taskName: 'Professional Tune-up',
      intervalMonths: 12,
      basePriority: 4,
      seasonalTuneUp: true,
    },
  ],
  WATER_HEATER: [
    {
      id: 'WATER_HEATER_FLUSH',
      taskName: 'Tank Flush',
      intervalMonths: 12,
      basePriority: 3,
    },
  ],
  ROOF: [
    {
      id: 'ROOF_GUTTER_CLEANING',
      taskName: 'Gutter Cleaning',
      intervalMonths: 6,
      basePriority: 3,
    },
    {
      id: 'ROOF_VISUAL_INSPECTION',
      taskName: 'Visual Inspection',
      intervalMonths: 12,
      basePriority: 4,
    },
  ],
};

const WATER_HEATER_HINTS = ['water heater', 'hot water', 'tankless'];
const FORECAST_WINDOW_MONTHS = 12;

type MaintenancePredictionWithItem = Prisma.MaintenancePredictionGetPayload<{
  include: {
    inventoryItem: {
      select: {
        id: true;
        name: true;
        category: true;
        lastServicedOn: true;
        isVerified: true;
      };
    };
    booking: {
      select: {
        id: true;
        status: true;
      };
    };
  };
}>;

export type ForecastPredictionDTO = MaintenancePredictionWithItem & {
  recommendedServiceCategory: ServiceCategory;
};

export type ForecastObligationDTO = ForecastPredictionDTO & {
  occurrenceCount: number;
  intervalMonths: number | null;
  additionalPredictedDates: Date[];
};

export type ForecastStatusUpdateResult = {
  prediction: ForecastPredictionDTO;
  streak: StreakUpdateResult | null;
};

type ForecastGenerationResult = {
  propertyId: string;
  windowMonths: number;
  generatedAt: string;
  totalCandidates: number;
  created: number;
  updated: number;
};

const forecastGenerationInFlight = new Map<string, Promise<ForecastGenerationResult>>();

function isWaterHeaterItem(item: Pick<InventoryItem, 'category' | 'name'>): boolean {
  if (
    item.category !== InventoryItemCategory.PLUMBING &&
    item.category !== InventoryItemCategory.APPLIANCE
  ) {
    return false;
  }
  const lower = item.name.toLowerCase();
  return WATER_HEATER_HINTS.some((hint) => lower.includes(hint));
}

/**
 * All rule groups require isVerified — predictions are only generated for
 * assets the homeowner has confirmed, ensuring schedule accuracy.
 */
function resolveRuleGroup(item: Pick<InventoryItem, 'category' | 'name' | 'isVerified'>): RuleGroupKey | null {
  if (!item.isVerified) return null;

  if (item.category === InventoryItemCategory.HVAC) return 'HVAC';
  if (item.category === InventoryItemCategory.ROOF_EXTERIOR) return 'ROOF';
  if (isWaterHeaterItem(item)) return 'WATER_HEATER';

  return null;
}

/**
 * Confidence scoring per spec:
 *   0.95 — verified via OCR label scan or AI photo oracle (high signal fidelity)
 *   0.60 — manually entered by homeowner (self-reported)
 *   0.85 — verified by other means (e.g. mobile scan, integration)
 *   0.50 — unverified item (category-average fallback only)
 */
function getConfidenceScore(
  item: Pick<InventoryItem, 'isVerified' | 'sourceType' | 'verificationSource'>
): number {
  if (!item.isVerified) return 0.50;
  const src = String(item.verificationSource ?? '').toUpperCase().trim();
  if (src === 'OCR_LABEL' || src === 'AI_ORACLE') return 0.95;
  if (src === 'MANUAL') return 0.60;
  return 0.85; // verified but source not OCR/manual (e.g. mobile scan, integration)
}

function getAssetAgeYears(
  item: Pick<InventoryItem, 'installedOn' | 'purchasedOn'>,
  now: Date
): number | null {
  const baseDate = item.purchasedOn;
  if (!baseDate) return null;

  const msPerYear = 365.25 * 24 * 60 * 60 * 1000;
  const age = (now.getTime() - baseDate.getTime()) / msPerYear;
  if (!Number.isFinite(age) || age < 0) return null;
  return age;
}

function clampPriority(priority: number): number {
  return Math.min(5, Math.max(1, Math.round(priority)));
}

function normalizeToMidday(date: Date): Date {
  const normalized = new Date(date);
  normalized.setHours(12, 0, 0, 0);
  return normalized;
}

function startOfWindow(now: Date): Date {
  const value = new Date(now);
  value.setHours(0, 0, 0, 0);
  return value;
}

function endOfWindow(now: Date): Date {
  const value = addMonths(now, FORECAST_WINDOW_MONTHS);
  value.setHours(23, 59, 59, 999);
  return value;
}

function climateTuneUpMonths(climateRegion: ClimateRegion): [number, number] {
  switch (climateRegion) {
    case ClimateRegion.VERY_COLD:
    case ClimateRegion.COLD:
      return [4, 10]; // May, November
    case ClimateRegion.WARM:
    case ClimateRegion.TROPICAL:
      return [2, 9]; // March, October
    case ClimateRegion.MODERATE:
    default:
      return [3, 9]; // April, October
  }
}

function nextSeasonalTuneUpDate(now: Date, climateRegion: ClimateRegion): Date {
  const [springMonth, fallMonth] = climateTuneUpMonths(climateRegion);
  const candidates: Date[] = [];
  const currentYear = now.getFullYear();

  for (const yearOffset of [0, 1]) {
    const year = currentYear + yearOffset;
    for (const month of [springMonth, fallMonth]) {
      const candidate = new Date(year, month - 1, 15, 12, 0, 0, 0);
      if (candidate.getTime() > now.getTime()) {
        candidates.push(candidate);
      }
    }
  }

  candidates.sort((a, b) => a.getTime() - b.getTime());
  return candidates[0] ?? addMonths(now, 12);
}

function buildReasoning(
  group: RuleGroupKey,
  rule: RuleDefinition,
  climateRegion: ClimateRegion,
  assetAgeYears: number | null,
  itemName?: string
): { reasoning: string; priority: number } {
  const assetRef = itemName ? `your ${itemName}` : (
    group === 'HVAC' ? 'your HVAC system'
      : group === 'WATER_HEATER' ? 'your water heater'
      : 'your roof/exterior'
  );

  let reasoning = `Based on ${assetRef}: ${rule.taskName} is recommended every ${rule.intervalMonths} month${rule.intervalMonths === 1 ? '' : 's'}.`;
  let priority = rule.basePriority;

  if (rule.seasonalTuneUp) {
    const climateLabel = climateRegion.toLowerCase().replace(/_/g, ' ');
    reasoning = `${reasoning} Timed for ${climateLabel} climate (spring/fall service windows).`;
  }

  if (assetAgeYears !== null && assetAgeYears > 10) {
    priority = clampPriority(priority + 1);
    const ageStr = assetAgeYears.toFixed(0);
    reasoning = `${reasoning} System is approximately ${ageStr} years old — increased frequency recommended to prevent failure.`;
  }

  return { reasoning, priority };
}

function predictionKey(inventoryItemId: string | null, taskName: string, predictedDate: Date): string {
  const year = predictedDate.getUTCFullYear();
  const month = predictedDate.getUTCMonth() + 1;
  return `${inventoryItemId ?? 'none'}::${taskName.toLowerCase()}::${year}-${month}`;
}

function obligationKey(prediction: Pick<ForecastPredictionDTO, 'id' | 'inventoryItemId' | 'taskName'>): string {
  return `${prediction.inventoryItemId ?? prediction.id}::${prediction.taskName.trim().toLowerCase()}`;
}

function ruleIntervalMonths(prediction: ForecastPredictionDTO): number | null {
  if (!prediction.inventoryItem) return null;
  const group = resolveRuleGroup(prediction.inventoryItem);
  return group
    ? MAINTENANCE_RULES[group].find((rule) => rule.taskName.trim().toLowerCase() === prediction.taskName.trim().toLowerCase())?.intervalMonths ?? null
    : null;
}

/**
 * Ask and other summary surfaces reason about a maintenance obligation, not
 * every calendar occurrence of that obligation. Keep the earliest occurrence
 * as the canonical row and retain the rest as recurrence context.
 */
export function collapseForecastPredictions(predictions: ForecastPredictionDTO[]): ForecastObligationDTO[] {
  const sorted = [...predictions].sort((left, right) => left.predictedDate.getTime() - right.predictedDate.getTime());
  const obligations = new Map<string, ForecastObligationDTO>();

  for (const prediction of sorted) {
    const key = obligationKey(prediction);
    const existing = obligations.get(key);
    if (!existing) {
      obligations.set(key, {
        ...prediction,
        occurrenceCount: 1,
        intervalMonths: ruleIntervalMonths(prediction),
        additionalPredictedDates: [],
      });
      continue;
    }
    existing.occurrenceCount += 1;
    existing.additionalPredictedDates.push(prediction.predictedDate);
    existing.priority = Math.max(existing.priority, prediction.priority);
    if (prediction.status === PredictionStatus.OVERDUE) existing.status = PredictionStatus.OVERDUE;
  }

  return Array.from(obligations.values());
}

function isOnTimeCompletion(predictedDate: Date, completedAt: Date): boolean {
  const dueAt = new Date(predictedDate);
  dueAt.setHours(23, 59, 59, 999);
  return completedAt.getTime() <= dueAt.getTime();
}

async function resolveClimateRegion(propertyId: string): Promise<ClimateRegion> {
  const setting = await prisma.propertyClimateSetting.findUnique({
    where: { propertyId },
    select: { climateRegion: true },
  });

  return setting?.climateRegion ?? ClimateRegion.MODERATE;
}

function toForecastDTO(prediction: MaintenancePredictionWithItem): ForecastPredictionDTO {
  const categoryHint = prediction.inventoryItem?.category ?? 'OTHER';
  return {
    ...prediction,
    recommendedServiceCategory: mapInventoryToServiceCategory(categoryHint),
  };
}

/** A task is for a forecast need when it starts with the need's own name, which is what "Add to maintenance" suggests. */
export const taskNamesNeed = (title: string, taskName: string) => title.trim().toLowerCase().startsWith(taskName.trim().toLowerCase());
const RULES = Object.values(MAINTENANCE_RULES).flat();
/** The rule a forecast need comes from, by the need's own name. */
export const forecastRuleOf = (taskName: string) => RULES.find((rule) => rule.taskName.toLowerCase() === taskName.trim().toLowerCase())?.id ?? null;
/** The rule a task is for, going by its title: for tasks saved before the rule was kept, and for ones typed in by hand. */
export const forecastRuleForTitle = (title: string) => RULES.find((rule) => taskNamesNeed(title, rule.taskName))?.id ?? null;
/** Whether a task is the work a forecast need asks for. The saved rule decides; its title only when there is none. */
export const taskMeetsNeed = (task: { title: string; forecastRule?: string | null }, taskName: string) =>
  (task.forecastRule ? task.forecastRule === forecastRuleOf(taskName) : taskNamesNeed(task.title, taskName));

type DoneTask = { inventoryItemId: string | null; title: string; forecastRule?: string | null; lastCompletedDate: Date | null };
/** When this need was last done, from the item's finished tasks. A task opened again no longer counts. */
export function lastDoneAt(tasks: DoneTask[], inventoryItemId: string, taskName: string): Date | null {
  return tasks.reduce<Date | null>((latest, task) => (task.inventoryItemId === inventoryItemId && task.lastCompletedDate && taskMeetsNeed(task, taskName)
    && (!latest || task.lastCompletedDate > latest) ? task.lastCompletedDate : latest), null);
}

/**
 * Open forecast rows that a finished task has settled: those expected before the need comes around again, and later ones on the schedule it replaced.
 * One that came due after that and was missed stays.
 */
export function settledByCompletion(
  rows: Array<{ id: string; predictedDate: Date }>, doneAt: Date, intervalMonths: number, currentDates: Date[], now: Date,
): string[] {
  const current = new Set(currentDates.map((date) => predictionKey(null, '', date)));
  const again = addMonths(doneAt, intervalMonths);
  again.setHours(0, 0, 0, 0);
  return rows.filter((row) => !current.has(predictionKey(null, '', row.predictedDate)) && (row.predictedDate < again || row.predictedDate > now)).map((row) => row.id);
}

export function buildRuleDates(
  now: Date,
  windowEnd: Date,
  baseDate: Date | null,
  rule: RuleDefinition,
  climateRegion: ClimateRegion,
  doneAt: Date | null = null
): Date[] {
  if (rule.seasonalTuneUp) {
    // Once done, it waits for the season about a year later.
    const from = doneAt ? new Date(Math.max(now.getTime(), addMonths(doneAt, rule.intervalMonths - 1).getTime())) : now;
    const first = nextSeasonalTuneUpDate(from, climateRegion);
    if (first <= windowEnd) return [first];
    return [];
  }

  const dates: Date[] = [];
  const seed = doneAt && (!baseDate || doneAt > baseDate) ? doneAt : baseDate ?? now;
  // Counted from where the schedule starts, so a short month moves one date and not every later one.
  let step = 1;
  let cursor = addMonths(seed, rule.intervalMonths);
  const later = () => { step += 1; cursor = addMonths(seed, rule.intervalMonths * step); };

  // Ensure at least one near-term suggestion if base date was long ago.
  while (cursor <= now) {
    later();
  }

  while (cursor <= windowEnd) {
    dates.push(normalizeToMidday(cursor));
    later();
  }

  return dates;
}

async function generateForecastInternal(propertyId: string): Promise<ForecastGenerationResult> {
  const property = await prisma.property.findUnique({
    where: { id: propertyId },
    select: { id: true },
  });

  if (!property) {
    throw new APIError('Property not found', 404, 'PROPERTY_NOT_FOUND');
  }

  const now = new Date();
  const windowStart = startOfWindow(now);
  const windowEnd = endOfWindow(now);
  const climateRegion = await resolveClimateRegion(propertyId);

  const items = await prisma.inventoryItem.findMany({
    where: { propertyId },
    select: {
      id: true,
      propertyId: true,
      name: true,
      category: true,
      isVerified: true,
      sourceType: true,
      verificationSource: true,
      installedOn: true,
      purchasedOn: true,
      lastServicedOn: true,
    },
  });

  const eligibleItemIds = items.map((item) => item.id);
  const existingPredictions = await prisma.maintenancePrediction.findMany({
    where: {
      propertyId,
      inventoryItemId: { in: eligibleItemIds },
      predictedDate: {
        gte: windowStart,
        lte: windowEnd,
      },
    },
    orderBy: [{ createdAt: 'asc' }],
  });

  const existingByKey = new Map<string, (typeof existingPredictions)[number]>();
  const duplicatePendingIds = new Set<string>();
  for (const prediction of existingPredictions) {
    const key = predictionKey(prediction.inventoryItemId, prediction.taskName, prediction.predictedDate);
    const existing = existingByKey.get(key);

    if (!existing) {
      existingByKey.set(key, prediction);
      continue;
    }

    const existingTerminal =
      existing.status === PredictionStatus.COMPLETED || existing.status === PredictionStatus.DISMISSED;
    const incomingTerminal =
      prediction.status === PredictionStatus.COMPLETED || prediction.status === PredictionStatus.DISMISSED;

    // Prefer terminal rows as canonical; otherwise keep first-created row.
    if (!existingTerminal && incomingTerminal) {
      existingByKey.set(key, prediction);
      if (existing.status === PredictionStatus.PENDING || existing.status === PredictionStatus.OVERDUE) {
        duplicatePendingIds.add(existing.id);
      }
      continue;
    }

    if (prediction.status === PredictionStatus.PENDING || prediction.status === PredictionStatus.OVERDUE) {
      duplicatePendingIds.add(prediction.id);
    }
  }

  if (duplicatePendingIds.size > 0) {
    await prisma.maintenancePrediction.deleteMany({
      where: {
        id: {
          in: Array.from(duplicatePendingIds),
        },
      },
    });
  }

  const candidates: ForecastCandidate[] = [];
  const doneTasks = eligibleItemIds.length ? (await prisma.propertyMaintenanceTask.findMany({
    where: { propertyId, inventoryItemId: { in: eligibleItemIds }, lastCompletedDate: { not: null } },
    select: { inventoryItemId: true, title: true, forecastRule: true, lastCompletedDate: true, status: true, completionMetadata: true },
  })).filter((task) => task.status === 'COMPLETED' || cameAround(task)) : [];
  const doneNeeds: Array<{ inventoryItemId: string; rule: RuleDefinition; doneAt: Date; dates: Date[] }> = [];

  for (const item of items) {
    const group = resolveRuleGroup(item);
    if (!group) continue;

    const rules = MAINTENANCE_RULES[group];
    const confidenceScore = getConfidenceScore(item);
    const assetAgeYears = getAssetAgeYears(item, now);
    const baseDate = item.lastServicedOn ?? item.purchasedOn ?? null;

    for (const rule of rules) {
      const doneAt = lastDoneAt(doneTasks, item.id, rule.taskName);
      const scheduleDates = buildRuleDates(now, windowEnd, baseDate, rule, climateRegion, doneAt);
      if (doneAt) doneNeeds.push({ inventoryItemId: item.id, rule, doneAt, dates: scheduleDates });
      const { reasoning, priority } = buildReasoning(group, rule, climateRegion, assetAgeYears, item.name);

      for (const predictedDate of scheduleDates) {
        candidates.push({
          propertyId,
          inventoryItemId: item.id,
          taskName: rule.taskName,
          predictedDate,
          priority,
          reasoning,
          confidenceScore,
        });
      }
    }
  }

  if (doneNeeds.length > 0) {
    // One booked with a professional is the booking's to close.
    const open = await prisma.maintenancePrediction.findMany({
      where: { propertyId, inventoryItemId: { in: doneNeeds.map((need) => need.inventoryItemId) }, status: { in: [PredictionStatus.PENDING, PredictionStatus.OVERDUE] }, booking: { is: null } },
      select: { id: true, inventoryItemId: true, taskName: true, predictedDate: true },
    });
    const settled = doneNeeds.flatMap((need) => settledByCompletion(
      open.filter((row) => row.inventoryItemId === need.inventoryItemId && row.taskName === need.rule.taskName), need.doneAt, need.rule.intervalMonths, need.dates, now,
    ));
    if (settled.length > 0) await prisma.maintenancePrediction.deleteMany({ where: { id: { in: settled } } });
  }

  let created = 0;
  let updated = 0;

  for (const candidate of candidates) {
    const key = predictionKey(candidate.inventoryItemId, candidate.taskName, candidate.predictedDate);
    const existing = existingByKey.get(key);

    if (!existing) {
      await prisma.maintenancePrediction.create({
        data: {
          propertyId: candidate.propertyId,
          inventoryItemId: candidate.inventoryItemId,
          taskName: candidate.taskName,
          predictedDate: candidate.predictedDate,
          priority: clampPriority(candidate.priority),
          reasoning: candidate.reasoning,
          confidenceScore: candidate.confidenceScore,
          status: PredictionStatus.PENDING,
        },
      });
      created += 1;
      continue;
    }

    if (existing.status === PredictionStatus.COMPLETED || existing.status === PredictionStatus.DISMISSED) {
      continue;
    }

    await prisma.maintenancePrediction.update({
      where: { id: existing.id },
      data: {
        predictedDate: candidate.predictedDate,
        priority: clampPriority(candidate.priority),
        reasoning: candidate.reasoning,
        confidenceScore: candidate.confidenceScore,
      },
    });
    updated += 1;
  }

  return {
    propertyId,
    windowMonths: FORECAST_WINDOW_MONTHS,
    generatedAt: now.toISOString(),
    totalCandidates: candidates.length,
    created,
    updated,
  };
}

/**
 * True when the property has at least one verified item the rule-based forecast can predict for (the same predicate generation uses).
 * Cheap readiness check for callers that would otherwise send a homeowner to an empty forecast.
 */
export async function hasForecastableInventory(propertyId: string): Promise<boolean> {
  const items = await prisma.inventoryItem.findMany({ where: { propertyId }, select: { category: true, name: true, isVerified: true } });
  return items.some((item) => resolveRuleGroup(item) !== null);
}

export async function generateForecast(propertyId: string): Promise<ForecastGenerationResult> {
  const inFlight = forecastGenerationInFlight.get(propertyId);
  if (inFlight) return inFlight;

  const run = generateForecastInternal(propertyId).finally(() => {
    if (forecastGenerationInFlight.get(propertyId) === run) {
      forecastGenerationInFlight.delete(propertyId);
    }
  });

  forecastGenerationInFlight.set(propertyId, run);
  return run;
}

export async function listForecast(
  propertyId: string,
  options?: {
    statuses?: PredictionStatus[];
    limit?: number;
  }
): Promise<ForecastPredictionDTO[]> {
  const statuses = options?.statuses?.length
    ? options.statuses
    : [PredictionStatus.PENDING, PredictionStatus.OVERDUE];

  const limit = options?.limit && options.limit > 0 ? options.limit : undefined;

  const rows = await prisma.maintenancePrediction.findMany({
    where: {
      propertyId,
      status: { in: statuses },
    },
    include: {
      inventoryItem: {
        select: {
          id: true,
          name: true,
          category: true,
          lastServicedOn: true,
          isVerified: true,
        },
      },
      booking: {
        select: {
          id: true,
          status: true,
        },
      },
    },
    orderBy: [{ predictedDate: 'asc' }, { priority: 'desc' }],
    ...(limit ? { take: limit } : {}),
  });

  // The database constraint prevents new exact duplicates once migrated, but
  // this read guard also protects homes that still contain historical rows.
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    const key = predictionKey(row.inventoryItemId, row.taskName, row.predictedDate);
    if (seen.has(key)) return [];
    seen.add(key);
    return [toForecastDTO(row)];
  });
}

/** Refreshes deterministic rules and performs the generator's duplicate
 * reconciliation before returning the authoritative forecast. */
export async function reconcileForecast(propertyId: string): Promise<ForecastPredictionDTO[]> {
  await generateForecast(propertyId);
  return listForecast(propertyId);
}

export async function updateForecastStatus(
  propertyId: string,
  predictionId: string,
  status: PredictionStatus
): Promise<ForecastStatusUpdateResult> {
  if (status !== PredictionStatus.COMPLETED && status !== PredictionStatus.DISMISSED) {
    throw new APIError('Only COMPLETED or DISMISSED statuses are supported', 400, 'INVALID_STATUS');
  }

  const existing = await prisma.maintenancePrediction.findFirst({
    where: {
      id: predictionId,
      propertyId,
    },
    include: {
      inventoryItem: {
        select: {
          id: true,
          name: true,
          category: true,
          lastServicedOn: true,
          isVerified: true,
        },
      },
      booking: {
        select: {
          id: true,
          status: true,
        },
      },
    },
  });

  if (!existing) {
    throw new APIError('Maintenance prediction not found', 404, 'PREDICTION_NOT_FOUND');
  }

  const completionTimestamp = new Date();
  const shouldIncrementStreak =
    status === PredictionStatus.COMPLETED &&
    existing.status !== PredictionStatus.COMPLETED &&
    isOnTimeCompletion(existing.predictedDate, completionTimestamp);

  const updated = await prisma.$transaction(async (tx) => {
    const updatedPrediction = await tx.maintenancePrediction.update({
      where: { id: predictionId },
      data: { status },
      include: {
        inventoryItem: {
          select: {
            id: true,
            name: true,
            category: true,
            lastServicedOn: true,
            isVerified: true,
          },
        },
        booking: {
          select: {
            id: true,
            status: true,
          },
        },
      },
    });

    if (status === PredictionStatus.COMPLETED && existing.inventoryItemId) {
      await tx.inventoryItem.update({
        where: { id: existing.inventoryItemId },
        data: { lastServicedOn: completionTimestamp },
      });
    }

    return updatedPrediction;
  });

  const streak = shouldIncrementStreak ? await incrementStreak(propertyId) : null;

  if (status === PredictionStatus.COMPLETED) {
    generateForecast(propertyId).catch((err) => {
      logger.error({ err }, '[MAINTENANCE_PREDICTION] Forecast revalidation failed');
    });
  }

  return { prediction: toForecastDTO(updated), streak };
}
