const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const route = (message) => resolveAskRoutingCascade(message, { propertyId: 'p1' });

test('common plain-English questions reach their tool instead of "which did you mean"', () => {
  for (const [message, operationId] of [
    ['how much is my house worth', 'FINANCING_OVERVIEW'],
    ['what should I fix first', 'HOME_ACTIONS'],
    ['what costs me the most', 'OWNERSHIP_COSTS'],
    ['how much does it cost to run my house', 'OWNERSHIP_COSTS'],
    ['what will I need to replace soon', 'APPLIANCE_FAILURE_RISK'],
    ['how long until my water heater dies', 'APPLIANCE_FAILURE_RISK'],
    ['is my home safe', 'HOME_ACTIONS'],
    ['what did the inspector find', 'INSPECTION_FINDINGS'],
    ['what do I need before I sell', 'SELLER_PREP_CHECKLIST'],
  ]) {
    const decision = route(message);
    assert.equal(decision.operation.operationId, operationId, message);
    assert.equal(decision.requiresClarification, false, message);
  }
  assert.notEqual(route('Is the neighborhood safe?').operation.operationId, 'HOME_ACTIONS');
});

test('a question is never offered a change it did not ask for, and a card needs two real options', () => {
  const decision = route('tell me what to do about my old furnace');
  assert.equal(decision.requiresClarification, false);
  assert.notEqual(decision.stage, 'CLARIFICATION');
});

test('second round of plain-English questions reach their tool', () => {
  const expected = {
    'do I have enough saved for emergencies': 'CAPITAL_RESERVE_PLAN',
    'what happens if I ignore my roof': 'DO_NOTHING_SIMULATION',
    'what needs doing this weekend': 'MAINTENANCE_STATUS',
    'what are my biggest risks': 'RISK_MITIGATION_PLAN',
    'do I have flood coverage': 'COVERAGE_GAPS',
    'what is covered if my pipes burst': 'COVERAGE_GAPS',
    'what projects should I do myself': 'DIY_PROJECTS',
    'can you help me understand my home': 'PROPERTY_SUMMARY',
    'what should I know about my house': 'PROPERTY_SUMMARY',
    "show me everything that's wrong": 'HOME_ACTIONS',
  };
  for (const [message, operationId] of Object.entries(expected)) {
    const decision = resolveAskRoutingCascade(message);
    assert.equal(decision.operation.operationId, operationId, message);
    assert.equal(decision.requiresClarification, false, message);
  }
});

test('"is my X covered by warranty" is a warranty lookup, so a warranty-then-cost question composes into two answers', () => {
  const { decomposeForComposition } = require('../../src/services/ask/composition/decompose.ts');
  assert.equal(resolveAskRoutingCascade('Is my water heater covered by warranty?').operation.operationId, 'WARRANTY_LOOKUP');
  const outcome = decomposeForComposition('Is my water heater covered by warranty, and how much would a replacement cost if it is not?', {});
  assert.equal(outcome.kind, 'COMPOSE');
  assert.deepEqual(outcome.clauses.map((clause) => clause.operationId), ['WARRANTY_LOOKUP', 'ITEM_REPLACEMENT_COST']);
});

test('"what does it cost per year to keep the house maintained, and how does that compare to my reserve contributions" composes the upkeep figure and the contributions', () => {
  const { decomposeForComposition } = require('../../src/services/ask/composition/decompose.ts');
  assert.equal(resolveAskRoutingCascade('What does it cost me per year to keep the house maintained?').operation.operationId, 'MAINTENANCE_BUDGET_FORECAST');
  const outcome = decomposeForComposition('What does it cost me per year to keep the house maintained, and how does that compare to my reserve contributions?', {});
  assert.equal(outcome.kind, 'COMPOSE');
  assert.deepEqual(outcome.clauses.map((clause) => clause.operationId), ['MAINTENANCE_BUDGET_FORECAST', 'DATA_POINT_READ']);
  // The data-point read refuses a question whose words the typed parser cannot place, so the rewritten part must parse cleanly.
  const { unmatchedPhrases } = require('../../src/services/ask/support/unmatchedWords.ts');
  assert.deepEqual(unmatchedPhrases(outcome.clauses[1].clause), []);
});

test('the grammar agrees with a read of the monthly reserve contribution, so the composed part is run and not refused', () => {
  const { dataPointReadGrammarAgreement } = require('../../src/services/ask/semantic/legacyGrammarAgreement.ts');
  for (const q of ['What is my monthly reserve contribution?', 'What is my reserve contribution?', 'What is my reserve balance?']) {
    assert.equal(dataPointReadGrammarAgreement(q, { prismaEntity: 'HomeReserveFund', projection: 'DETAIL' })?.outcome, 'AGREE', q);
  }
});
