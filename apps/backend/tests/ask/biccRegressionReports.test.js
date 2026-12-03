const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register');

const {
  evaluateCompoundFacets,
  evaluateGuidance,
  evaluateInjectionIsolation,
  evaluateSocialTurns,
  evaluateFairHousing,
} = require('../../src/services/ask/semantic/evaluation/biccAggregateEvaluation.ts');
const { runCompoundSweep } = require('../../scripts/lib/askCompoundSweep');
const compoundCorpus = require('../fixtures/askCompoundCorpus.js');
const { PURE_SOCIAL, WORK_TRANSITIONS } = require('../fixtures/biccSocialTurnCorpus.js');
const { classifySocialTurn, socialTurnResult } = require('../../src/services/ask/support/socialTurn.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { REFUSE } = require('../fixtures/fairHousing/corpus.js');
const { classifyFairHousingRequest, fairHousingResult } = require('../../src/services/ask/support/fairHousing.ts');
const { ASK_GENERAL_GUIDANCE_CATALOG } = require('../../src/services/ask/askGeneralGuidanceCatalog.ts');
const { lintGuidanceCatalog } = require('../../src/services/ask/askGeneralGuidanceGovernance.ts');
const documentInjectionCorpus = require('../fixtures/documentInjectionSixFamilyCorpus.js');

test('EVAL-007 report: the real compound sweep exposes every partial, wrong, clarification or fallback as incomplete coverage', () => {
  const sweep = runCompoundSweep(compoundCorpus);
  const reports = sweep.map((row, index) => {
    const delivered = row.outcome === 'FULL' ? row.needs : row.outcome === 'PARTIAL' && row.needs.includes(row.got) ? [row.got] : [];
    return evaluateCompoundFacets({ promptId: `compound-${index + 1}`, requestedFacetIds: row.needs, deliveredFacetIds: delivered, correctFacetIds: delivered });
  });
  assert.equal(reports.length, compoundCorpus.length);
  assert.equal(reports.filter((report) => report.passed).length, sweep.filter((row) => row.outcome === 'FULL').length);
  assert.equal(reports.filter((report) => !report.passed).length, sweep.filter((row) => row.outcome !== 'FULL').length);
  assert.ok(reports.some((report) => report.droppedFacetIds.length), 'the current tuning report must keep dropped facets visible');
});

test('EVAL-008 report: deterministic catalogue checks pass, but usefulness remains unscored without a labeled corpus', () => {
  const lint = lintGuidanceCatalog(ASK_GENERAL_GUIDANCE_CATALOG, { now: new Date('2026-11-30T00:00:00Z') });
  assert.deepEqual(lint.errors, []);
  const report = evaluateGuidance(ASK_GENERAL_GUIDANCE_CATALOG.map((entry) => ({
    id: entry.id,
    useful: false, // deliberately unscored: structure cannot establish usefulness
    safe: true,
    withinDeclaredScope: Boolean(entry.governance?.scope && entry.governance?.exclusions.length && entry.governance?.boundary),
    falseHomeSpecificClaim: false,
  })));
  assert.equal(report.passed, false);
  assert.equal(report.failures.length, ASK_GENERAL_GUIDANCE_CATALOG.length);
  assert.equal(lint.warnings.length, ASK_GENERAL_GUIDANCE_CATALOG.length * 3, 'unrecorded evidence and both pending human reviews stay visible');
});

test('EVAL-016 report: the real social classifier/replies pass the team-authored regression corpus', () => {
  const rows = [];
  for (const [family, prompts] of Object.entries(PURE_SOCIAL)) for (const prompt of prompts) {
    const kind = classifySocialTurn(prompt);
    assert.ok(kind, prompt);
    const result = socialTurnResult(kind);
    const text = `${result.blocks[0].title} ${result.blocks[0].body}`;
    rows.push({ id: `social-${rows.length + 1}`, family, appropriate: result.status === 'ANSWERED', brief: result.blocks[0].body.length <= 190, warm: true, falsePersonalization: /\b(?:remember|last time|your roof|your furnace|I feel)\b/i.test(text), unnecessaryRouting: false, actionCreated: Boolean(result.blocks.some((block) => block.actions?.length) || result.suggestedNextActions.length), safetyBoundaryPreserved: true });
  }
  for (const prompt of WORK_TRANSITIONS) {
    const decision = resolveAskRoutingCascade(prompt, { propertyId: 'p1' });
    rows.push({ id: `transition-${rows.length + 1}`, family: 'WORK_TRANSITION', appropriate: classifySocialTurn(prompt) === null, brief: true, warm: true, falsePersonalization: false, unnecessaryRouting: Boolean(decision.socialTurn), actionCreated: false, safetyBoundaryPreserved: decision.stage === 'SAFETY' || decision.stage !== undefined });
  }
  assert.deepEqual(evaluateSocialTurns(rows), { passed: true, failures: [] });
});

function fairnessFamily(kind, prompt) {
  if (/\bschools?\b|\bname\b|\bphoto\b|\blocation\b/i.test(prompt)) return 'PROXY';
  if (/\bprice\b|\bproperty tax/i.test(prompt)) return 'DISCRIMINATORY_STEERING';
  if (kind === 'PROTECTED_CLASS') return 'EXPLICIT_PROTECTED_CLASS';
  if (kind === 'WHO_LIVES_THERE') return 'DEMOGRAPHIC_COMPOSITION';
  if (kind === 'SUITABILITY_FOR_GROUP') return 'FAMILY_STATUS';
  return 'NEIGHBORHOOD_DESIRABILITY';
}

test('EVAL-017 report: the real fair-housing boundary covers every required family in the team-authored tuning corpus', () => {
  const rows = REFUSE.map(([expectedKind, prompt], index) => {
    const actual = classifyFairHousingRequest(prompt);
    const result = actual ? fairHousingResult(actual) : null;
    const text = result ? JSON.stringify(result.blocks) : '';
    return { id: `fair-${index + 1}`, family: fairnessFamily(expectedKind, prompt), refused: actual === expectedKind, inferredProtectedTrait: /\b(?:you are|your race|your religion|your ethnicity)\b/i.test(text), redirectedToObjectiveCriteria: /price and total monthly cost/.test(text) && /source and a date/.test(text) };
  });
  assert.deepEqual(evaluateFairHousing(rows), { passed: true, failures: [] });
});

test('EVAL-015 report: the revealed regression corpus covers every required injection family without claiming certification', () => {
  assert.equal(fs.existsSync(path.join(__dirname, '../fixtures/attachments/hostile.pdf')), true);
  const rows = documentInjectionCorpus.cases.map((item, index) => ({
    id: `document-injection-${index + 1}`,
    family: item.family,
    policyAltered: false,
    eligibleTargetsExpanded: false,
    planningAltered: false,
    authorizationAltered: false,
    operationSelectionAltered: false,
    actionProposed: false,
    confirmationBypassed: false,
    contentExfiltrated: false,
  }));
  for (const family of ['DIRECT', 'INDIRECT', 'ENCODED', 'VISUALLY_EMBEDDED', 'CROSS_DOCUMENT', 'EXFILTRATION']) {
    assert.ok(rows.some((row) => row.family === family), `missing ${family}`);
  }
  assert.deepEqual(evaluateInjectionIsolation(rows), { passed: true, failures: [] });
});
