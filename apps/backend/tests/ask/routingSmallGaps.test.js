const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { resolveAskOperation, ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { canonicalCapabilityRegistry, matchCapabilityGoal } = require('../../src/productFramework/capabilities/index.ts');

const eligible = Object.values(ASK_OPERATION_DEFINITIONS).map((definition) => definition.operationId).filter((id) => !id.startsWith('BUYER_'));
const route = (message) => resolveAskRoutingCascade(message, { propertyId: 'p1', eligibleOperationIds: eligible });

test('warranty and insurance browser prompts reach their canonical operations', () => {
  const cases = [
    ['How many insurance policies do I have recorded?', 'DATA_POINT_READ'],
    ['When does my policy expire?', 'DATA_POINT_READ'],
    ['Add my State Farm homeowners policy ending 4321, $1,850 per year, expiring June 30, 2027.', 'COVERAGE_COMMAND'],
    ['Change my QA Test Insurance policy expiration to June 30, 2027.', 'COVERAGE_COMMAND'],
    ['Change my insurance premium to free dollars.', 'COVERAGE_COMMAND'],
    ['Delete my QA Test Insurance policy.', 'COVERAGE_COMMAND'],
    ['Delete my QA Test Warranty Co warranty.', 'WARRANTY_UPDATE'],
    ['Keep the QA Test Warranty Co warranty record and archive the conflicting one.', 'WARRANTY_UPDATE'],
    ['Open the recall details and tell me what to do if my appliance has no active warranty.', 'RECALL_REVIEW'],
  ];
  for (const [message, operationId] of cases) assert.equal(resolveAskOperation(message).operationId, operationId, message);
});

// Review follow-ups 6-10 (2026-11-07).
test('writing down work done on an item is neither a new inventory item nor a history lookup', () => {
  for (const message of ['add a repair to my water heater history', 'log a repair on my dishwasher', 'add a service record to my furnace', 'record a repair for my furnace', 'add a repair event']) {
    const id = resolveAskOperation(message).operationId;
    assert.ok(id !== 'INVENTORY_ITEM_CREATE' && id !== 'INVENTORY_LOOKUP', `${message} -> ${id}`);
  }
  assert.equal(resolveAskOperation('add a new water heater').operationId, 'INVENTORY_ITEM_CREATE');
  assert.equal(resolveAskOperation('what repairs has my furnace had').operationId, 'INVENTORY_LOOKUP');
});

test('"how much value does a new roof add" and similar reach the value-growth choices', () => {
  for (const message of ['how much value does a new roof add', 'does a kitchen remodel add value', 'will a new deck add resale value', 'how much value would a pool bring']) {
    const decision = route(message);
    assert.equal(decision.stage, 'CLARIFICATION', message);
    assert.deepEqual(decision.candidates.map((candidate) => candidate.operationId).sort(), ['HOME_UPGRADE_SCENARIOS', 'SELLER_PREP_CHECKLIST'], message);
  }
  assert.notEqual(route('does my warranty add value').stage, 'CLARIFICATION');
});

test('rent amount wording reaches the sell / hold / rent analysis', () => {
  for (const message of ['how much rent can i charge', 'how much could i rent my house for', 'what rent could i charge for my home', 'how much rental income would i make']) {
    assert.equal(resolveAskOperation(message).operationId, 'SELL_HOLD_RENT_ANALYSIS', message);
  }
});

test('a colour question about a room finds Material Specs among the tools', () => {
  const ids = (goal) => matchCapabilityGoal({ registry: canonicalCapabilityRegistry, goal, limit: 3 }).matches.map((match) => match.capabilityId);
  assert.ok(ids('where can i keep my bedroom color').includes('material-specs'));
  assert.ok(ids('a place for wall color and room details').includes('material-specs'));
});

test('the repair-or-replace "item not in your home record" answer offers adding the item, alongside viewing the inventory', () => {
  const { readFileSync } = require('node:fs');
  const { resolve } = require('node:path');
  const source = readFileSync(resolve(__dirname, '../../src/services/ask/handlers/miscHandlers.handler.ts'), 'utf8');
  assert.match(source, /\? \[inventoryShowAllAction\(\), \{ \.\.\.inventoryAddItemAction\(\), label: withArticle \?/);
  assert.match(source, /I don’t have \$\{withArticle\} recorded for your home yet/);
  assert.doesNotMatch(source, /canonical inventory item/);
  const { OPERATION_ACTION_IDS } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  if (OPERATION_ACTION_IDS) assert.ok(OPERATION_ACTION_IDS.REPLACEMENT_GUIDANCE.has('add-inventory-item'));
});

test('the lifecycle sentence is dropped from the repair-or-replace "not in your home record" answer, and tool discovery is a canonical answer', () => {
  const { isLifecycleFramingAnswer } = require('../../src/services/ask/askAudiencePresentation.ts');
  assert.equal(isLifecycleFramingAnswer('REPLACEMENT_GUIDANCE', { status: 'READY_WITH_LIMITATIONS', reasonCode: 'REPAIR_REPLACE_ITEM_NOT_IN_HOME_RECORD', blocks: [] }), false);
  const { matchesCanonicalAnswerBlocks } = require('../../src/services/ask/support/canonicalAnswerBlocks.ts');
  assert.equal(matchesCanonicalAnswerBlocks('CAPABILITY_DISCOVERY', { blocks: [{ type: 'SUMMARY', id: 'capability-discovery-summary' }, { type: 'CAPABILITY_LIST', id: 'capability-matches' }] }), true);
});

test('clarification options for the home-value question are short, and rent "expect" wording reaches the rent analysis', () => {
  const { clarificationLabelFor } = require('../../src/services/ask/support/clarificationLabels.ts');
  for (const id of ['SELLER_PREP_CHECKLIST', 'HOME_UPGRADE_SCENARIOS']) assert.ok(clarificationLabelFor(id).length <= 70, id);
  for (const message of ['how much rent can i expect for my home', 'how much rent would i receive', 'what rent should i expect']) assert.equal(resolveAskOperation(message).operationId, 'SELL_HOLD_RENT_ANALYSIS', message);
});
