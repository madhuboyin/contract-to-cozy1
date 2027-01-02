// Three small buyer setup records inside Ask (register P2 "Buyer Closing"; FRD v1.353): how the purchase is paid for, the inspection plan and the
// title or escrow contact. Pure: declared messages, action ids, forms and validation, mirroring the service schemas. Ask records what the buyer tells
// it; it never schedules an inspector, contacts a title company or accepts bank details.
import { z } from 'zod';
import { buyerFile } from './buyerFiles';
import { optionalHomeDay as date, optionalHomeTime as time } from './homeMoment';
import { CLOSING_FORM_SCHEMAS } from './buyerClosingDayForms';

export const SETUP_MESSAGES = {
  PATH_SET: 'Set how I am paying for this purchase.',
  INSPECTION_PLAN: 'Update my inspection plan.',
  TITLE_CONTACT: 'Update my title or escrow contact.',
  TITLE_FILES: 'Attach my title report, survey or HOA records.',
  SIGNED_PAPERS: 'Attach my signed closing papers.',
  CLOSING_BEFORE: 'Update what is ready before closing.',
  CLOSING_AT: 'Update what was done at closing.',
  CLOSING_APPOINTMENT: 'Set my closing appointment.',
} as const;
export type SetupKind = keyof typeof SETUP_MESSAGES;
export const SETUP_ACTION_IDS = { PATH_SET: 'buyer-setup-path', INSPECTION_PLAN: 'buyer-setup-inspection', TITLE_CONTACT: 'buyer-setup-title-contact', TITLE_FILES: 'buyer-setup-title-files', SIGNED_PAPERS: 'buyer-setup-signed-papers',
  CLOSING_BEFORE: 'buyer-setup-closing-before', CLOSING_AT: 'buyer-setup-closing-at', CLOSING_APPOINTMENT: 'buyer-setup-closing-appointment' } as const;
export const SETUP_CAPTURE_KEYS: Record<SetupKind, string> = {
  PATH_SET: 'BUYER_SETUP_PATH_SET', INSPECTION_PLAN: 'BUYER_SETUP_INSPECTION_PLAN', TITLE_CONTACT: 'BUYER_SETUP_TITLE_CONTACT',
  TITLE_FILES: 'BUYER_SETUP_TITLE_FILES', SIGNED_PAPERS: 'BUYER_SETUP_SIGNED_PAPERS',
  CLOSING_BEFORE: 'BUYER_SETUP_CLOSING_BEFORE', CLOSING_AT: 'BUYER_SETUP_CLOSING_AT', CLOSING_APPOINTMENT: 'BUYER_SETUP_CLOSING_APPOINTMENT',
};
export const setupKindFromMessage = (message: string): SetupKind | null =>
  ((Object.entries(SETUP_MESSAGES) as Array<[SetupKind, string]>).find(([, value]) => value === message)?.[0]) ?? null;
export const setupKindFromCaptureKey = (key: string): SetupKind | null =>
  ((Object.entries(SETUP_CAPTURE_KEYS) as Array<[SetupKind, string]>).find(([, value]) => value === key)?.[0]) ?? null;

export const PATH_LABELS: Record<string, string> = { CASH: 'Paying cash', FINANCED: 'Financing with a loan' };
export const SPECIALIST_SCOPE_VALUES = [
  'RADON', 'SEWER_SEPTIC', 'WELL_WATER', 'PEST', 'CHIMNEY', 'ROOF', 'STRUCTURAL', 'ELECTRICAL', 'HVAC', 'POOL_SPA', 'OIL_TANK', 'MOLD', 'ENVIRONMENTAL', 'OTHER',
] as const;
export const scopeLabel = (value: string) => (value === 'SEWER_SEPTIC' ? 'Sewer or septic' : value === 'WELL_WATER' ? 'Well water' : value === 'PEST' ? 'Pests or wood-destroying insects'
  : value === 'POOL_SPA' ? 'Pool or spa' : value === 'OIL_TANK' ? 'Oil tank' : value.charAt(0) + value.slice(1).toLowerCase());
export const CONTACT_ROLE_LABELS: Record<string, string> = { ATTORNEY: 'Attorney', TITLE_ESCROW: 'Title or escrow company' };
/** True when free text looks like it carries an account or routing number, which the contact notes must never hold. */
export const looksLikeBankDetails = (value: string) => /\d{8,}/.test(value.replace(/[\s-]/g, ''));

const blank = (v: unknown) => (v === '' || v === undefined || v === null ? undefined : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().min(1).max(max).optional());
export const SETUP_SCHEMAS = {
  PATH_SET: z.object({ purchasePath: z.enum(['CASH', 'FINANCED']) }).strict(),
  INSPECTION_PLAN: z.object({
    scheduledDate: date, scheduledTime: time, appointmentCompletedDate: date, reportDueDate: date, contingencyDueDate: date, contingencyDueTime: time, accessNotes: text(4000), scopeNotes: text(4000),
    specialistScopes: z.preprocess(blank, z.array(z.enum(SPECIALIST_SCOPE_VALUES)).max(20).optional()), newQuestion: text(500),
    reinspectionRequired: z.preprocess(blank, z.enum(['YES', 'NO']).optional()), reinspectionScheduledDate: date, reinspectionScheduledTime: time, reinspectionCompletedDate: date,
  }).strict().refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Fill in at least one thing.' })
    .refine((v) => !v.scheduledDate === !v.scheduledTime, { message: 'Give both the day and the time of the inspection.' })
    .refine((v) => !v.reinspectionScheduledDate === !v.reinspectionScheduledTime, { message: 'Give both the day and the time of the reinspection.' })
    .refine((v) => !v.contingencyDueTime || Boolean(v.contingencyDueDate), { message: 'Give the day the inspection contingency ends.' }),
  TITLE_CONTACT: z.object({
    role: z.enum(['ATTORNEY', 'TITLE_ESCROW']), name: z.string().trim().min(1).max(200), company: text(200),
    email: z.preprocess(blank, z.string().trim().email().max(320).optional()), phone: text(40), notes: text(2000),
  }).strict().refine((v) => !v.notes || !looksLikeBankDetails(v.notes), { message: 'Do not enter account or routing numbers.' }),
  TITLE_FILES: z.object({ titleReport: buyerFile, survey: buyerFile, association: buyerFile }).strict().refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Choose at least one file.' }),
  SIGNED_PAPERS: z.object({ file: buyerFile }).strict().refine((v) => v.file !== undefined, { message: 'Choose the file.' }),
  ...CLOSING_FORM_SCHEMAS,
} as const;
export const parseSetupAnswer = (kind: SetupKind, answer: unknown) =>
  (SETUP_SCHEMAS[kind] as z.ZodType<Record<string, unknown>>).safeParse(answer);
/** What to fix, in words the form can show; null when the answer is simply not one of its own. */
export const answerProblem = (error: z.ZodError): string | null => { const message = error.issues.find((issue) => issue.code === 'custom')?.message; return message?.endsWith('.') ? message : null; };
