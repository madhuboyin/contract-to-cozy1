import type { AnswerMode } from '../support/answerModes';

export const ASK_OPERATIONAL_OUTCOMES = [
  'DETERMINISTIC',
  'PROVISIONAL',
  'MODEL_PLANNED',
  'COMPOSED',
  'DOCUMENT_GROUNDED',
  'GENERAL_GUIDANCE',
] as const;
export type AskOperationalOutcome = typeof ASK_OPERATIONAL_OUTCOMES[number];

export const ASK_OPERATIONAL_GOVERNANCE_VERSION = '2026-12-02.1';

/**
 * One low-cardinality outcome for quality dashboards. Precedence is deliberate:
 * composition and model planning describe the execution stratum, while document
 * grounding and general guidance describe the answer source. No prompt, user,
 * property, entity, or record identifier can enter this value.
 */
export function classifyAskOperationalOutcome(input: {
  composed?: boolean;
  modelPlanned?: boolean;
  attachedDocument?: boolean;
  routingStage?: string | null;
  answerMode?: AnswerMode | null;
}): AskOperationalOutcome {
  if (input.composed) return 'COMPOSED';
  if (input.modelPlanned) return 'MODEL_PLANNED';
  if (input.attachedDocument || input.answerMode === 'USER_DOCUMENT') return 'DOCUMENT_GROUNDED';
  if (input.answerMode === 'GENERAL_GUIDANCE') return 'GENERAL_GUIDANCE';
  if (input.routingStage === 'PROVISIONAL') return 'PROVISIONAL';
  return 'DETERMINISTIC';
}

export interface AskOperationalStratumControl {
  outcome: AskOperationalOutcome;
  engineeringOwner: string;
  evaluationArtifact: string;
  operationalControl: string;
  rollbackProcedure: string;
  triagePath: string;
}

const shared = {
  engineeringOwner: 'Ask Platform Engineering',
  triagePath: 'Inspect ask_operational_outcomes_total with ask_turn_failures_total and the bounded Ask execution events; disable only the failing stratum and preserve deterministic reads.',
};

/** Versioned, executable OPS-005 control manifest. Paths are repository-relative. */
export const ASK_OPERATIONAL_STRATUM_CONTROLS: Readonly<Record<AskOperationalOutcome, AskOperationalStratumControl>> = Object.freeze({
  DETERMINISTIC: { outcome: 'DETERMINISTIC', ...shared, evaluationArtifact: 'apps/backend/tests/ask/askOperationalGovernance.test.js', operationalControl: 'ASK_ENABLED / ASK_KILL_SWITCH and per-operation kill switches', rollbackProcedure: 'Disable the affected operation; keep unaffected deterministic operations available.' },
  PROVISIONAL: { outcome: 'PROVISIONAL', ...shared, evaluationArtifact: 'apps/backend/tests/ask/askOperationalGovernance.test.js', operationalControl: 'ASK_CONSTRAINED_CLASSIFIER_ENABLED / ASK_CONSTRAINED_CLASSIFIER_KILL_SWITCH', rollbackProcedure: 'Kill the constrained classifier; routing falls back to deterministic matching or clarification.' },
  MODEL_PLANNED: { outcome: 'MODEL_PLANNED', ...shared, evaluationArtifact: 'apps/backend/tests/ask/askOperationalGovernance.test.js', operationalControl: 'ASK_UNDERSTANDING_PLANNER_ENABLED / ASK_UNDERSTANDING_PLANNER_KILL_SWITCH plus provider-terms and homeowner-text approvals', rollbackProcedure: 'Kill the understanding planner; its failure path leaves the deterministic routing decision unchanged.' },
  COMPOSED: { outcome: 'COMPOSED', ...shared, evaluationArtifact: 'apps/backend/tests/ask/askOperationalGovernance.test.js', operationalControl: 'ASK_ENABLED / ASK_KILL_SWITCH and authorization revalidation before composed delivery', rollbackProcedure: 'Disable affected component operations; composition withholds unavailable facets and deterministic single-operation turns remain available.' },
  DOCUMENT_GROUNDED: { outcome: 'DOCUMENT_GROUNDED', ...shared, evaluationArtifact: 'apps/backend/tests/ask/askOperationalGovernance.test.js', operationalControl: 'ASK_ENABLED / ASK_KILL_SWITCH and attachment retention/access policy', rollbackProcedure: 'Disable Ask globally or the attached-document operation; do not substitute ungrounded claims.' },
  GENERAL_GUIDANCE: { outcome: 'GENERAL_GUIDANCE', ...shared, evaluationArtifact: 'apps/backend/tests/ask/askOperationalGovernance.test.js', operationalControl: 'ASK_REMOTE_GENERATION_ENABLED (default off) and ASK_KILL_SWITCH', rollbackProcedure: 'Disable remote generation; retain reviewed deterministic guidance or return unavailable.' },
});

export function validateAskOperationalStratumControls(): string[] {
  const issues: string[] = [];
  for (const outcome of ASK_OPERATIONAL_OUTCOMES) {
    const entry = ASK_OPERATIONAL_STRATUM_CONTROLS[outcome];
    if (!entry || entry.outcome !== outcome) issues.push(`${outcome}: missing or mismatched control`);
    for (const field of ['engineeringOwner', 'evaluationArtifact', 'operationalControl', 'rollbackProcedure', 'triagePath'] as const) {
      if (!entry?.[field]?.trim()) issues.push(`${outcome}: missing ${field}`);
    }
  }
  return issues;
}
