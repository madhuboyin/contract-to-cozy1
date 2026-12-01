import { z } from 'zod';

export const ASK_PREFERENCE_CONSENT_POLICY_VERSION = 'bicc-d05-v1';

export const AskPreferenceCategorySchema = z.enum([
  'DIY_HIRE',
  'BUDGET_THRESHOLD',
  'PLANNING_HORIZON',
  'COMMUNICATION',
  'PREFERRED_VENDOR',
  'ACCESSIBILITY',
  'RISK_TOLERANCE',
]);

const values = {
  DIY_HIRE: z.object({ preference: z.enum(['DIY', 'HIRE', 'ASK_EACH_TIME']) }).strict(),
  BUDGET_THRESHOLD: z.object({ maxAmountCents: z.number().int().min(0).max(1_000_000_000), currency: z.literal('USD') }).strict(),
  PLANNING_HORIZON: z.object({ months: z.number().int().min(1).max(600) }).strict(),
  COMMUNICATION: z.object({ style: z.enum(['CONCISE', 'STANDARD', 'DETAILED']) }).strict(),
  PREFERRED_VENDOR: z.object({ name: z.string().trim().min(1).max(160), trade: z.string().trim().min(1).max(80).optional() }).strict(),
  ACCESSIBILITY: z.object({ need: z.enum(['LARGE_TEXT', 'SCREEN_READER', 'REDUCED_MOTION', 'HIGH_CONTRAST', 'PLAIN_LANGUAGE', 'KEYBOARD_ONLY']) }).strict(),
  RISK_TOLERANCE: z.object({ level: z.enum(['LOW', 'MEDIUM', 'HIGH']) }).strict(),
} as const;

export type AskPreferenceCategory = z.infer<typeof AskPreferenceCategorySchema>;

export function parseAskPreferenceValue(category: AskPreferenceCategory, value: unknown): Record<string, unknown> {
  return values[category].parse(value) as Record<string, unknown>;
}

export const SaveAskPreferenceSchema = z.object({
  category: AskPreferenceCategorySchema,
  value: z.unknown(),
  propertyId: z.string().uuid().nullable().optional(),
  explicitConsent: z.literal(true),
}).strict().superRefine((input, ctx) => {
  const parsed = values[input.category].safeParse(input.value);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) ctx.addIssue({ ...issue, path: ['value', ...issue.path] });
  }
  if (input.category === 'RISK_TOLERANCE' && !input.propertyId) {
    ctx.addIssue({ code: 'custom', path: ['propertyId'], message: 'Risk tolerance requires an owner-approved property scope.' });
  }
});

export const UpdateAskPreferenceSchema = z.object({
  value: z.unknown(),
  explicitConsent: z.literal(true),
}).strict();

export const AskPreferenceSettingSchema = z.object({ enabled: z.boolean() }).strict();

