// One lifecycle reading for a recorded item, shared by the Status Board, Appliance Failure Risk and Repair or Replace.
//
// Browser run 2026-12-13 (§4): the three surfaces gave three verdicts for the same appliances ("0 need action", "1 critical", "Replace now" for
// four appliances) because each aged items from a different date and planned them on a different expected-life table. They now all read
// the age and the expected life from here, and agree on the stage:
//   - past its expected life          -> Status Board ACTION_NEEDED, failure risk CRITICAL, repair-or-replace may say Replace now
//   - 80% of its expected life or more -> Status Board MONITOR,       failure risk HIGH/MEDIUM, repair-or-replace at most Replace soon
//   - younger                          -> Status Board GOOD
// Each surface still adds its own evidence (overdue maintenance, warranty, repair history), so they are consistent, not identical.

export type ItemLifecycleStage = 'GOOD' | 'NEARING_END' | 'PAST_EXPECTED_LIFE';

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

// Most specific first. Matched against the item's name and asset type.
const LIFE_BY_KIND: ReadonlyArray<readonly [RegExp, number]> = [
  [/\btankless\b/, 20],
  [/\b(?:water heater|hot water (?:heater|tank)|water heater tank)\b/, 10],
  [/\b(?:refrigerator|fridge|freezer)\b/, 13],
  [/\bdishwasher\b/, 10],
  [/\bmicrowave\b/, 9],
  [/\b(?:oven|range|stove|cooktop)\b/, 15],
  [/\bwasher\b/, 11],
  [/\bdryer\b/, 13],
  [/\b(?:garbage )?disposal\b/, 12],
  [/\bwater softener\b/, 12],
  [/\b(?:furnace|air conditioner|a\/c|heat pump|hvac|boiler)\b/, 15],
  [/\broof(?:ing)?\b/, 25],
  [/\b(?:smoke|co|carbon monoxide) (?:detector|alarm)s?\b/, 10],
];

const LIFE_BY_CATEGORY: Readonly<Record<string, number>> = {
  HVAC: 15, PLUMBING: 12, APPLIANCE: 11, ELECTRICAL: 14, ROOF_EXTERIOR: 24, SAFETY: 9, SMART_HOME: 8,
  FURNITURE: 11, ELECTRONICS: 7, OTHER: 10,
};

export interface LifecycleItem {
  name?: string | null;
  assetType?: string | null;
  category?: string | null;
  purchasedOn?: Date | null;
}

/**
 * The date an item's life is counted from. The purchase date is the canonical lifecycle date (owner decision, f5d0c61b 2026-09-01: every
 * lifecycle service reads `purchasedOn`, not `installedOn`), so the surfaces agree on age by construction.
 */
export function lifecycleStartDate(item: LifecycleItem): Date | null {
  return item.purchasedOn ?? null;
}

/** Expected service life in years, from the item's kind (name or asset type) and then its inventory category. */
export function expectedLifeYears(item: LifecycleItem): number {
  const label = `${item.name ?? ''} ${item.assetType ?? ''}`.toLowerCase().replace(/[_-]+/g, ' ');
  for (const [pattern, years] of LIFE_BY_KIND) if (pattern.test(label)) return years;
  return LIFE_BY_CATEGORY[String(item.category ?? 'OTHER').toUpperCase()] ?? LIFE_BY_CATEGORY.OTHER;
}

export function lifecycleAgeYears(start: Date, now: Date = new Date()): number {
  return Math.max(0, (now.getTime() - start.getTime()) / YEAR_MS);
}

/** The age as people say it: whole years completed. Every surface shows this one, so an item never has two ages. */
export const completedYears = (ageYears: number): number => Math.floor(ageYears);

export function lifecycleStage(ageYears: number, lifeYears: number): ItemLifecycleStage {
  const ratio = lifeYears > 0 ? ageYears / lifeYears : 0;
  if (ratio >= 1) return 'PAST_EXPECTED_LIFE';
  if (ratio >= 0.8) return 'NEARING_END';
  return 'GOOD';
}

/** Everything the surfaces need, or null when no date is recorded (no age, so no stage). */
export function readItemLifecycle(item: LifecycleItem, now: Date = new Date()): { start: Date; ageYears: number; lifeYears: number; remainingYears: number; stage: ItemLifecycleStage } | null {
  const start = lifecycleStartDate(item);
  if (!start || start.getTime() > now.getTime()) return null;
  const ageYears = lifecycleAgeYears(start, now);
  const lifeYears = expectedLifeYears(item);
  return { start, ageYears, lifeYears, remainingYears: Math.max(0, lifeYears - ageYears), stage: lifecycleStage(ageYears, lifeYears) };
}
