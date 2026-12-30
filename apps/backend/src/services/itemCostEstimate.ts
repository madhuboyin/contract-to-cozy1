// One planning figure for what replacing an item costs, shared by Repair or Replace and Appliance Failure Risk.
//
// Phone review 2026-12-30: the washer dryer read about $900 in one answer and $1,450 in the other, because each kept its own table and only
// one of them read the item's recorded cost. Expected life comes from itemLifecycle.ts; the cost comes from here.
export type ItemDefaults = {
  lifespanYears: number;
  typicalRepairCostCents: number;
  typicalReplacementCostCents: number;
};

const DEFAULTS_BY_CATEGORY: Record<string, ItemDefaults> = {
  HVAC: { lifespanYears: 15, typicalRepairCostCents: 105000, typicalReplacementCostCents: 900000 },
  PLUMBING: { lifespanYears: 12, typicalRepairCostCents: 55000, typicalReplacementCostCents: 280000 },
  APPLIANCE: { lifespanYears: 11, typicalRepairCostCents: 65000, typicalReplacementCostCents: 165000 },
  ELECTRICAL: { lifespanYears: 14, typicalRepairCostCents: 52000, typicalReplacementCostCents: 220000 },
  ROOF_EXTERIOR: { lifespanYears: 24, typicalRepairCostCents: 155000, typicalReplacementCostCents: 1200000 },
  SAFETY: { lifespanYears: 9, typicalRepairCostCents: 25000, typicalReplacementCostCents: 95000 },
  SMART_HOME: { lifespanYears: 8, typicalRepairCostCents: 32000, typicalReplacementCostCents: 120000 },
  FURNITURE: { lifespanYears: 11, typicalRepairCostCents: 22000, typicalReplacementCostCents: 95000 },
  ELECTRONICS: { lifespanYears: 7, typicalRepairCostCents: 42000, typicalReplacementCostCents: 150000 },
  OTHER: { lifespanYears: 10, typicalRepairCostCents: 50000, typicalReplacementCostCents: 175000 },
};

/** Typical figures for a kind of item. `name` may be the item's name, its asset type, or both. */
export function itemCostDefaults(category: string, name: string): ItemDefaults {
  const normalizedCategory = String(category || 'OTHER').toUpperCase();
  const normalizedName = String(name || '').toLowerCase().replace(/[_-]+/g, ' ');

  if (normalizedCategory === 'APPLIANCE') {
    if (normalizedName.includes('water heater')) {
      return { lifespanYears: 10, typicalRepairCostCents: 65000, typicalReplacementCostCents: 260000 };
    }
    if (normalizedName.includes('dishwasher')) {
      return { lifespanYears: 10, typicalRepairCostCents: 45000, typicalReplacementCostCents: 95000 };
    }
    if (normalizedName.includes('fridge') || normalizedName.includes('refrigerator')) {
      return { lifespanYears: 13, typicalRepairCostCents: 70000, typicalReplacementCostCents: 180000 };
    }
    // Distinct repair and replacement costs, so a microwave and an oven no longer show identical modeled numbers.
    if (normalizedName.includes('microwave')) {
      return { lifespanYears: 9, typicalRepairCostCents: 20000, typicalReplacementCostCents: 45000 };
    }
    if (/\b(?:oven|range|stove|cooktop)\b/.test(normalizedName)) {
      return { lifespanYears: 15, typicalRepairCostCents: 40000, typicalReplacementCostCents: 160000 };
    }
    if (/\b(?:garbage )?disposal\b/.test(normalizedName)) {
      return { lifespanYears: 12, typicalRepairCostCents: 15000, typicalReplacementCostCents: 40000 };
    }
    if (normalizedName.includes('washer') || normalizedName.includes('dryer')) {
      return { lifespanYears: 11, typicalRepairCostCents: 52000, typicalReplacementCostCents: 145000 };
    }
  }

  return DEFAULTS_BY_CATEGORY[normalizedCategory] ?? DEFAULTS_BY_CATEGORY.OTHER;
}

export interface CostedItem { name?: string | null; assetType?: string | null; category?: string | null; replacementCostCents?: number | null; purchaseCostCents?: number | null }

/** The recorded replacement cost; else what was paid plus 15%, never under the typical figure; else the typical figure. */
export function estimatedReplacementCostCents(item: CostedItem): number {
  const typical = itemCostDefaults(item.category ?? 'OTHER', `${item.name ?? ''} ${item.assetType ?? ''}`).typicalReplacementCostCents;
  return Math.max(5000, item.replacementCostCents ?? (item.purchaseCostCents ? Math.max(Math.round(item.purchaseCostCents * 1.15), typical) : typical));
}
