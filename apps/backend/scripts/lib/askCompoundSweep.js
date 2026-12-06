// Scores compound prompts (tests/fixtures/askCompoundCorpus.js). A row lists the operations whose data a correct answer needs (`needs`) and the ones that
// can answer all of it alone today (`full`). Shared by scripts/ask-compound-sweep.js and tests/ask/compoundSweepRatchet.test.js.
// The caller must have registered ts-node first.
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..', '..');
const BASELINE_PATH = path.join(BACKEND, 'tests/fixtures/askCompoundSweepBaseline.json');
// A focused clarification is at least as safe as a partial answer: it names
// the unresolved intent instead of silently dropping it (BICC-INV-009).
const RANK = { FULL: 3, PARTIAL: 2, CLARIFY: 2, WRONG: 0, FALLBACK: 0 };

function scoreRow(row, decision) {
  const routed = decision.operation.operationId;
  const candidates = decision.candidates.map((candidate) => candidate.operationId);
  // A rule that matched claims the request (certification dropped 2026-12-05); only a demoted rule that could not claim it is blocked.
  if (decision.fastPathLineage?.status === 'DEMOTED' && decision.stage !== 'DETERMINISTIC') {
    const demoted = decision.candidates.find((candidate) => candidate.reasonCodes?.includes('FAST_PATH_DEMOTED'));
    return { outcome: 'BLOCKED', got: `UNCERTIFIED[${demoted?.operationId ?? decision.fastPathLineage.ruleId}]` };
  }
  if (decision.stage === 'CLARIFICATION') return { outcome: 'CLARIFY', got: `CLARIFY[${candidates.slice(0, 3).join(',')}]` };
  if (decision.stage === 'REMOTE_FALLBACK') {
    return { outcome: 'FALLBACK', got: 'GROUNDED_GUIDANCE' };
  }
  if (row.full.includes(routed)) return { outcome: 'FULL', got: routed };
  if (row.needs.includes(routed)) return { outcome: 'PARTIAL', got: routed };
  return { outcome: 'WRONG', got: routed };
}

function runCompoundSweep(corpus) {
  const { resolveAskRoutingCascade } = require(path.join(BACKEND, 'src/services/ask/askRoutingCascade.ts'));
  const { decomposeForComposition } = require(path.join(BACKEND, 'src/services/ask/composition/decompose.ts'));
  return corpus.map((row) => {
    const decision = resolveAskRoutingCascade(row.prompt, { localRoutingEnabled: true, classifierEnabled: true, embeddingRetrievalEnabled: true, propertyId: 'sweep-property' });
    const decomposition = decomposeForComposition(row.prompt);
    if (decomposition.kind === 'COMPOSE' && decomposition.deferred.length === 0) {
      return { prompt: row.prompt, needs: row.needs, full: row.full, outcome: 'FULL', got: `COMPOSE[${decomposition.clauses.map((clause) => clause.operationId).join(',')}]` };
    }
    return { prompt: row.prompt, needs: row.needs, full: row.full, ...scoreRow(row, decision) };
  });
}

function summarize(results) {
  const total = { FULL: 0, PARTIAL: 0, CLARIFY: 0, WRONG: 0, FALLBACK: 0, BLOCKED: 0 };
  for (const result of results) total[result.outcome] += 1;
  return { n: results.length, ...total };
}

// BLOCKED is live certification state, not a behavioral baseline outcome. A
// baseline rewrite preserves the last measured expectation for those rows so
// certification later has to meet or improve it instead of normalizing the
// temporary block into the ratchet.
const baselineFrom = (results, previous = { outcomes: {} }) => ({ version: 1, outcomes: Object.fromEntries(results.map((r) => [r.prompt, r.outcome === 'BLOCKED' ? previous.outcomes[r.prompt] ?? 'FALLBACK' : r.outcome]).sort(([a], [b]) => a.localeCompare(b))) });

/** A prompt must not do worse than the baseline recorded for it; a better outcome is allowed and is recorded with --write-baseline. */
function compareToBaseline(results, baseline) {
  const worse = []; const better = []; const blocked = []; const unrecorded = [];
  for (const result of results) {
    const recorded = baseline.outcomes[result.prompt];
    if (recorded === undefined) { unrecorded.push(result); continue; }
    if (result.outcome === 'BLOCKED') { blocked.push({ ...result, was: recorded }); continue; }
    if (RANK[result.outcome] < RANK[recorded]) worse.push({ ...result, was: recorded });
    else if (RANK[result.outcome] > RANK[recorded]) better.push({ ...result, was: recorded });
  }
  const removed = Object.keys(baseline.outcomes).filter((prompt) => !results.some((r) => r.prompt === prompt));
  return { worse, better, blocked, unrecorded, removed };
}

module.exports = { BACKEND, BASELINE_PATH, RANK, runCompoundSweep, summarize, baselineFrom, compareToBaseline };
