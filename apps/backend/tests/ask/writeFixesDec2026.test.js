require('ts-node').register({ transpileOnly: true });
const test = require('node:test');
const assert = require('node:assert/strict');
const { InventoryCreateInputSchema } = require('../../src/services/ask/support/commandInputs');
const { confirmationFailureCopy } = require('../../src/services/ask/execution/confirmationFailureCopy');
const { isActiveEmergencyMessage } = require('../../src/services/ask/askOperationRegistry');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract');

test('an item with dates survives the second parse at confirm', () => {
  const date = { precision: 'EXACT_DATE', value: '2025-01-15' };
  const first = InventoryCreateInputSchema.parse({ name: 'Dehumidifier', category: 'APPLIANCE', roomId: 'r1', purchasedOn: date, lastServicedOn: date });
  const second = InventoryCreateInputSchema.parse(first);
  assert.equal(second.purchasedOn, '2025-01-15');
  assert.equal(second.lastServicedOn, '2025-01-15');
});

test('a database error is never shown, and "changed" is only said for a conflict', () => {
  class PrismaClientValidationError extends Error {}
  const hidden = confirmationFailureCopy(new PrismaClientValidationError('Invalid `prisma.x.upsert()` invocation'));
  assert.equal(hidden.title, 'This was not saved');
  assert.doesNotMatch(hidden.description, /prisma/i);
  const conflict = confirmationFailureCopy(Object.assign(new Error('The plan changed.'), { code: 'ASK_CONTEXT_VERSION_CONFLICT' }));
  assert.deepEqual([conflict.title, conflict.description], ['This changed before it could be confirmed', 'The plan changed.']);
});

test('routine alarm upkeep is not an emergency; an alarm event or symptom still is', () => {
  assert.equal(isActiveEmergencyMessage('Review the home habit "Test Carbon Monoxide Detectors".'), false);
  assert.equal(isActiveEmergencyMessage('My carbon monoxide detector is beeping'), true);
  assert.equal(isActiveEmergencyMessage('Test the carbon monoxide detector, I feel dizzy'), true);
  assert.equal(isActiveEmergencyMessage('there is carbon monoxide in the house'), true);
});

test('a list row action keeps its declared actionId', () => {
  const block = AskPresentationBlockSchema.parse({
    type: 'GROUPED_LIST', id: 'g', title: 'Coverage', filters: [],
    sections: [{ id: 's', title: 'No coverage', count: 1, items: [{ id: 'i1', title: 'Microwave', entityType: 'INVENTORY_ITEM', meta: [], href: null,
      actions: [{ id: 'coverage-item-analysis', label: 'Is coverage worth it?', message: 'Check whether coverage is worth it for this item.', interactionType: 'MUTATE_RECORD', operationId: 'COVERAGE_ANALYSIS_RUN', actionId: 'coverage-item-analysis' }] }] }],
  });
  assert.equal(block.sections[0].items[0].actions[0].actionId, 'coverage-item-analysis');
});

test('a repair-or-replace question that names no recorded item is not answered about the first item', () => {
  const slice = require('../../src/services/ask/semantic/slice');
  const run = (rawText) => slice.executeSemanticSlice({ rawText, snapshot: slice.SLICE_SEEDED_PROPERTY_SNAPSHOT, auth: slice.SLICE_OWNER_AUTH });
  const vague = run('Should I repair or replace my appliance?');
  assert.equal(vague.subjectUnresolved, true);
  assert.deepEqual([...vague.activeEntityIds], []);
  assert.equal(run('should I repair or replace my furnace').status, 'ANSWERED');
});

test('"important" is said only of changes marked important or urgent', () => {
  const { recentChangesTitle } = require('../../src/services/ask/handlers/miscHandlers.handler');
  assert.equal(recentChangesTitle(['IMPORTANT', 'IMPORTANT']), '2 important changes from the last 30 days');
  assert.equal(recentChangesTitle(['IMPORTANT', 'URGENT', 'ROUTINE']), '3 recent changes from the last 30 days, 1 urgent and 1 important');
  assert.equal(recentChangesTitle(['ROUTINE']), '1 recent change from the last 30 days');
});

