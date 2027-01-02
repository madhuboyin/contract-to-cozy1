// Recording that the professional closing is complete, inside Ask (register P2 "Buyer Closing"; FRD v1.461; owner ruling D2, 2026-10-28).
// Pure: the declared message and action id, the form, the readiness check and the timestamp the canonical service takes.
//
// The action records the buyer's OWN report that the professional closing has completed. Ask does not decide that closing is safe, read the signed documents,
// recommend proceeding or verify legal completion. The authorization (contributor and up) and the prerequisites are Desktop's, enforced again by
// BuyerClosingDayService.confirmProfessionalClose; the readiness check here only lets the buyer see what is missing before they are asked to confirm.
import { z } from 'zod';
import { SETUP_ACTION_IDS, SETUP_MESSAGES } from './buyerPlanSetupCommand';

export const PROFESSIONAL_CLOSE_MESSAGE = 'Record that my professional closing is complete.';
export const PROFESSIONAL_CLOSE_ACTION_ID = 'buyer-closing-day-professional-close';
export const PROFESSIONAL_CLOSE_CAPTURE_KEY = 'BUYER_CLOSING_DAY_PROFESSIONAL_CLOSE';
export const PROFESSIONAL_CLOSE_ENTITY_TYPE = 'BUYER_CLOSING_DAY_WORKSPACE';

const exactDate = z.union([
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  z.object({ precision: z.literal('EXACT_DATE'), value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().transform((value) => value.value),
]);
const blank = (value: unknown) => (value === '' || value === undefined || value === null ? undefined : value);

export const ProfessionalCloseFormSchema = z.object({
  closedDate: exactDate,
  confirmationNotes: z.preprocess(blank, z.string().trim().max(2_000).optional()),
}).strict();
export interface ProfessionalCloseForm { closedDate: string; confirmationNotes?: string }

/** Validates a submitted form or a stored confirmation parameter. A completion date in the future is refused, as on Desktop. */
export function parseProfessionalCloseAnswer(answer: unknown, now: Date = new Date()): { success: true; data: ProfessionalCloseForm } | { success: false; reason: 'INVALID' | 'FUTURE' } {
  const parsed = ProfessionalCloseFormSchema.safeParse(answer);
  if (!parsed.success) return { success: false, reason: 'INVALID' };
  const day = parsed.data.closedDate as string;
  // A real calendar day: 2026-02-31 parses, then rolls over to March, so compare it back.
  const parsedDay = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== day) return { success: false, reason: 'INVALID' };
  // The date is the buyer's local day, which can be a day ahead of UTC: allow up to tomorrow in UTC and let the timestamp below clamp to now.
  if (day > new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)) return { success: false, reason: 'FUTURE' };
  return { success: true, data: { closedDate: day, ...(parsed.data.confirmationNotes ? { confirmationNotes: parsed.data.confirmationNotes } : {}) } };
}

/** The datetime the canonical service takes: midday UTC of the day given, never later than now (the service refuses the future). */
export function professionalCloseTimestamp(day: string, now: Date = new Date()): string {
  const noon = new Date(`${day}T12:00:00.000Z`);
  return (noon.getTime() > now.getTime() ? now : noon).toISOString();
}

const ITEM_STATUS_LABELS: Record<string, string> = {
  keysStatus: 'Keys', remotesStatus: 'Remotes', accessCodesStatus: 'Access codes', mailboxAccessStatus: 'Mailbox access', warrantiesManualsStatus: 'Warranties and manuals',
};
const CHECK_LABELS: Record<string, string> = {
  identificationReady: 'Identification ready', requiredDocumentsReady: 'Required documents ready', fundsReadinessReviewed: 'Funds readiness reviewed',
  blockersReviewed: 'Blockers reviewed', questionsResolved: 'Questions resolved', signingCompleted: 'Signing completed', copiesReceived: 'Copies received',
  possessionConfirmed: 'Possession confirmed',
};

