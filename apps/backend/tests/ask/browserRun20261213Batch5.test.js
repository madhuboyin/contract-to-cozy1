// Browser run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §7): Phase 4 follow-ups, topic-switch guards, stemming, unrecorded items.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register/transpile-only');
const { prisma } = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { conversationalFilterAsOnlyShow } = require('../../src/services/ask/askFollowUpContext.ts');
const { validateAskSemanticAnswerRelevance } = require('../../src/services/ask/askSemanticAnswerValidator.ts');
const { replacementGuidanceResult } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');

const route = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation?.operationId;

test('follow-ups: the narrowing is rewritten for the prior list, and a continued list is not re-scored as a routing guess', () => {
  assert.equal(conversationalFilterAsOnlyShow('And the completed ones?', 'MAINTENANCE_STATUS'), 'Only show the completed ones');
  assert.equal(conversationalFilterAsOnlyShow('And the completed ones?', 'WORK_OVERVIEW'), 'Only show the completed ones');
  assert.equal(conversationalFilterAsOnlyShow('Which ones are high priority?', 'HOME_ACTIONS'), 'Only show the urgent ones');
  // The cause of the live refusal: scored as a guess, a correct continued list fails the relevance check.
  const list = { status: 'ANSWERED', reasonCode: 'X', blocks: [{ type: 'SUMMARY', id: 's', title: '2 completed work items', body: 'Roof repair and fence fix are done.', tone: 'DEFAULT', actions: [] }], suggestions: [] };
  assert.equal(validateAskSemanticAnswerRelevance({ question: 'Only show the completed ones', operationId: 'WORK_OVERVIEW', result: list }).outcome, 'FAIL');
  // So the execution treats a read-only filter continuation as chosen by the conversation, and only for the relevance check.
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  assert.match(source, /const continuedFromPriorAnswer = shouldForceOperation && !declaredItemActionOperationId && \(followUp\.isFilterRefinement \|\| Boolean\(followUp\.continuesPriorEntity\)\)/);
  assert.match(source, /isReadOnlyOperation\(forcedOperationId as AskOperationId\)/);
  assert.match(source, /routedDeterministically: routingDecision\.stage === 'DETERMINISTIC' \|\| continuedFromPriorAnswer, operationConfirmedByUser/);
  assert.doesNotMatch(source, /Boolean\(declaredItemActionOperationId\) \|\| continuedFromPriorAnswer/, 'the command-preview gate is unchanged');
});

test('topic switches: overdue taxes leave the maintenance list, "how about in the budget" is the budget, plain overdue stays', () => {
  assert.notEqual(route('What about the overdue taxes on my property?'), 'MAINTENANCE_STATUS');
  assert.equal(route('What about the overdue taxes on my property?'), 'DATA_POINT_READ');
  assert.equal(route('How about in the budget?'), 'MAINTENANCE_BUDGET_FORECAST');
  assert.equal(route('what is overdue'), 'MAINTENANCE_STATUS');
});

test('stemming: "replacing my furnace" reaches the same place as "replace my furnace"', () => {
  assert.equal(route('replacing my furnace'), route('replace my furnace'));
  assert.equal(route('thinking about replacing my dishwasher'), 'REPLACEMENT_GUIDANCE');
});

test('an item the home does not have is named back: "I don’t have a dehumidifier recorded"', async () => {
  propertyAccess.resolvePropertyAccess = async () => ({ propertyId: 'p1', userId: 'u1', role: 'OWNER', isOwner: true });
  const items = [{ id: 'i1', name: 'Water Heater', category: 'WATER_HEATER', assetType: null, brand: null, model: null, condition: 'GOOD', installedOn: null, purchasedOn: null, expectedExpiryDate: null }];
  prisma.inventoryItem = { findMany: async () => items, findFirst: async () => null };
  const result = await replacementGuidanceResult('u1', 'p1', 'Should I replace my dehumidifier?', null, 'e1', undefined, { pure: true });
  assert.equal(result.reasonCode, 'REPAIR_REPLACE_ITEM_NOT_IN_HOME_RECORD');
  assert.equal(result.blocks[0].title, 'I don’t have a dehumidifier recorded for your home yet');
});
