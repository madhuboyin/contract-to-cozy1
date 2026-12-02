const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { DATA_POINT_DEFINITIONS, resolveDataPoint } = require('../../src/services/ask/dataPoint/dataPointCatalogue.ts');
const corpus = require('../fixtures/askDataPointTuning.json');

// BICC-GATE-004A1: natural-language reach into the deterministic data-point reader.
// Provenance is IMPLEMENTER_AUTHORED_TUNING: this is tuning evidence, never a sealed or independently reviewed shard.
const ids = new Set(DATA_POINT_DEFINITIONS.map((point) => point.id));

test('every corpus row names a real data point and is labelled tuning evidence', () => {
  for (const row of corpus) {
    assert.ok(ids.has(row.dataPointId), row.dataPointId);
    assert.equal(row.provenance, 'IMPLEMENTER_AUTHORED_TUNING');
  }
});

test('each question resolves to its expected data point', () => {
  const misses = corpus.filter((row) => resolveDataPoint(row.question)?.id !== row.dataPointId);
  assert.deepEqual(misses.map((row) => `${row.question} -> ${row.dataPointId}`), []);
});

test('every data point has at least one tuning phrasing across the two corpora', () => {
  const basic = require('../fixtures/askBasicQuestions.json');
  const covered = new Set(corpus.map((row) => row.dataPointId));
  for (const entry of basic) { const point = resolveDataPoint(entry.question); if (point) covered.add(point.id); }
  assert.deepEqual([...ids].filter((id) => !covered.has(id)), []);
});
