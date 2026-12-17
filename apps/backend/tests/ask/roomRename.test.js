const test = require('node:test');
const { readAskOrchestratorSources } = require('../helpers/askOrchestratorSources.js');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

require('ts-node/register');

// ASK_COZY_INLINE_WORKSPACE_FRD Phase 3 write slice 4: ROOM_RENAME.

const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');

const source = readAskOrchestratorSources();
const routeOf = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation.operationId;

function body(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start > 0, `${startMarker} not found`);
  return source.slice(start, source.indexOf(endMarker, start));
}

test('declared item-action message and natural phrasing route to ROOM_RENAME', () => {
  for (const message of ['Rename this room.', 'Can you rename the spare room to office', 'The room name is wrong, please fix the name of the guest room', 'Change the type of this room.', 'Change the floor level of this room.', 'Correct the room type of the office', 'Change the floor level of the guest room']) {
    assert.equal(routeOf(message), 'ROOM_RENAME', message);
  }
});

test('neighbouring intents are not captured', () => {
  assert.notEqual(routeOf('Correct the install date of this inventory item.'), 'ROOM_RENAME');
  assert.notEqual(routeOf('Correct the title of this timeline event.'), 'ROOM_RENAME');
  assert.notEqual(routeOf('Show my rooms'), 'ROOM_RENAME');
});

test('registered as a contributor-floor confirmed command', () => {
  assert.equal(ASK_OPERATION_DEFINITIONS.ROOM_RENAME.propertyRoleFloor, 'CONTRIBUTOR');
  assert.equal(getAskDomainCommandByOperation('ROOM_RENAME').roleFloor, 'CONTRIBUTOR');
});

test('propose never writes; confirm writes a patch narrowed to the one field being corrected and repeats the controller stale-analysis markers', () => {
  const propose = body('async function roomRenameResult(', "registerCapabilityHandler('room.rename'");
  assert.doesNotMatch(propose, /updateRoom\(/);
  assert.match(propose, /NEEDS_CONFIRMATION/);
  const confirm = body('async function confirmRoomRename(', "registerConfirmCapabilityHandler('room.rename'");
  assert.match(confirm, /inventoryService\.updateRoom\(execution\.propertyId!, room\.id, patch\)/);
  assert.match(confirm, /const patch = field === 'floorLevel' \? \{ floorLevel: Number\(proposed\) \} : field === 'type' \? \{ type: proposed \} : \{ name: proposed \};/);
  for (const marker of ['markCoverageAnalysisStale', 'markRiskPremiumOptimizerStale', 'markDoNothingRunsStale']) assert.match(confirm, new RegExp(marker));
  assert.match(confirm, /roomContextVersion\(room\)/);
  assert.match(confirm, /alreadyApplied/);
  assert.match(confirm, /ROOM_ALREADY_EXISTS/);
  assert.match(confirm, /reconcileAskExecutionSideEffects/);
});

test('name uniqueness is checked in propose-edit and confirm; rename action is contributor-and-up on the rooms producer', () => {
  assert.match(body('async function roomRenameNameError(', 'function roomRenameItemActions('), /findRoomNameClash\(propertyId, name, roomId\)/);
  assert.match(body('async function editRoomRenameConfirmation(', 'const EDIT_CONFIRMATION_HANDLERS'), /roomCorrectionValueError\(/);
  assert.match(body('async function roomCorrectionValueError(', 'function roomCorrectionNormalized('), /roomRenameNameError\(/, 'the name field still uses the uniqueness check');
  assert.match(body('function roomRenameItemActions(', 'function roomRenameConfirmation('), /if \(!canManage\) return undefined;/);
  // The rooms producer: a contributor or owner gets the add-item action (declared on its own, review 2026-12-16) and the corrections; a viewer gets none.
  assert.match(source, /actions: canManageRooms \? \[inventoryAddItemToRoomRowAction\([^)]*\), \.\.\.\(roomRenameItemActions\(true\) \?\? \[\]\)\] : \[\]/);
  assert.match(source, /const canManageRooms = access\.role !== HouseholdRole\.VIEWER;/);
  assert.match(source, /ROOM_RENAME: editRoomRenameConfirmation/);
});
