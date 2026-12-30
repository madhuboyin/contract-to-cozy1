// The live result under the app's "Try different numbers" form (FRD v1.646): the same preview the submitted form runs, returned as data. Reads only.
import { prisma } from '../../lib/prisma';
import { ReplaceRepairService } from '../replaceRepairAnalysis.service';
import { changedAnswer, RepairReplaceWhatIfAnswerSchema, whatIfOverrides } from './support/repairReplaceWhatIf';

const replaceRepairService = new ReplaceRepairService();
type Analysis = Awaited<ReturnType<typeof replaceRepairService.runItemAnalysis>>;
export interface WhatIfOutcome { verdict: string; annualRepairRiskCents: number | null; breakEvenMonths: number | null }
export interface WhatIfPreview { /** The recorded analysis, or the model's own when none is recorded. */ from: WhatIfOutcome; recorded: boolean; /** Null while nothing differs from it. */ result: WhatIfOutcome | null }

const outcome = (analysis: Analysis): WhatIfOutcome => {
  const words = analysis.verdict.toLowerCase().replace(/_/g, ' ');
  return { verdict: words.charAt(0).toUpperCase() + words.slice(1), annualRepairRiskCents: analysis.expectedAnnualRepairRiskCents ?? null, breakEvenMonths: analysis.breakEvenMonths ?? null };
};

export async function repairReplaceWhatIfPreview(userId: string, propertyId: string, itemId: string, answer: unknown): Promise<{ kind: 'ok'; preview: WhatIfPreview } | { kind: 'invalid' | 'missing' | 'hvac' }> {
  const parsed = RepairReplaceWhatIfAnswerSchema.safeParse(answer);
  if (!parsed.success) return { kind: 'invalid' };
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, propertyId }, select: { id: true, category: true } });
  if (!item) return { kind: 'missing' };
  if (item.category === 'HVAC') return { kind: 'hvac' };
  const latest = await replaceRepairService.getLatestForItem(propertyId, item.id, userId).catch(() => null);
  const prior = latest?.exists ? latest.analysis : null;
  const overrides = whatIfOverrides(changedAnswer(parsed.data, prior));
  const [from, result] = await Promise.all([
    prior ?? replaceRepairService.runItemAnalysis(propertyId, item.id, userId, undefined, null, { preview: true }),
    Object.keys(overrides).length ? replaceRepairService.runItemAnalysis(propertyId, item.id, userId, overrides, null, { preview: true }) : null,
  ]);
  return { kind: 'ok', preview: { from: outcome(from), recorded: Boolean(prior), result: result && outcome(result) } };
}
