import type { WarrantyCategory } from '@prisma/client';

const WARRANTY_PLAN_NAMES: Record<WarrantyCategory, string> = {
  APPLIANCE: 'Appliance warranty', HVAC: 'HVAC warranty', ROOFING: 'Roofing warranty', PLUMBING: 'Plumbing warranty', ELECTRICAL: 'Electrical warranty',
  STRUCTURAL: 'Structural warranty', HOME_WARRANTY_PLAN: 'Home warranty plan', OTHER: 'Warranty',
};

/** What a recorded warranty is called as a savings plan: words, never the stored category code. */
export const warrantyPlanName = (category: WarrantyCategory): string => WARRANTY_PLAN_NAMES[category] ?? 'Warranty';
