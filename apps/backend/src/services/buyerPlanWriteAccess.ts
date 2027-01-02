import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { APIError } from '../middleware/error.middleware';

// Call only after property authorization. Lifecycle transitions have their own state checks.
export async function assertBuyerPlanWritable(propertyId: string) {
  const plan = await prisma.homeBuyerChecklist.findUnique({ where: { propertyId }, select: { status: true } });
  if (plan && plan.status !== 'ACTIVE') {
    throw new APIError('This purchase is read-only. Resume a paused purchase before editing.', 409, 'BUYER_PLAN_LOCKED');
  }
}

// Serialize specialist writes with pause/cancel without altering the checklist's version.
export async function lockBuyerPlan(tx: Prisma.TransactionClient, propertyId: string) {
  const [plan] = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT status FROM home_buyer_checklists WHERE "propertyId" = ${propertyId} FOR UPDATE
  `;
  if (plan && plan.status !== 'ACTIVE') {
    throw new APIError('The purchase changed. Refresh the plan before editing.', 409, 'BUYER_PLAN_LOCKED');
  }
}
