// A recall journey is finished once the homeowner has answered the recall it came from. Dismissing or resolving a match completes only the
// recall step, so the journey's other steps would keep it "active" and offered on Home. The recall record says whether anything is left to do.
import { prisma } from '../../lib/prisma';

type RecallJourney = {
  journeyTypeKey?: string | null;
  inventoryItemId?: string | null;
  primarySignal?: { signalIntentFamily?: string | null; sourceEntityType?: string | null; sourceEntityId?: string | null } | null;
};

const isRecall = (journey: RecallJourney) => journey.journeyTypeKey === 'recall_safety_resolution' || journey.primarySignal?.signalIntentFamily === 'recall_detected';

/** Pure: whether a recall journey still has an open recall behind it. One that names neither a match nor an item is left alone. */
export function hasOpenRecall(journey: RecallJourney, open: ReadonlyArray<{ id: string; inventoryItemId: string | null }>): boolean {
  const matchId = String(journey.primarySignal?.sourceEntityType ?? '').toUpperCase() === 'RECALL_MATCH' ? journey.primarySignal?.sourceEntityId ?? null : null;
  const itemId = journey.inventoryItemId ?? null;
  if (!matchId && !itemId) return true;
  return open.some((match) => match.id === matchId || (itemId !== null && match.inventoryItemId === itemId));
}

/** The journeys without the recalls already dismissed or resolved. Reads nothing unless there is a recall journey. */
export async function withoutSettledRecalls<T extends RecallJourney>(propertyId: string, journeys: T[]): Promise<T[]> {
  if (!journeys.some(isRecall)) return journeys;
  const open = await prisma.recallMatch.findMany({ where: { propertyId, status: { in: ['OPEN', 'NEEDS_CONFIRMATION'] } }, select: { id: true, inventoryItemId: true } });
  return journeys.filter((journey) => !isRecall(journey) || hasOpenRecall(journey, open));
}
