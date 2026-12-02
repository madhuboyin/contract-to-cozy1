const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { retrieveAskOperationCandidates } = require('../../src/services/ask/askSemanticRouter.ts');
const { ASK_ROUTING_CALIBRATION_VERSION, ASK_ROUTING_CALIBRATION_EVIDENCE_VERSION } = require('../../src/services/ask/askRoutingCalibration.ts');
const { register } = require('../../src/lib/metrics.ts');

test('UND-003 retrieval technology is explicit, bounded, calibrated and observable', async () => {
  const hybrid = retrieveAskOperationCandidates('show my warranties', { embeddingEnabled: true });
  const lexical = retrieveAskOperationCandidates('show my warranties', { embeddingEnabled: false });
  assert.ok(hybrid.length > 0 && lexical.length > 0);
  assert.ok(hybrid.every((candidate) => candidate.retrievalPath === 'HYBRID_LOCAL_EMBEDDING'));
  assert.ok(lexical.every((candidate) => candidate.retrievalPath === 'LEXICAL_LOCAL'));
  for (const candidate of [...hybrid, ...lexical]) {
    assert.match(candidate.calibrationVersion, new RegExp(ASK_ROUTING_CALIBRATION_VERSION));
    assert.ok(candidate.minimumExecutionConfidence >= 0 && candidate.minimumExecutionConfidence <= 1);
    assert.ok(candidate.ambiguityMargin >= 0 && candidate.ambiguityMargin <= 1);
  }
  assert.match(ASK_ROUTING_CALIBRATION_EVIDENCE_VERSION, /^[a-f0-9]{12}$/);
  const metrics = await register.metrics();
  assert.match(metrics, /ask_retrieval_duration_seconds_bucket\{[^}]*path="HYBRID_LOCAL_EMBEDDING"/);
  assert.match(metrics, /ask_retrieval_duration_seconds_bucket\{[^}]*path="LEXICAL_LOCAL"/);
});
