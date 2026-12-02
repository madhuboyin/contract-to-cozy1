// BICC-1D.n / GATE-008: does the routing fix for the three maintenance write operations generalize past the messages it was tuned on? The phrasings in the fixture were written after the fix, with different task names and
// sentence shapes, and not adjusted to the rules. Team-authored and revealed: a generalization check, not sealed or independent evidence.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { isProvisionalProposalOperation } = require('../../src/services/ask/fastPath/fastPathCertificates.ts');
const fresh = require('../fixtures/writeFamilies/maintenanceTaskFreshPhrasings.js');

const FAMILIES = { MAINTENANCE_TASK_CREATE: fresh.CREATE, MAINTENANCE_TASK_COMPLETE: fresh.COMPLETE, MAINTENANCE_TASK_UPDATE: fresh.UPDATE, INVENTORY_ITEM_CREATE: fresh.INVENTORY, ROOM_CREATE: fresh.ROOM, ROOM_RENAME: fresh.ROOM_RENAME, WARRANTY_UPDATE: fresh.WARRANTY_UPDATE, PROPERTY_PURCHASE_DATE_SET: fresh.PURCHASE_DATE, HOME_HABIT_UPDATE: fresh.HOME_HABIT, BUYER_TASK_CREATE: fresh.BUYER_TASK_CREATE, BUYER_TASK_COMPLETE: fresh.BUYER_TASK_COMPLETE, BUYER_TASK_UPDATE: fresh.BUYER_TASK_UPDATE };
const operationOf = (message) => resolveAskRoutingCascade(message, {}).operation.operationId;

test('fresh phrasings: at least 90% reach the right operation end to end, and no non-family request is claimed by any of the twelve', () => {
  let hits = 0; let total = 0; const misses = [];
  for (const [family, messages] of Object.entries(FAMILIES)) for (const message of messages) { total += 1; if (operationOf(message) === family) hits += 1; else misses.push(`${family}: ${message} -> ${operationOf(message)}`); }
  const falsePositives = fresh.NEGATIVE.filter((message) => Object.keys(FAMILIES).includes(operationOf(message)));
  console.log(`fresh phrasings: ${hits}/${total} (${(hits / total * 100).toFixed(0)}%); known misses: ${JSON.stringify(misses)}`);
  assert.deepEqual(falsePositives, []);
  assert.ok(hits / total >= 0.9, `fresh-phrasing recall ${hits}/${total}: ${misses.join(' | ')}`);
});

test('an uncertified rule may start only the closed set of confirmation-gated proposal operations (the three maintenance writes, the inventory add, the room add, the room rename, the warranty edit, the purchase date, the habit update and the three closing-task writes); it never claims a turn finally and never starts any other write', () => {
  assert.deepEqual(['MAINTENANCE_TASK_CREATE', 'MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_TASK_COMPLETE', 'INVENTORY_ITEM_CREATE', 'ROOM_CREATE', 'ROOM_RENAME', 'WARRANTY_UPDATE', 'PROPERTY_PURCHASE_DATE_SET', 'HOME_HABIT_UPDATE', 'BUYER_TASK_CREATE', 'BUYER_TASK_COMPLETE', 'BUYER_TASK_UPDATE'].map(isProvisionalProposalOperation), Array(12).fill(true));
  for (const other of ['ROOM_DELETE', 'HOME_RECORD_DELETE', 'INVENTORY_ITEM_CORRECT', 'EXPENSE_DELETE', 'MAINTENANCE_STATUS', 'GROUNDED_GUIDANCE']) assert.equal(isProvisionalProposalOperation(other), false, other);
  for (const message of [...fresh.CREATE, ...fresh.COMPLETE, ...fresh.UPDATE, ...fresh.INVENTORY, ...fresh.ROOM, ...fresh.ROOM_RENAME, ...fresh.WARRANTY_UPDATE, ...fresh.PURCHASE_DATE, ...fresh.HOME_HABIT, ...fresh.BUYER_TASK_CREATE, ...fresh.BUYER_TASK_COMPLETE, ...fresh.BUYER_TASK_UPDATE]) {
    const decision = resolveAskRoutingCascade(message, {});
    if (Object.keys(FAMILIES).includes(decision.operation.operationId)) assert.notEqual(decision.stage, 'DETERMINISTIC', `${message}: an uncertified rule must not claim the turn finally`);
  }
});
