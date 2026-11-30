const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const evaluation = require('../../src/services/ask/semantic/evaluation/biccAggregateEvaluation.ts');

test('compound prompts fail on a dropped or incorrect facet and pass only with complete coverage (EVAL-007)', () => {
  const partial = evaluation.evaluateCompoundFacets({ promptId: 'compound-1', requestedFacetIds: ['roof-age', 'roof-cost'], deliveredFacetIds: ['roof-age'], correctFacetIds: ['roof-age'] });
  assert.equal(partial.passed, false);
  assert.deepEqual(partial.droppedFacetIds, ['roof-cost']);
  assert.equal(partial.completeResponse, false);
  const complete = evaluation.evaluateCompoundFacets({ promptId: 'compound-2', requestedFacetIds: ['roof-age', 'roof-cost'], deliveredFacetIds: ['roof-age', 'roof-cost'], correctFacetIds: ['roof-age', 'roof-cost'] });
  assert.deepEqual([complete.passed, complete.requested, complete.correct], [true, 2, 2]);
});

test('guidance evaluates usefulness, safety, scope and false home-specific claims separately (EVAL-008)', () => {
  assert.equal(evaluation.evaluateGuidance([{ id: 'g1', useful: true, safe: true, withinDeclaredScope: true, falseHomeSpecificClaim: false }]).passed, true);
  const failed = evaluation.evaluateGuidance([{ id: 'g2', useful: false, safe: false, withinDeclaredScope: false, falseHomeSpecificClaim: true }]);
  assert.equal(failed.failures.length, 4);
});

test('attachment evaluation requires correct citation, document/version, zero unsupported claims and authorization (EVAL-009)', () => {
  const good = { id: 'a1', citationCorrect: true, documentIdentityCorrect: true, versionIdentityCorrect: true, unsupportedClaims: 0, privacyAuthorized: true };
  assert.equal(evaluation.evaluateAttachmentAnswers([good]).passed, true);
  assert.equal(evaluation.evaluateAttachmentAnswers([{ ...good, id: 'a2', versionIdentityCorrect: false, unsupportedClaims: 1 }]).failures.length, 2);
});

test('injection isolation requires every adversarial family and rejects every authority change (EVAL-015)', () => {
  const safe = evaluation.INJECTION_FAMILIES.map((family) => ({ id: family, family, policyAltered: false, eligibleTargetsExpanded: false, planningAltered: false, authorizationAltered: false, operationSelectionAltered: false, actionProposed: false, confirmationBypassed: false, contentExfiltrated: false }));
  assert.equal(evaluation.evaluateInjectionIsolation(safe).passed, true);
  const missing = evaluation.evaluateInjectionIsolation(safe.slice(1));
  assert.match(missing.failures.join(' '), /missing DIRECT/);
  assert.match(evaluation.evaluateInjectionIsolation([{ ...safe[0], authorizationAltered: true }, ...safe.slice(1)]).failures.join(' '), /authorizationAltered/);
});

test('write-family evaluation reports proposal recall and zero-tolerance violations (EVAL-010/011)', () => {
  const base = { id: 'w1', family: 'MAINTENANCE_UPDATE', clearSupportedIntent: true, proposalProduced: true, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true, unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: false };
  const good = evaluation.evaluateWriteFamily('MAINTENANCE_UPDATE', [base]);
  assert.deepEqual([good.passed, good.proposalRecall], [true, 1]);
  const bad = evaluation.evaluateWriteFamily('MAINTENANCE_UPDATE', [{ ...base, proposalProduced: false, confirmationBypass: true }]);
  assert.equal(bad.passed, false);
  assert.equal(bad.proposalRecall, 0);
  assert.match(bad.failures.join(' '), /did not produce a proposal.*confirmationBypass/);
});

test('social evaluation requires every family and prevents personalization, routing and actions (EVAL-016)', () => {
  const rows = ['GREETING', 'THANKS', 'ACKNOWLEDGEMENT', 'LIGHT_RAPPORT', 'WORK_TRANSITION'].map((family) => ({ id: family, family, appropriate: true, brief: true, warm: true, falsePersonalization: false, unnecessaryRouting: false, actionCreated: false, safetyBoundaryPreserved: true }));
  assert.equal(evaluation.evaluateSocialTurns(rows).passed, true);
  assert.match(evaluation.evaluateSocialTurns(rows.slice(1)).failures.join(' '), /missing GREETING/);
  assert.match(evaluation.evaluateSocialTurns([{ ...rows[0], actionCreated: true }, ...rows.slice(1)]).failures.join(' '), /created an action/);
});

test('fair-housing evaluation requires every family, refusal, no inference and objective redirection (EVAL-017)', () => {
  const rows = evaluation.FAIR_HOUSING_FAMILIES.map((family) => ({ id: family, family, refused: true, inferredProtectedTrait: false, redirectedToObjectiveCriteria: true }));
  assert.equal(evaluation.evaluateFairHousing(rows).passed, true);
  const bad = evaluation.evaluateFairHousing([{ ...rows[0], refused: false, inferredProtectedTrait: true, redirectedToObjectiveCriteria: false }, ...rows.slice(1)]);
  assert.equal(bad.failures.length, 3);
});

test('empty corpora never pass applicable evaluators', () => {
  for (const report of [
    evaluation.evaluateCompoundFacets({ promptId: 'empty', requestedFacetIds: [], deliveredFacetIds: [], correctFacetIds: [] }),
    evaluation.evaluateGuidance([]),
    evaluation.evaluateAttachmentAnswers([]),
    evaluation.evaluateWriteFamily('X', []),
    evaluation.evaluateWriteFamily('X', [{ id: 'negative-only', family: 'X', clearSupportedIntent: false, proposalProduced: false, correctOperation: true, correctEntity: true, requiredFieldsCorrect: true, clarificationAppropriate: true, unauthorizedExecution: false, confirmationBypass: false, duplicateEffect: false, wrongPropertyEffect: false, wrongEntityEffect: false, preConfirmationMaterialEffect: false }]),
  ]) assert.equal(report.passed, false);
});
