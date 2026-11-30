const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register');

const {
  BICC_GATE_READINESS,
  validateBiccGateReadiness,
} = require('../../src/services/ask/semantic/evaluation/biccGateReadiness.ts');

test('the BICC gate registry is complete and internally conservative', () => {
  assert.deepEqual(validateBiccGateReadiness(BICC_GATE_READINESS), []);
  assert.equal(BICC_GATE_READINESS.length, 15);
  assert.equal(BICC_GATE_READINESS.some((row) => row.state === 'PASS'), false);
});
test('external blockers are not converted into passes or ordinary engineering gaps', () => {
  const blocked = BICC_GATE_READINESS.filter((row) => row.state === 'BLOCKED_EXTERNAL');
  assert.ok(blocked.length > 0);
  for (const row of blocked) assert.ok(row.missing.includes('INDEPENDENT_REVIEW') || row.missing.includes('PROVIDER_APPROVAL'));
});

test('a gate cannot pass while required evidence is missing', () => {
  const invalid = BICC_GATE_READINESS.map((row, index) => index === 0 ? { ...row, state: 'PASS' } : row);
  assert.match(validateBiccGateReadiness(invalid).join('\n'), /cannot PASS with missing evidence/);
});

test('the requirement ledger and authoritative gate registry do not contradict each other', () => {
  const ledger = fs.readFileSync(path.resolve(__dirname, '../../../../docs/library/requirement_status.csv'), 'utf8');
  const source = 'product/ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_FRD.md';
  const rows = ledger.split(/\r?\n/)
    .filter((line) => line.startsWith(`${source},BICC-GATE-`))
    .map((line) => {
      const [rowSource, requirementId, status] = line.split(',', 4);
      return { rowSource, requirementId, status };
    });
  assert.equal(rows.length, BICC_GATE_READINESS.length);
  const byId = new Map(rows.map((row) => [row.requirementId, row]));
  for (const gate of BICC_GATE_READINESS) {
    const ledgerRow = byId.get(gate.gate);
    assert.ok(ledgerRow, `missing ledger row for ${gate.gate}`);
    assert.equal(ledgerRow.rowSource, source);
    assert.ok(['PARTIAL', 'UNVERIFIED'].includes(ledgerRow.status), `${gate.gate} ledger status ${ledgerRow.status} overstates current readiness`);
    if (gate.state === 'PARTIAL') assert.equal(ledgerRow.status, 'PARTIAL', `${gate.gate} has qualifying partial evidence that must remain visible in the ledger`);
  }
});
