// The household's own monthly savings target for upkeep (FRD v1.696): one amount per home, shown beside the budget forecast. It is a plan, not a balance, and
// it is kept apart from the reserve fund, which works out its own amounts for big replacements. Extra actions of OWNERSHIP_COST_COMMAND, as expenses are.
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { prisma } from '../../../lib/prisma';
import { logger } from '../../../lib/logger';
import { OWNERSHIP_COST_COMMAND_MESSAGE } from './ownershipCostConstants';

export const SAVINGS_TARGET_ACTION_IDS = { SET: 'ownership-cost-savings-target-set', CLEAR: 'ownership-cost-savings-target-clear' } as const;
export type SavingsTargetActionId = typeof SAVINGS_TARGET_ACTION_IDS[keyof typeof SAVINGS_TARGET_ACTION_IDS];
export const isSavingsTargetActionId = (value: unknown): value is SavingsTargetActionId => Object.values(SAVINGS_TARGET_ACTION_IDS).includes(value as SavingsTargetActionId);
export const SAVINGS_TARGET_CAPTURE_KEY = 'OWNERSHIP_COST_SAVINGS_TARGET_INPUTS';
export const SAVINGS_TARGET_MAX = 1_000_000;

const FormSchema = z.object({ monthlyAmount: z.coerce.number().min(1).max(SAVINGS_TARGET_MAX) }).strict();
/** The amount entered, in cents; null when it isn't one that can be kept. */
export function parseSavingsTarget(answer: unknown): number | null {
  const parsed = FormSchema.safeParse(answer);
  return parsed.success ? Math.round(parsed.data.monthlyAmount * 100) : null;
}
/** Which amount a form or review was opened on, so a change made meanwhile is noticed. */
export const savingsTargetVersion = (propertyId: string, cents: number | null) => createHash('sha256').update(`savings-target:${propertyId}:${cents ?? 'none'}`).digest('hex');

export const targetMoney = (cents: number) => `$${(cents / 100).toLocaleString('en-US', cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;

export async function readSavingsTarget(propertyId: string): Promise<number | null> {
  const row = await prisma.property.findUnique({ where: { id: propertyId }, select: { upkeepMonthlyTargetCents: true } });
  return row?.upkeepMonthlyTargetCents ?? null;
}
/** The same for an answer that can do without it: undefined when it can't be read, which is not "no target". */
export async function savingsTargetForAnswer(propertyId: string): Promise<number | null | undefined> {
  try { return await readSavingsTarget(propertyId); } catch (error) {
    logger.warn({ err: error, propertyId }, '[ask] the savings target could not be read; the budget is shown without it');
    return undefined;
  }
}

const action = (id: SavingsTargetActionId, label: string, style: 'PRIMARY' | 'SECONDARY' | 'QUIET') => ({
  id, actionId: id, label, interactionType: 'START_WORKFLOW' as const, message: OWNERSHIP_COST_COMMAND_MESSAGE, operationId: 'OWNERSHIP_COST_COMMAND' as const, style,
});
/** The target beside the forecast's monthly average. It compares the two and doesn't say which is right. */
export function savingsTargetBlock(cents: number | null, monthlyAverage: number): AskPresentationBlock {
  const average = Math.round(monthlyAverage) * 100;
  const forecast = targetMoney(average);
  if (cents === null) {
    return {
      type: 'SUMMARY', id: 'budget-savings-target', title: 'Set a monthly savings target for upkeep', tone: 'DEFAULT',
      body: `Choose what you want to set aside each month, and it stays here beside the budget’s ${forecast} monthly average.`,
      actions: [action(SAVINGS_TARGET_ACTION_IDS.SET, 'Set a target', 'SECONDARY')],
    };
  }
  const gap = cents - average;
  const beside = Math.abs(gap) < 100 ? `about the same as the budget’s ${forecast} monthly average`
    : `${targetMoney(Math.abs(gap))} a month ${gap > 0 ? 'more' : 'less'} than the budget’s ${forecast} monthly average`;
  return {
    type: 'SUMMARY', id: 'budget-savings-target', title: `Your savings target: ${targetMoney(cents)} a month for upkeep`, tone: 'DEFAULT',
    body: `That is ${targetMoney(cents * 12)} a year, and ${beside}. Big replacements are planned separately.`,
    actions: [action(SAVINGS_TARGET_ACTION_IDS.SET, 'Change', 'SECONDARY'), action(SAVINGS_TARGET_ACTION_IDS.CLEAR, 'Remove', 'QUIET')],
  };
}
