// "Which HVAC system?" is answered by tapping a recorded system, not by typing its exact name (FRD 1.652).
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');

const { prisma } = require('../../src/lib/prisma.ts');
const decisionThreadService = require('../../src/services/decisionPlatform/decisionThreadService.ts');
const handler = require('../../src/services/ask/handlers/hvacDecision.handler.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');

const PROPERTY = '11111111-1111-4111-8111-111111111111';
const SYSTEMS = [{ id: 'item-a', name: 'Upstairs furnace' }, { id: 'item-b', name: 'Basement furnace' }];
const OPERATIONS = ['HVAC_DECISION_START', 'HVAC_DECISION_CONTINUE', 'HVAC_DECISION_SCENARIO', 'HVAC_DECISION_ABANDON', 'HVAC_DECISION_OUTCOME_REPORT', 'HVAC_DECISION_OUTCOME_VIEW', 'HVAC_DECISION_OUTCOME_UNLINK'];

async function withSystems(systems, run, selection = { kind: 'NONE' }) {
  const originalFind = prisma.inventoryItem.findMany; const originalSelect = decisionThreadService.selectHvacDecisionThread;
  const selected = [];
  prisma.inventoryItem.findMany = async () => systems;
  decisionThreadService.selectHvacDecisionThread = async (_property, itemId) => { selected.push(itemId); return selection; };
  try { await run(selected); } finally { prisma.inventoryItem.findMany = originalFind; decisionThreadService.selectHvacDecisionThread = originalSelect; }
}
const shownAs = (operationId, question, result) => validateAskAnswerTrust({
  question, operationId, propertyId: PROPERTY,
  result: attachAskAuthoritativeSourceEvidence({ ...structuredClone(result), parameters: { ...result.parameters, audiencePresentation: { householdRole: 'OWNER' } } }, [completedAskAuthoritativeSourceEvidence(operationId)]),
});
const runOperation = (operationId, message, launchContext) => capabilityInvoke(operationId, { operationId, userId: 'u1', propertyId: PROPERTY, message, executionId: 'x1', launchContext }, { propertyAccess: { role: 'OWNER' } });

test('every HVAC decision command lists the recorded systems, each with a button that asks the same thing about it', async () => {
  await withSystems(SYSTEMS, async (selected) => {
    for (const operationId of OPERATIONS) {
      const message = 'is the $8,500 quote from Acme worth it';
      const result = await runOperation(operationId, message);
      assert.equal(result.status, 'NEEDS_ENTITY', operationId);
      assert.equal(result.reasonCode, operationId === 'HVAC_DECISION_START' ? 'HVAC_DECISION_ITEM_AMBIGUOUS' : 'HVAC_DECISION_ITEM_REQUIRED');
      AskPresentationBlockSchema.parse(result.blocks[0]);
      const { result: shown } = shownAs(operationId, message, result);
      const rows = shown.blocks[0].sections[0].items;
      assert.deepEqual(rows.map((row) => row.title), ['Upstairs furnace', 'Basement furnace'], operationId);
      assert.deepEqual(rows.map((row) => row.actions.map((action) => action.operationId)), [[operationId], [operationId]], `${operationId}: the buttons survive the allowlist`);
      assert.equal(rows[1].actions[0].message, `Basement furnace: ${message}`, 'the amount and vendor already given are kept');
      assert.equal(shown.blocks[0].id, 'hvac-system-selection', 'the app shows this list in place of the typed-answer box; the website hides these buttons under the shared inventory list id');
    }
    assert.deepEqual(selected, [], 'nothing is chosen for the person');
  });
});

test('the picked system is used by its record, even when two systems share a name', async () => {
  await withSystems([{ id: 'item-a', name: 'Furnace' }, { id: 'item-b', name: 'Furnace' }], async (selected) => {
    for (const operationId of ['HVAC_DECISION_CONTINUE', 'HVAC_DECISION_SCENARIO', 'HVAC_DECISION_ABANDON', 'HVAC_DECISION_OUTCOME_VIEW']) {
      selected.length = 0;
      const result = await runOperation(operationId, 'Furnace: what about it', { surface: 'ASK', operationId, entityType: 'INVENTORY_ITEM', entityId: 'item-b' });
      assert.deepEqual(selected, ['item-b'], operationId);
      assert.equal(result.reasonCode, 'HVAC_DECISION_NOT_STARTED');
      assert.ok(result.blocks[0].actions.length > 0, `${operationId}: "nothing started yet" still leads somewhere`);
    }
  });
});

test('a picked system that no longer exists is asked again, never swapped for the only other one', async () => {
  await withSystems([SYSTEMS[0]], async (selected) => {
    const result = await runOperation('HVAC_DECISION_ABANDON', 'stop it', { surface: 'ASK', entityType: 'INVENTORY_ITEM', entityId: 'gone' });
    assert.equal(result.status, 'NEEDS_ENTITY');
    assert.deepEqual(selected, []);
  });
});

test('no recorded system offers adding one', async () => {
  await withSystems([], async () => {
    for (const operationId of OPERATIONS) {
      const result = await runOperation(operationId, 'my hvac decision');
      assert.equal(result.reasonCode, 'HVAC_DECISION_ITEM_REQUIRED');
      const { result: shown } = shownAs(operationId, 'my hvac decision', result);
      assert.deepEqual(shown.blocks[0].actions.map((action) => action.id), ['add-inventory-item'], operationId);
    }
  });
});

test('several open decisions on one system can each be opened', () => {
  const result = handler.hvacDecisionThreadAmbiguousResult('HVAC_DECISION_ABANDON', [{ id: 't1', title: 'Repair or replace: Furnace', lifecycleStatus: 'OPEN' }, { id: 't2', title: 'Repair or replace: Furnace', lifecycleStatus: 'DECIDED' }]);
  const { result: shown } = shownAs('HVAC_DECISION_ABANDON', 'stop my furnace decision', result);
  const rows = shown.blocks[0].sections[0].items;
  assert.deepEqual(rows.map((row) => [row.id, row.entityType, row.actions[0].operationId]), [['t1', 'DECISION_THREAD', 'HVAC_DECISION_CONTINUE'], ['t2', 'DECISION_THREAD', 'HVAC_DECISION_CONTINUE']]);
});

test('homeowner-facing answers no longer carry the internal names', () => {
  const { readFileSync } = require('node:fs'); const { resolve } = require('node:path');
  const read = (file) => readFileSync(resolve(__dirname, '../../src/services/ask', file), 'utf8').split('\n').filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).join('\n');
  const banned = /(?:title|body|label|description|confirmLabel|consentText): [`'"][^\n]*?(?:HVAC Specialist|ecision thread|xecution (?:project|alignment|activity)|guidance journeys|canonical model|governed monitor)/;
  for (const file of ['handlers/hvacDecision.handler.ts', 'handlers/hvacConfirm.handler.ts', 'handlers/projectTracker.handler.ts', 'handlers/miscHandlers.handler.ts', 'askDomainCommandRegistry.ts', 'askNotificationContinuation.service.ts', 'support/renovationCaseOverview.ts']) {
    assert.equal(banned.exec(read(file)), null, file);
  }
});
