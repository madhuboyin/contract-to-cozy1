import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';

// Call only after property authorization. Lifecycle transitions have their own state checks.
export async function assertBuyerPlanWritable(propertyId: string) {
  const plan = await prisma.homeBuyerChecklist.findUnique({ where: { propertyId }, select: { status: true } });
  if (plan && plan.status !== 'ACTIVE') {
    throw new APIError('This purchase is read-only. Resume a paused purchase before editing.', 409, 'BUYER_PLAN_LOCKED');
  }
}