export interface ClosingDayView {
  workspace: (Record<string, unknown> & { professionalClosingConfirmedAt?: string | null }) | null;
  appointment: { scheduledAt: string | null; format: string | null; trustedContact: unknown } | null;
  signedDocument: unknown;
  lifecycle: { stage: string };
}

/** Where a missing prerequisite is filled in: one of the three closing-day forms, or the title contact. */
export type CloseGapPlace = 'CLOSING_BEFORE' | 'CLOSING_AT' | 'CLOSING_APPOINTMENT' | 'TITLE_CONTACT';
const AT_CLOSING = ['signingCompleted', 'copiesReceived', 'possessionConfirmed'];

/** What still stands between the buyer and recording the close, in the order the service checks it. Empty means every prerequisite is met. */
export function professionalCloseGapItems(view: ClosingDayView): Array<{ title: string; place: CloseGapPlace }> {
  const workspace = view.workspace ?? {};
  const gaps: Array<{ title: string; place: CloseGapPlace }> = [];
  for (const [key, title] of Object.entries(CHECK_LABELS)) if (!workspace[key]) gaps.push({ title, place: AT_CLOSING.includes(key) ? 'CLOSING_AT' : 'CLOSING_BEFORE' });
  for (const [key, label] of Object.entries(ITEM_STATUS_LABELS)) if (!workspace[key] || workspace[key] === 'UNKNOWN') gaps.push({ title: `${label} status`, place: 'CLOSING_AT' });
  if (!view.signedDocument) gaps.push({ title: 'A current signed closing record', place: 'CLOSING_AT' });
  const appointment = view.appointment;
  if (!appointment?.scheduledAt) gaps.push({ title: 'The closing appointment time', place: 'CLOSING_APPOINTMENT' });
  if (!appointment || !appointment.format || appointment.format === 'UNKNOWN') gaps.push({ title: 'The closing appointment method', place: 'CLOSING_APPOINTMENT' });
  if (!appointment?.trustedContact) gaps.push({ title: 'A trusted title or escrow contact', place: 'TITLE_CONTACT' });
  return gaps;
}
export const professionalCloseGaps = (view: ClosingDayView): string[] => professionalCloseGapItems(view).map((gap) => gap.title);

const PLACES: Array<{ place: CloseGapPlace; title: string; label: string }> = [
  { place: 'CLOSING_BEFORE', title: 'Before closing', label: 'Update before closing' }, { place: 'CLOSING_AT', title: 'At closing', label: 'Update at closing' },
  { place: 'CLOSING_APPOINTMENT', title: 'Your appointment', label: 'Set my appointment' }, { place: 'TITLE_CONTACT', title: 'Title or escrow', label: 'Add my title or escrow contact' },
];
/** Opens the form a prerequisite is filled in on. */
export const closingFormAction = (place: CloseGapPlace, style: 'PRIMARY' | 'SECONDARY' = 'SECONDARY') => ({
  id: SETUP_ACTION_IDS[place], label: PLACES.find((entry) => entry.place === place)!.label, interactionType: 'START_WORKFLOW' as const, message: SETUP_MESSAGES[place], operationId: 'BUYER_PLAN_SETUP_COMMAND' as const, style,
});
/** What is missing, under the form that holds it, with the button that opens it. */
export function closingGapList(view: ClosingDayView, id: string, title: string, description: string, canChange: boolean) {
  const gaps = professionalCloseGapItems(view);
  const places = PLACES.filter(({ place }) => gaps.some((gap) => gap.place === place));
  return {
    type: 'GROUPED_LIST' as const, filters: [], id, title, description,
    sections: places.map(({ place, title: name }) => {
      const items = gaps.filter((gap) => gap.place === place).map((gap, index) => ({ id: `${place.toLowerCase()}-${index}`, title: gap.title, description: null, meta: [], status: null, href: null }));
      return { id: place.toLowerCase(), title: name, count: items.length, items };
    }),
    actions: canChange ? places.map(({ place }, index) => closingFormAction(place, index === 0 ? 'PRIMARY' : 'SECONDARY')) : [],
  };
}
