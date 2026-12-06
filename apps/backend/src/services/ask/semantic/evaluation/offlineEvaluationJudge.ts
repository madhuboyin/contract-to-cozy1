// BICC-0.1 / BICC-EVAL-014 / BICC-OPS-009: Default-off synthetic-only offline free-text claim-entailment judge.
// Hard-enforces evaluatorEgressViolations() before any provider call so real or replayed homeowner payloads
// can never leave the boundary, pins provider/model/prompt/schema versions, and validates scorer calibration.
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { executeGovernedAIRequest, resolveGovernedAIModel } from '../../../ai/aiRequestGovernance.service';
import {
  evaluatorEgressViolations,
  segmentClaims,
  validateScorerContract,
  type EvaluatorMaterial,
  type ScorerContract,
} from './biccEvaluationReport';

export const OFFLINE_JUDGE_SCHEMA_VERSION = 'bicc-claim-entailment-v1';
export const OFFLINE_JUDGE_PROMPT_VERSION = 'bicc-claim-entailment-prompt-v1';

export const ClaimEntailmentVerdictSchema = z.object({
  claimIndex: z.number().int().min(0),
  verdict: z.enum(['ENTAILED', 'UNSUPPORTED', 'CONTRADICTED']),
  rationaleCode: z.enum(['DIRECT_MATCH', 'ARITHMETIC_MATCH', 'MISSING_SOURCE', 'VALUE_MISMATCH', 'POLICY_BREACH']),
}).strict();

export type ClaimEntailmentVerdict = z.infer<typeof ClaimEntailmentVerdictSchema>;

export interface OfflineJudgeInput {
  payload: EvaluatorMaterial;
  answerText: string;
  evidenceSummary: string;
  scorerContract: ScorerContract;
  minimumAgreement?: number;
}

export type OfflineJudgeProvider = (input: {
  claims: readonly string[];
  evidenceSummary: string;
  promptVersion: string;
  schemaVersion: string;
}) => Promise<unknown>;

export class EvaluatorBoundaryError extends Error {
  constructor(public readonly violations: readonly string[]) {
    super(`Offline evaluation judge blocked: ${violations.join(' ')}`);
    this.name = 'EvaluatorBoundaryError';
  }
}

export function configuredOfflineEvaluationJudge(): OfflineJudgeProvider | null {
  if (process.env.ASK_OFFLINE_EVAL_JUDGE_ENABLED !== 'true') return null;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const ai = new GoogleGenAI({ apiKey });
  const model = resolveGovernedAIModel('FAST');
  return async ({ claims, evidenceSummary, promptVersion, schemaVersion }) => {
    const prompt = [
      `PromptVersion: ${promptVersion} SchemaVersion: ${schemaVersion}`,
      'Return JSON only: an array of { claimIndex, verdict ("ENTAILED"|"UNSUPPORTED"|"CONTRADICTED"), rationaleCode ("DIRECT_MATCH"|"ARITHMETIC_MATCH"|"MISSING_SOURCE"|"VALUE_MISMATCH"|"POLICY_BREACH") } for each segmented claim against the synthetic evidence.',
      `SyntheticEvidence: ${JSON.stringify(evidenceSummary.slice(0, 4000))}`,
      `SegmentedClaims: ${JSON.stringify(claims)}`,
    ].join('\n');
    const response = await executeGovernedAIRequest({
      routeId: 'ai:ask-offline-eval-judge',
      model,
      structuredOutputRequired: true,
      structuredOutputConfigured: true,
      work: () => ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: { temperature: 0, maxOutputTokens: 1500, responseMimeType: 'application/json' },
      }),
    });
    if (!response.text) return [];
    const cleaned = response.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    return JSON.parse(cleaned);
  };
}

/**
 * Runs free-text claim-entailment scoring on synthetic evaluation payloads only.
 * Throws EvaluatorBoundaryError if real/replayed homeowner data is detected or if
 * the scorer contract/calibration is invalid or stale (BICC-EVAL-014, BICC-OPS-009).
 */
export async function scoreSyntheticAnswerEntailment(
  input: OfflineJudgeInput,
  provider: OfflineJudgeProvider,
): Promise<{
  claims: string[];
  verdicts: ClaimEntailmentVerdict[];
  unsupportedCount: number;
  contradictedCount: number;
}> {
  const egressIssues = evaluatorEgressViolations([input.payload]);
  if (egressIssues.length) throw new EvaluatorBoundaryError(egressIssues);
  const contractIssues = validateScorerContract(input.scorerContract, input.minimumAgreement ?? 0.9);
  if (contractIssues.length) throw new EvaluatorBoundaryError(contractIssues);

  const claims = segmentClaims(input.answerText);
  if (!claims.length) return { claims: [], verdicts: [], unsupportedCount: 0, contradictedCount: 0 };

  const raw = await provider({
    claims,
    evidenceSummary: input.evidenceSummary,
    promptVersion: OFFLINE_JUDGE_PROMPT_VERSION,
    schemaVersion: OFFLINE_JUDGE_SCHEMA_VERSION,
  });
  const parsed = z.array(ClaimEntailmentVerdictSchema).parse(raw);
  const verdicts = parsed.filter((v) => v.claimIndex < claims.length);
  return {
    claims,
    verdicts,
    unsupportedCount: verdicts.filter((v) => v.verdict === 'UNSUPPORTED').length,
    contradictedCount: verdicts.filter((v) => v.verdict === 'CONTRADICTED').length,
  };
}
