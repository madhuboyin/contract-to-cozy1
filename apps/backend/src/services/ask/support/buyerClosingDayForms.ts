// The closing-day checklist inside Ask (Home Buyer third review, step 1, 2027-01-01; FRD 1.705). Pure: the labels, fields, validation and changes of its three short forms, over the
// service's own fields. What is typed is the buyer's report; Ask never reads a document, judges whether to close or takes account numbers.
import { z } from 'zod';
import { buyerFile } from './buyerFiles';

/** What is ticked off before the day, and at the table. The words are the website checklist's. */
export const CLOSING_CHECKS = {
  CLOSING_BEFORE: [
    ['identificationReady', 'Identification is ready'], ['requiredDocumentsReady', 'Required documents are ready'],
    ['fundsReadinessReviewed', 'Funds and trusted instructions reviewed'], ['blockersReviewed', 'Blockers reviewed with my professionals'], ['questionsResolved', 'My questions are resolved'],
  ],
  CLOSING_AT: [['signingCompleted', 'Signing is complete'], ['copiesReceived', 'I have my signed copies'], ['possessionConfirmed', 'Possession is confirmed']],
} as const;
export const CLOSING_ITEMS = [
  ['keysStatus', 'Keys'], ['remotesStatus', 'Remotes'], ['accessCodesStatus', 'Access codes'], ['mailboxAccessStatus', 'Mailbox access'], ['warrantiesManualsStatus', 'Warranties and manuals'],
] as const;
export const CLOSING_ITEM_LABELS: Record<string, string> = { UNKNOWN: 'Not confirmed', CONFIRMED: 'Received', NOT_APPLICABLE: 'Not applicable' };
export const APPOINTMENT_FORMATS: Record<string, string> = { IN_PERSON: 'In person', REMOTE: 'Remote', HYBRID: 'Part in person, part remote' };
export type ClosingCheckKind = keyof typeof CLOSING_CHECKS;
export const isClosingCheckKind = (kind: string): kind is ClosingCheckKind => kind in CLOSING_CHECKS;

const blank = (v: unknown) => (v === '' || v === undefined || v === null ? undefined : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().min(1).max(max).optional());
const day = z.union([
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  z.object({ precision: z.literal('EXACT_DATE'), value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().transform((v) => v.value),
]).refine((v) => { const d = new Date(`${v}T00:00:00.000Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; });
/** Nothing ticked arrives as an empty list or not at all: the form opens with what is recorded, so both mean none. */
const ticks = (kind: ClosingCheckKind) => z.preprocess((v) => v ?? [], z.array(z.enum(CLOSING_CHECKS[kind].map(([key]) => key) as [string, ...string[]])).max(CLOSING_CHECKS[kind].length));
const item = z.preprocess(blank, z.enum(['UNKNOWN', 'CONFIRMED', 'NOT_APPLICABLE']).optional());

export const CLOSING_FORM_SCHEMAS = {
  CLOSING_BEFORE: z.object({ ready: ticks('CLOSING_BEFORE'), newQuestion: text(500), requiredDocuments: text(6000), preparationNotes: text(4000) }).strict()
    .refine((v) => listOf(v.requiredDocuments).length <= 30 && listOf(v.requiredDocuments).every((line) => line.length <= 200)),
  CLOSING_AT: z.object({ done: ticks('CLOSING_AT'), keysStatus: item, remotesStatus: item, accessCodesStatus: item, mailboxAccessStatus: item, warrantiesManualsStatus: item, file: buyerFile }).strict(),
  CLOSING_APPOINTMENT: z.object({ day, time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), format: z.enum(['IN_PERSON', 'REMOTE', 'HYBRID']), location: text(500) }).strict(),
} as const;

export const listOf = (value: unknown): string[] => (typeof value === 'string' ? value.split('\n').map((line) => line.trim()).filter(Boolean) : []);

/** The checklist as this person may read it: the list of documents and the notes are the owner's. */
export interface ClosingChecklist extends Record<string, unknown> { updatedAt?: string; questions?: string[]; requiredDocuments?: string[]; preparationNotes?: string | null }
export interface ClosingChange { patch: Record<string, unknown>; fields: Array<{ label: string; value: string }>; problem?: string }

/** What an answer changes, and how the review says it. The file is reviewed by its name, by the caller. */
export function closingChange(kind: ClosingCheckKind, recorded: ClosingChecklist | null, d: Record<string, unknown>, signedId: string | null): ClosingChange {
  const patch: Record<string, unknown> = {}; const fields: ClosingChange['fields'] = [];
  const ticked = (kind === 'CLOSING_BEFORE' ? d.ready : d.done) as string[];
  for (const [key, label] of CLOSING_CHECKS[kind]) {
    const now = ticked.includes(key);
    if (now !== Boolean(recorded?.[key])) { patch[key] = now; fields.push({ label, value: now ? 'Done' : 'Not done' }); }
  }
  if (kind === 'CLOSING_AT') {
    for (const [key, label] of CLOSING_ITEMS) {
      const was = String(recorded?.[key] ?? 'UNKNOWN');
      if (d[key] && d[key] !== was) { patch[key] = d[key]; fields.push({ label, value: `${CLOSING_ITEM_LABELS[was]} → ${CLOSING_ITEM_LABELS[String(d[key])]}` }); }
    }
    if (d.file && d.file !== signedId) patch.signedClosingDocumentId = d.file;
    return { patch, fields };
  }
  const questions = recorded?.questions ?? [];
  if (d.newQuestion) {
    if (questions.length >= 30) return { patch: {}, fields: [], problem: 'You already have 30 questions recorded.' };
    patch.questions = [...questions, d.newQuestion]; fields.push({ label: 'New question', value: String(d.newQuestion) });
  }
  const documents = listOf(d.requiredDocuments);
  if (documents.length && documents.join('\n') !== (recorded?.requiredDocuments ?? []).join('\n')) { patch.requiredDocuments = documents; fields.push({ label: 'Documents to bring', value: documents.join(', ') }); }
  if (d.preparationNotes && d.preparationNotes !== recorded?.preparationNotes) { patch.preparationNotes = d.preparationNotes; fields.push({ label: 'Preparation notes', value: 'Updated' }); }
  return { patch, fields };
}
