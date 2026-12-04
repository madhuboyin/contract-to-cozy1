const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.TS_NODE_TRANSPILE_ONLY = process.env.TS_NODE_TRANSPILE_ONLY || 'true';
require('ts-node/register');
const { BASELINE_PATH, runCompoundSweep, compareToBaseline, summarize, baselineFrom, RANK } = require('../../scripts/lib/askCompoundSweep');
const corpus = require('../fixtures/askCompoundCorpus.js');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');

test('compound corpus: every named operation exists and every `full` operation is also a `needs` operation', () => {
  for (const row of corpus) {
    for (const id of [...row.needs, ...row.full]) assert.ok(ASK_OPERATION_DEFINITIONS[id], `${id} in "${row.prompt}"`);
    for (const id of row.full) assert.ok(row.needs.includes(id), `${id} is full but not needed in "${row.prompt}"`);
  }
  assert.equal(new Set(corpus.map((row) => row.prompt)).size, corpus.length, 'prompts are unique');
});

test('compound ratchet: no prompt does worse than its recorded outcome, and every prompt is recorded', () => {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const diff = compareToBaseline(runCompoundSweep(corpus), baseline);
  assert.deepEqual(diff.worse.map((r) => `${r.was} -> ${r.outcome}: ${r.prompt}`), []);
  assert.deepEqual(diff.unrecorded.map((r) => r.prompt), [], 'new prompts: run scripts/ask-compound-sweep.js --write-baseline');
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.better.map((r) => `${r.was} -> ${r.outcome}: ${r.prompt}`), [], 'an improvement must be recorded: run scripts/ask-compound-sweep.js --write-baseline');
  assert.ok(diff.blocked.length > 0, 'uncertified rules stay visible as certification work rather than being counted as answered');
  assert.ok(diff.blocked.every((row) => /^UNCERTIFIED\[[A-Z0-9_ -]+\]$/.test(row.got)));
});

test('compound ratchet: composed reads are measured through composition and uncertified single-operation rules remain blocked', () => {
  const results = runCompoundSweep(corpus);
  const by = (text) => results.find((r) => r.prompt.startsWith(text));
  assert.equal(by('How old is my roof, what condition').outcome, 'FULL', 'the real composition path answers all three facets');
  assert.equal(by('Are there any recalls').outcome, 'FULL', 'the real composition path answers both facets');
  for (const text of ['In case if i want to replace my roof', 'How old is my roof?', 'Show my capital plan for major', 'Should I repair or replace my roof?']) assert.equal(by(text).outcome, 'BLOCKED', text);
  assert.equal(by('Is my dishwasher still under warranty').outcome, 'BLOCKED');
  assert.ok(RANK.FULL > RANK.PARTIAL && RANK.CLARIFY === RANK.PARTIAL && summarize(results).n === corpus.length);
});

test('compound sweep has no wrong route or generic fallback; unresolved deterministic paths stay visibly blocked or clarify', () => {
  const results = runCompoundSweep(corpus);
  assert.deepEqual(results.filter((row) => row.outcome === 'WRONG' || row.outcome === 'FALLBACK'), []);
  const by = (text) => results.find((row) => row.prompt.startsWith(text));
  assert.match(by('What are the top three things').got, /^UNCERTIFIED\[(?:DET_)?HOME_ACTIONS/);
  assert.match(by('Would replacing the roof').got, /^UNCERTIFIED\[(?:DET_)?COVERAGE_GAPS/);
});

test('a baseline rewrite never normalizes a temporary certification block', () => {
  const previous = { outcomes: { 'blocked prompt': 'FULL' } };
  assert.deepEqual(baselineFrom([{ prompt: 'blocked prompt', outcome: 'BLOCKED' }, { prompt: 'new result', outcome: 'CLARIFY' }], previous), {
    version: 1, outcomes: { 'blocked prompt': 'FULL', 'new result': 'CLARIFY' },
  });
});
