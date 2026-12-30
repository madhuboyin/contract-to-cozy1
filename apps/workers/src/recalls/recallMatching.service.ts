// apps/workers/src/recalls/recallMatching.service.ts
import { prisma } from '../lib/prisma';
import { includesEither, exactModelMatch, normManufacturer, normModel } from './normalize';

type Candidate = {
  propertyId: string;
  inventoryItemId: string;
  manufacturerNorm: string;
  modelNorm: string;
  isVerified: boolean;
};

// W4 item 1: small, job-scoped dependency interface (see
// reserveFundBalanceReminder.job.ts for the pattern).
export interface RecallMatchingDeps {
  prisma: Pick<typeof prisma, 'recallRecord' | 'inventoryItem' | 'recallMatch' | 'propertyMaintenanceTask'>;
}

const defaultDeps: RecallMatchingDeps = { prisma };

function scoreMatch(assetMfg: string, assetModel: string, recallMfg: string, recallModel: string) {
  const mfgMatch = includesEither(assetMfg, recallMfg);
  const modelMatch = exactModelMatch(assetModel, recallModel);

  if (mfgMatch && modelMatch) return { confidencePct: 95, status: 'OPEN' as const };
  if (mfgMatch && (assetModel || recallModel)) return { confidencePct: 80, status: 'NEEDS_CONFIRMATION' as const };
  return { confidencePct: 0, status: 'NEEDS_CONFIRMATION' as const };
}

/** Marks a match a scan took back, so it is told apart from one the homeowner resolved and can return if the item's details change. */
export const WITHDRAWN_NOTE = 'Withdrawn by the recall scan: the make and model on record no longer match this recall.';

/** The task the scan made for a match it has taken back. One already started or finished is the homeowner's. */
async function cancelUnstarted(prisma: RecallMatchingDeps['prisma'], taskId: string, propertyId: string) {
  await prisma.propertyMaintenanceTask.updateMany({ where: { id: taskId, propertyId, source: 'RECALL_ALERT', status: 'PENDING' }, data: { status: 'CANCELLED' } });
}

export async function runRecallMatchingScan(deps: RecallMatchingDeps = defaultDeps) {
  const { prisma } = deps;
  const recalls = await prisma.recallRecord.findMany({
    where: { status: 'ACTIVE' },
    include: { products: true },
  });

  const inventory = await prisma.inventoryItem.findMany({
    select: {
      id: true,
      propertyId: true,
      manufacturer: true,
      modelNumber: true,
      isVerified: true,
    },
  });

  const candidates: Candidate[] = inventory
    .map((it) => ({
      propertyId: it.propertyId,
      inventoryItemId: it.id,
      manufacturerNorm: normManufacturer(it.manufacturer),
      modelNorm: normModel(it.modelNumber),
      isVerified: it.isVerified,
    }))
    .filter((c) => c.manufacturerNorm || c.modelNorm);

  // Matches made by an earlier scan that nobody has answered, and the ones a scan withdrew. What a person confirmed, dismissed or resolved is theirs and is never read here.
  const existing = await prisma.recallMatch.findMany({
    where: {
      method: 'MAKE_MODEL', inventoryItemId: { not: null }, recall: { status: 'ACTIVE' }, confirmedAt: null, dismissedAt: null,
      OR: [{ status: { in: ['OPEN', 'NEEDS_CONFIRMATION'] } }, { status: 'RESOLVED', resolutionNotes: WITHDRAWN_NOTE }],
    },
    select: { id: true, propertyId: true, recallId: true, inventoryItemId: true, status: true, confidencePct: true, maintenanceTaskId: true },
  });
  const known = new Map(existing.map((match) => [`${match.recallId}:${match.inventoryItemId}`, match]));

  let createdOpen = 0;
  let createdNeedsConfirm = 0;
  let withdrawn = 0;
  let restored = 0;

  for (const recall of recalls) {
    // A product with no maker and no model says nothing about any item.
    const products = recall.products
      .map((p) => ({ manufacturer: p.manufacturer, model: p.model, manufacturerNorm: normManufacturer(p.manufacturer), modelNorm: normModel(p.model) }))
      .filter((p) => p.manufacturerNorm || p.modelNorm);
    // A recall whose products were not read tells us nothing: its matches stay as they are.
    if (!products.length) continue;

    for (const c of candidates) {
      // The strongest of the recall's products decides, whatever order they are listed in.
      const [best] = products
        .map((product) => ({ product, ...scoreMatch(c.manufacturerNorm, c.modelNorm, product.manufacturerNorm, product.modelNorm) }))
        .sort((left, right) => right.confidencePct - left.confidencePct);
      const matched = best.confidencePct >= 70; // v1 threshold
      const status = best.status === 'OPEN' && !c.isVerified ? 'NEEDS_CONFIRMATION' as const : best.status;
      const evidence = {
        confidencePct: best.confidencePct,
        status,
        matchedOn: {
          recall: { manufacturer: best.product.manufacturer, model: best.product.model },
          asset: { manufacturer: c.manufacturerNorm, model: c.modelNorm },
        },
        rationale: best.confidencePct >= 90
          ? `High-confidence match for ${best.product.manufacturer || 'manufacturer'} ${best.product.model || 'model'}.`
          : `Possible match — confirm model details.`,
      };

      const match = known.get(`${recall.id}:${c.inventoryItemId}`);
      if (match) {
        // The person may answer while the scan runs: only a match still unanswered is changed.
        const unanswered = { id: match.id, status: match.status, confirmedAt: null, dismissedAt: null };
        if (match.status === 'RESOLVED') {
          if (!matched) continue;
          const back = await prisma.recallMatch.updateMany({
            where: { ...unanswered, resolutionNotes: WITHDRAWN_NOTE },
            data: { ...evidence, resolvedAt: null, resolutionType: null, resolutionNotes: null, maintenanceTaskId: null },
          });
          restored += back.count;
        } else if (!matched) {
          const gone = await prisma.recallMatch.updateMany({
            where: unanswered,
            data: { status: 'RESOLVED', resolvedAt: new Date(), resolutionType: 'NOT_APPLICABLE', resolutionNotes: WITHDRAWN_NOTE },
          });
          withdrawn += gone.count;
          if (gone.count && match.maintenanceTaskId) await cancelUnstarted(prisma, match.maintenanceTaskId, match.propertyId);
        } else if (match.status !== status || match.confidencePct !== best.confidencePct) {
          const changed = await prisma.recallMatch.updateMany({ where: unanswered, data: evidence });
          // No longer certain enough for a task of its own: it waits for the person's answer again.
          if (changed.count && match.status === 'OPEN' && status === 'NEEDS_CONFIRMATION' && match.maintenanceTaskId) {
            await cancelUnstarted(prisma, match.maintenanceTaskId, match.propertyId);
            await prisma.recallMatch.updateMany({ where: { id: match.id, maintenanceTaskId: match.maintenanceTaskId }, data: { maintenanceTaskId: null } });
          }
        }
        continue;
      }
      if (!matched) continue;

      try {
        await prisma.recallMatch.create({
          data: { propertyId: c.propertyId, inventoryItemId: c.inventoryItemId, recallId: recall.id, method: 'MAKE_MODEL', ...evidence },
        });

        if (status === 'OPEN') createdOpen++;
        else createdNeedsConfirm++;
      } catch {
        // Likely unique constraint hit (already answered by the homeowner). Ignore.
      }
    }
  }

  return { createdOpen, createdNeedsConfirm, withdrawn, restored };
}
