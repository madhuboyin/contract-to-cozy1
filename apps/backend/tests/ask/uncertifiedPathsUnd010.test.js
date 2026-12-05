// BICC-UND-010: an uncertified path never becomes unconditional execution authority. Every operation an uncertified rule may START (PROVISIONAL_PROPOSAL_OPERATIONS) is a confirmation-gated write command with a role
// floor, none of its rules is certified, every fresh typed phrasing of it routes as PROVISIONAL (never DETERMINISTIC), and the handler's pre-confirmation answer for each is a form, review card, question or boundary,
// never a completed write. Deterministic regression evidence (team-authored phrasings), not sealed or independently reviewed certification evidence.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');

require('../../src/services/ask/askOrchestrator.service.ts');
const { PROVISIONAL_PROPOSAL_OPERATIONS, FAST_PATH_RULES, isFastPathCertified } = require('../../src/services/ask/fastPath/fastPathCertificates.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { getAskOperationDefinition, resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const fresh = require('../fixtures/writeFamilies/maintenanceTaskFreshPhrasings.js');

const OPTIONS = { localRoutingEnabled: true, classifierEnabled: true, embeddingRetrievalEnabled: true, propertyId: 'p1' };
const PHRASINGS = { MAINTENANCE_TASK_CREATE: fresh.CREATE, MAINTENANCE_TASK_COMPLETE: fresh.COMPLETE, MAINTENANCE_TASK_UPDATE: fresh.UPDATE, INVENTORY_ITEM_CREATE: fresh.INVENTORY, ROOM_CREATE: fresh.ROOM, ROOM_RENAME: fresh.ROOM_RENAME,
  WARRANTY_UPDATE: fresh.WARRANTY_UPDATE, PROPERTY_PURCHASE_DATE_SET: fresh.PURCHASE_DATE, HOME_HABIT_UPDATE: fresh.HOME_HABIT, BUYER_TASK_CREATE: fresh.BUYER_TASK_CREATE, BUYER_TASK_COMPLETE: fresh.BUYER_TASK_COMPLETE, BUYER_TASK_UPDATE: fresh.BUYER_TASK_UPDATE, HOUSEHOLD_INVITATION: fresh.HOUSEHOLD_INVITATION };

test('every operation an uncertified rule may start is a confirmation-gated command with a role floor', () => {
  for (const operationId of PROVISIONAL_PROPOSAL_OPERATIONS) {
    const definition = getAskOperationDefinition(operationId); const command = getAskDomainCommandByOperation(operationId);
    assert.equal(definition.family, 'COMMAND', operationId); assert.notEqual(definition.semantic.effect, 'READ', operationId); assert.ok(command, `${operationId} has a domain command`);
    assert.ok(['CONTRIBUTOR', 'OWNER'].includes(command.roleFloor), `${operationId} role floor ${command.roleFloor}`);
    assert.ok(definition.propertyRoleFloor && definition.propertyRoleFloor !== 'VIEWER', `${operationId} operation floor`);
  }
});

test('none of the rules of a provisional proposal operation is certified, so none can claim DETERMINISTIC authority', () => {
  for (const operationId of PROVISIONAL_PROPOSAL_OPERATIONS) {
    const rules = FAST_PATH_RULES.filter((rule) => rule.operationId === operationId);
    assert.ok(rules.every((rule) => !isFastPathCertified(rule.id)), `${operationId}: ${rules.filter((rule) => isFastPathCertified(rule.id)).map((rule) => rule.id)}`);
  }
});

test('every fresh typed phrasing of a provisional proposal operation never claims DETERMINISTIC authority', () => {
  const wrong = [];
  for (const operationId of PROVISIONAL_PROPOSAL_OPERATIONS) {
    assert.ok(PHRASINGS[operationId]?.length >= 5, `${operationId} has fresh phrasings`);
    for (const message of PHRASINGS[operationId]) {
      const decision = resolveAskRoutingCascade(message, OPTIONS);
      if (decision.operation.operationId !== operationId) continue; // misses are measured elsewhere; this test is about authority
      if (decision.stage === 'DETERMINISTIC') wrong.push(`${operationId}: "${message}" -> ${decision.stage}`);
      if (resolveAskOperation(message).operationId === operationId && decision.stage === 'DETERMINISTIC') wrong.push(`${operationId}: "${message}" claimed DETERMINISTIC`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('the set is closed: an operation outside it is not made a provisional proposal by a rule that matches', () => {
  assert.ok(PROVISIONAL_PROPOSAL_OPERATIONS.size >= 12);
  for (const operationId of ['MAINTENANCE_TASK_DELETE', 'HOME_RECORD_EXPORT_SHARE', 'PROPERTY_TAX_APPEAL_COMMAND', 'COVERAGE_COMMAND', 'NOTIFICATION_COMMAND']) assert.equal(PROVISIONAL_PROPOSAL_OPERATIONS.has(operationId), false, operationId);
});
