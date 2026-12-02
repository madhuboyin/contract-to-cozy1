const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.resolve(__dirname, '../../scripts', file), 'utf8');

test('D01 routing evaluation records runtime and zero offline provider cost', () => {
  const run = read('ask-bicc-routing-run.js');
  for (const field of ['contractVersion', 'datasetVersion', 'codeRevision', 'operationalControlConfiguration', 'providerModelVersion', 'executedAt', 'knownExclusions', 'executionDurationMs', 'evaluationCostUsd']) {
    assert.match(run, new RegExp(`${field}:`), field);
  }
  assert.match(run, /scope: 'ROUTING_PROXY_NOT_ANSWER_ACCURACY'/);
  assert.match(run, /evaluationCostUsd: 0/);
});

test('D01 cross-revision report aggregates duration, cost and exclusions', () => {
  const report = read('ask-bicc-cross-revision.js');
  assert.match(report, /executionDurationMs:/);
  assert.match(report, /evaluationCostUsd:/);
  assert.match(report, /knownExclusions:/);
  assert.match(report, /ROUTING_OUTCOMES_AS_PROXY_FOR_EVAL_018_NOT_ANSWER_CORRECTNESS/);
  assert.match(report, /--revision=/);
});
