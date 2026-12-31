import { createContext, useContext } from 'react';
import type { AskRequest, DecodedAnswer, SupportedBlock } from './decode';

/**
 * Guided journeys (web GuidanceJourneyWorkspace / GuidanceJourneyList). The Guidance Overview names its journey card
 * `guidance-journey-workspace` (a TASK_GUIDE) and its list `guidance-journeys-items` (a GROUPED_LIST). Opening a
 * journey from the list reads it in place: the same request "Open journey" sends, made in this conversation's
 * session but shown inside the list card instead of as a new turn. Every open is read fresh, so a journey dismissed,
 * suppressed or removed since is never shown from memory.
 */
export const GUIDANCE_JOURNEY_WORKSPACE_ID = 'guidance-journey-workspace';
export const GUIDANCE_JOURNEY_LIST_ID = 'guidance-journeys-items';
export const CONTINUE_OPERATION_ID = 'GUIDANCE_JOURNEY_CONTINUE';
export const OPEN_FAILED = 'That guide could not be opened right now. Your guides are listed below.';

export type JourneyWorkspace = Extract<SupportedBlock, { type: 'TASK_GUIDE' }>;
export type OpenedJourney = { answer: DecodedAnswer; workspace: JourneyWorkspace; boundary: string | null };

/** The opened journey's workspace, or the plain reason it is not available (what the server said, never a guess). */
export function readJourney(answer: DecodedAnswer | null): { opened: OpenedJourney } | { unavailable: string } {
  if (!answer) return { unavailable: OPEN_FAILED };
  const workspace = answer.blocks.find((b): b is JourneyWorkspace => b.type === 'TASK_GUIDE' && b.id === GUIDANCE_JOURNEY_WORKSPACE_ID);
  if (workspace) {
    const boundary = answer.blocks.find(b => b.type === 'BOUNDARY');
    return { opened: { answer, workspace, boundary: boundary?.type === 'BOUNDARY' ? boundary.body : null } };
  }
  const first = answer.blocks.find(b => b.type === 'SUMMARY' || b.type === 'EMPTY_STATE');
  const text = first && (first.type === 'SUMMARY' || first.type === 'EMPTY_STATE') ? `${first.title}.` : null;
  return { unavailable: text ? `${text} Your guides are listed below.` : OPEN_FAILED };
}

/** True for the list row action that opens a journey. */
export const opensJourney = (request: AskRequest) => request.launchContext?.operationId === CONTINUE_OPERATION_ID && Boolean(request.launchContext.entityId);

/** Sends a request in the current conversation without adding it as a turn. Absent where there is no conversation. */
export const ReadInPlaceContext = createContext<((request: AskRequest) => Promise<DecodedAnswer | null>) | null>(null);
export const useReadInPlace = () => useContext(ReadInPlaceContext);

/** "Aging System · 1 of 3 steps done": how far along a guide in the list is, which its row draws as a bar. */
export function rowProgress(item: { entityType?: string | null; description?: string | null }): { completed: number; total: number } | null {
  const said = item.entityType === 'GUIDANCE_JOURNEY' ? /(\d+) of (\d+) steps? done$/.exec(item.description ?? '') : null;
  return said && Number(said[2]) > 0 ? { completed: Math.min(Number(said[1]), Number(said[2])), total: Number(said[2]) } : null;
}

/** Where a strip of steps scrolls to for one of them to sit in the middle of it. */
export const centred = (step: { x: number; width: number }, strip: number) => Math.max(0, step.x + step.width / 2 - strip / 2);

/** The bar's width only; the label shown is always the producer's own. */
export function journeyPercent(progress: JourneyWorkspace['progress']): number {
  return progress && progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;
}