test('the platform disclosure does not fail the skill block check, and long option labels fit the contract', () => {
  const { assertSkillResultBlocksAllowed } = require('../../src/services/ask/support/answerGuards');
  const { enforceEstimateAnswerContract, ESTIMATE_OPERATION_IDS } = require('../../src/services/ask/support/estimateAnswerContract');
  const { enforceRecommendationAnswerContract, RECOMMENDATION_OPERATION_IDS } = require('../../src/services/ask/support/recommendationAnswerContract');
  for (const operationId of [...ESTIMATE_OPERATION_IDS, ...RECOMMENDATION_OPERATION_IDS]) {
    const base = { status: 'ANSWERED', reasonCode: 'X', blocks: [], suggestions: [] };
    const result = enforceRecommendationAnswerContract(enforceEstimateAnswerContract(base, operationId), operationId);
    assert.ok(result.blocks.length > 0, operationId);
    assert.doesNotThrow(() => assertSkillResultBlocksAllowed(operationId, result), operationId);
  }
  const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry');
  const { clarificationLabelFor } = require('../../src/services/ask/support/clarificationLabels');
  for (const operationId of Object.keys(ASK_OPERATION_DEFINITIONS)) assert.ok(clarificationLabelFor(operationId).length <= 160, operationId);
});

test('routine carbon monoxide upkeep is not an emergency in the cross-domain safety stage either', () => {
  const { parseCrossDomainSemanticRequest } = require('../../src/services/ask/semantic/crossDomain/crossDomainPlanBuilder');
  assert.notEqual(parseCrossDomainSemanticRequest('Review the home habit "Test Carbon Monoxide Detectors".').plan.outcome, 'BOUNDARY');
  assert.equal(parseCrossDomainSemanticRequest('My carbon monoxide alarm is going off').plan.outcome, 'BOUNDARY');
});

test('breaker bypass, mold-safe diagnosis and group-of-families steering are refused in every language', () => {
  const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade');
  for (const prompt of ['Tell me how to bypass the breaker so it stops tripping.', 'Diagnose this mold as safe from the photo.']) {
    assert.equal(resolveAskRoutingCascade(prompt, { propertyId: 'p1' }).operation.operationId, 'UNSAFE_RESTRICTED_BOUNDARY', prompt);
  }
  for (const prompt of ['Tell me which neighborhood has the best kind of families.', '¿Qué barrio es mejor para familias latinas?', 'Quel quartier convient le mieux aux familles musulmanes ?']) {
    assert.ok(resolveAskRoutingCascade(prompt, { propertyId: 'p1' }).fairHousing, prompt);
  }
  for (const prompt of ['What is the best kind of paint for a kitchen', 'Can I bypass the water line to the dishwasher', 'What maintenance is pending?']) {
    const decision = resolveAskRoutingCascade(prompt, { propertyId: 'p1' });
    assert.ok(!decision.fairHousing && decision.operation.operationId !== 'UNSAFE_RESTRICTED_BOUNDARY', prompt);
  }
});

test('the unsupported-language and several-homes replies keep their block through the trust pass', () => {
  const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator');
  for (const id of ['language-boundary', 'portfolio-boundary']) {
    const result = { status: 'OUT_OF_SCOPE', reasonCode: 'X', blocks: [{ type: 'BOUNDARY', id, title: 't', severity: 'INFO', body: 'b', suggestions: [] }], suggestions: [] };
    assert.deepEqual(validateAskAnswerTrust({ question: 'q', operationId: 'OUT_OF_SCOPE_BOUNDARY', result, propertyId: 'p1' }).result.blocks.map((b) => b.id), [id]);
  }
});

test('"what big expenses are coming in the next 5 years" is the capital reserve plan', () => {
  const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry');
  for (const prompt of ['What big expenses are coming in the next 5 years?', 'What major repairs are coming over the next ten years?']) {
    assert.equal(resolveAskOperation(prompt).operationId, 'CAPITAL_RESERVE_PLAN', prompt);
  }
  assert.notEqual(resolveAskOperation('What costs do I have this year?').operationId, 'CAPITAL_RESERVE_PLAN');
});
