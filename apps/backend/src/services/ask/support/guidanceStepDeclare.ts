import { z } from 'zod';
import { OWN_ESTIMATE_MAX, OWN_ESTIMATE_SOURCES, type OwnEstimateSource } from '../../guidanceEngine/guidanceManualDeclaration';

export const GUIDANCE_STEP_DECLARE_MESSAGE = 'Declare this journey step.';
export const GUIDANCE_STEP_DECLARE_CAPTURE_KEY = 'GUIDANCE_STEP_DECLARE_INPUTS';
/** The form's answer: a declaration KEY from the step's server-owned catalog. Free-form text is never accepted. */
export const GuidanceStepDeclareAnswerSchema = z.object({ declarationKey: z.string().trim().min(1).max(60) }).strict();
/** The one step finished by the homeowner's own figure: what the repair would cost them, and where that came from. */
export const OwnEstimateAnswerSchema = z.object({
  amount: z.coerce.number().positive().max(OWN_ESTIMATE_MAX), source: z.enum(Object.keys(OWN_ESTIMATE_SOURCES) as [OwnEstimateSource, ...OwnEstimateSource[]]),
}).strict();
export type OwnEstimateAnswer = z.infer<typeof OwnEstimateAnswerSchema>;
