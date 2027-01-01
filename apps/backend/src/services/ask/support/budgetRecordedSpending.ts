import type { ExpenseCategory } from '@prisma/client';
import { prisma } from '../../../lib/prisma';

/**
 * What the household recorded spending on upkeep this year, to set beside the forecast (FRD v1.695). Only the kinds of cost the forecast covers:
 * not taxes, utilities, insurance or a new appliance. An expense that belongs to a project is left out, because the forecast doesn't cover projects.
 */
export const UPKEEP_EXPENSE_CATEGORIES: ExpenseCategory[] = ['REPAIR_SERVICE', 'MATERIALS', 'LANDSCAPING', 'PEST_CONTROL'];
export interface RecordedUpkeep { year: number; /** 0 for January. */ month: number; total: number; count: number }

/** The budget is the primary account holder's, and so are these. Null when they can't be read: that is not the same as none. */
export async function recordedUpkeepThisYear(propertyId: string, userId: string, now = new Date()): Promise<RecordedUpkeep | null> {
  const year = now.getUTCFullYear();
  try {
    const sum = await prisma.expense.aggregate({
      where: {
        propertyId, homeownerProfile: { userId }, projectId: null, category: { in: UPKEEP_EXPENSE_CATEGORIES },
        transactionDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
      },
      _sum: { amount: true }, _count: true,
    });
    return { year, month: now.getUTCMonth(), total: Number(sum._sum.amount ?? 0), count: sum._count };
  } catch {
    return null;
  }
}
