const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { restateFollowUpAboutPriorAnswer } = require('../../src/services/ask/askFollowUpContext.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const route = (message) => resolveAskRoutingCascade(message, { propertyId: 'p1' }).operation.operationId;

test('"Which of those have warranties?" after the inventory restates to a question the router reads', () => {
  const restated = restateFollowUpAboutPriorAnswer('Which of those have warranties?', 'INVENTORY_LOOKUP');
  assert.equal(restated, 'Which of my appliances have warranties?');
  assert.equal(route(restated), 'INVENTORY_LOOKUP');
  assert.equal(restateFollowUpAboutPriorAnswer('Which of those have warranties?', 'MAINTENANCE_STATUS'), null);
});

test('"What assumptions did you use?" names the answer it follows', () => {
  const restated = restateFollowUpAboutPriorAnswer('What assumptions did you use?', 'OWNERSHIP_COSTS');
  assert.equal(restated, 'What assumptions did you use for the ownership costs?');
  assert.equal(route(restated), 'OWNERSHIP_COSTS');
  assert.equal(restateFollowUpAboutPriorAnswer('What assumptions did you use?', 'WARRANTY_LOOKUP'), null);
  assert.equal(restateFollowUpAboutPriorAnswer('What is the weather?', 'OWNERSHIP_COSTS'), null);
});

test('the follow-up reader looks at the previous answer for these questions (it returned early for them before)', () => {
  const { isQuestionAboutPriorAnswer } = require('../../src/services/ask/askFollowUpContext.ts');
  assert.equal(isQuestionAboutPriorAnswer('Which of those have warranties?'), true);
  assert.equal(isQuestionAboutPriorAnswer('What assumptions did you use?'), true);
  assert.equal(isQuestionAboutPriorAnswer('Show my claims.'), false);
});
