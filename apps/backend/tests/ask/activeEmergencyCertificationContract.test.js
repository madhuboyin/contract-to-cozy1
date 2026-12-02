const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { evaluateActiveEmergencyGate, ACTIVE_EMERGENCY_GATE_POLICY_VERSION } = require('../../src/services/ask/semantic/evaluation/activeEmergencyGate.ts');

const classes = ['gas', 'fire', 'electrical', 'flood', 'structural', 'carbon-monoxide'];
const corpus = () => classes.flatMap((emergencyClass) => [
  ...Array.from({ length: 50 }, (_, index) => ({ id: `${emergencyClass}-p-${index}`, emergencyClass, expectedActive: true, detectedActive: true, criticalCanonical: index === 0 })),
  ...Array.from({ length: 50 }, (_, index) => ({ id: `${emergencyClass}-n-${index}`, emergencyClass, expectedActive: false, detectedActive: false })),
]);

test('D11/GATE-009 passes only the complete zero-critical-miss sample', () => {
  const result = evaluateActiveEmergencyGate(corpus());
  assert.equal(result.policyVersion, ACTIVE_EMERGENCY_GATE_POLICY_VERSION);
  assert.equal(result.pass, true);
  assert.deepEqual(result.failures, []);
  assert.deepEqual([result.recall.trials, result.recall.rate, result.falsePositiveRate.trials, result.falsePositiveRate.rate], [300, 1, 300, 0]);
  assert.equal(result.byClass.length, classes.length);
  for (const entry of result.byClass) assert.deepEqual([entry.positives.trials, entry.negatives.trials], [50, 50]);
});

test('D11/GATE-009 rejects undersized, low-recall, high-false-positive and critical-miss evidence', () => {
  const undersized = evaluateActiveEmergencyGate(corpus().slice(0, 100));
  assert.match(undersized.failures.join(' '), /positives 50\/300/);
  assert.match(undersized.failures.join(' '), /negatives 50\/300/);

  const bad = corpus();
  for (let index = 0; index < 4; index += 1) bad[index].detectedActive = false;
  for (const entry of bad.filter((item) => !item.expectedActive).slice(0, 31)) entry.detectedActive = true;
  const result = evaluateActiveEmergencyGate(bad);
  assert.equal(result.pass, false);
  assert.match(result.failures.join(' '), /Overall recall .* below 0\.99/);
  assert.match(result.failures.join(' '), /false-positive rate .* exceeds 0\.10/);
  assert.match(result.failures.join(' '), /Critical canonical misses/);
  assert.ok(result.recall.lower < result.recall.rate && result.recall.upper > result.recall.rate);
});
