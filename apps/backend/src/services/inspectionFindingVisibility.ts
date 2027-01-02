// Home Buyer second review, step 2 (2027-01-01): who reads what an inspector wrote, on the inspection and purchase endpoints. The owner reads everything. A viewer never gets the free text or the
// costs. A contributor edits findings on the website's report pages, so they keep both there; on Ask (website and app) the text is the owner's alone (owner policy 2026-11-13, ask/support/inspectionOwnerOnly.ts).
import type { HouseholdRole } from '@prisma/client';

export const INSPECTOR_NOTE_PRIVATE = 'The inspector’s note and cost estimates are only shown to the property owner.';

const BLANK: Readonly<Record<string, unknown>> = {
  inspectorDescription: INSPECTOR_NOTE_PRIVATE, aiInterpretation: '', inspectorRecommendation: '', location: null, estimatedCostCentsLow: null, estimatedCostCentsHigh: null,
  resolutionNotes: null, resolutionCostCents: null, workDispositionNotes: null, buyerDispositionNotes: null, fixDisclosureDecision: null, photoKeys: [], photoDocumentIds: [],
};

export const readsFindingText = (role: HouseholdRole | string | null | undefined, surface?: unknown): boolean => role === 'OWNER' || (role === 'CONTRIBUTOR' && surface !== 'ask');

/** The finding as this person may read it. `private` says the text was held back, so a screen never mistakes that for an empty note. Only columns the row has are touched. */
export function findingFor<T extends object>(finding: T, full: boolean): T & { private: boolean } {
  if (full) return { ...finding, private: false };
  return { ...finding, ...Object.fromEntries(Object.entries(BLANK).filter(([key]) => key in finding)), private: true };
}
