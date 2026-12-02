require('ts-node/register/transpile-only');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  ASK_OPERATIONAL_GOVERNANCE_VERSION,
  ASK_OPERATIONAL_OUTCOMES,
  ASK_OPERATIONAL_STRATUM_CONTROLS,
  classifyAskOperationalOutcome,
  validateAskOperationalStratumControls,
} = require('../../src/services/ask/governance/askOperationalGovernance');
const { guardedPlan } = require('../../src/services/ask/modelRouting/understandingProvider');

test('OPS-002 exposes every required dashboard stratum with stable precedence', () => {
  assert.equal(classifyAskOperationalOutcome({ routingStage: 'DETERMINISTIC' }), 'DETERMINISTIC');
  assert.equal(classifyAskOperationalOutcome({ routingStage: 'PROVISIONAL' }), 'PROVISIONAL');
  assert.equal(classifyAskOperationalOutcome({ modelPlanned: true, routingStage: 'PROVISIONAL' }), 'MODEL_PLANNED');
  assert.equal(classifyAskOperationalOutcome({ composed: true, modelPlanned: true }), 'COMPOSED');
  assert.equal(classifyAskOperationalOutcome({ attachedDocument: true }), 'DOCUMENT_GROUNDED');
  assert.equal(classifyAskOperationalOutcome({ answerMode: 'GENERAL_GUIDANCE' }), 'GENERAL_GUIDANCE');
});

test('OPS-005 has complete versioned automated governance for every outcome', () => {
  assert.match(ASK_OPERATIONAL_GOVERNANCE_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/);
  assert.deepEqual(Object.keys(ASK_OPERATIONAL_STRATUM_CONTROLS).sort(), [...ASK_OPERATIONAL_OUTCOMES].sort());
  assert.deepEqual(validateAskOperationalStratumControls(), []);
  for (const entry of Object.values(ASK_OPERATIONAL_STRATUM_CONTROLS)) {
    assert.equal(fs.existsSync(path.resolve(__dirname, '../../../..', entry.evaluationArtifact)), true, entry.evaluationArtifact);
  }
});

test('OPS-003 provider failure cannot introduce or broaden execution authority', async () => {
  const outcome = await guardedPlan({
    message: 'show my roof details',
    providerTermsRecorded: true,
    planContext: { eligibleOperationIds: new Set(['HOME_PROFILE_VIEW']), eligibleDataPointIds: new Set() },
    provider: { name: 'failing-provider', async plan() { throw new Error('provider unavailable'); } },
  });
  assert.equal(outcome.kind, 'UNAVAILABLE');
  assert.equal(outcome.reason, 'PROVIDER_ERROR');
  assert.equal('validation' in outcome, false);
});

test('OPS-001 telemetry contract uses bounded labels and records required paths', () => {
  const metrics = fs.readFileSync(path.resolve(__dirname, '../../src/lib/metrics.ts'), 'utf8');
  const execution = fs.readFileSync(path.resolve(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  for (const metric of ['ask_turn_stage_duration_seconds', 'ask_routing_decisions_total', 'ask_operational_outcomes_total', 'ask_remote_generation_characters_total', 'ask_turn_failures_total', 'ask_workload_refusals_total']) assert.match(metrics, new RegExp(metric));
  for (const evidence of ['CAPABILITY_RESOLVED', 'ANSWER_TRUST_VALIDATED', 'UNDERSTANDING_PLAN_NOT_USED', 'askOperationalOutcomesTotal.inc']) assert.match(execution, new RegExp(evidence));
  assert.match(metrics, /Never attach raw prompts, user IDs,\n\/\/ property IDs, session IDs, execution IDs, or captured values/);
});
