const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The aggregate report names test files by hand; this keeps every name pointing at a real file and keeps the report from claiming a gate.
const script = path.resolve(__dirname, '../../scripts/ask-bicc-aggregate-report.js');
const source = fs.readFileSync(script, 'utf8');
const names = [...source.matchAll(/files: \[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));

test('every file the aggregate report runs exists', () => {
  assert.ok(names.length > 20);
  assert.deepEqual(names.filter((name) => !fs.existsSync(path.resolve(__dirname, `${name}.test.js`))), []);
});

test('the report lists its groups and never claims a gate', () => {
  const run = spawnSync(process.execPath, [script, '--list'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /GATE-005\/answer-modes/);
  assert.match(run.stdout, /GATE-006\/authorization/);
  assert.match(source, /gateClaim: 'NONE/);
  assert.doesNotMatch(source, /'PASS'/);
});
