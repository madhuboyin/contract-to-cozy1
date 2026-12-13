// Browser run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §2): the bugs fixed in batch 1.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { gateUncertifiedCommandPreview, describeMissingCommandSlot } = require('../../src/services/ask/semantic/containment/commandPreviewAdmission.ts');
const { resolveAskEntityState } = require('../../src/services/ask/askEntityResolution.ts');
const { hvacConditionReadResult } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');

const hvacPreview = () => ({
  status: 'NEEDS_CONFIRMATION',
  parameters: { hvacDecisionStart: { inventoryItemId: 'furnace-1' }, hvacDecisionContextVersion: 'v', confirmationVersion: 1 },
  confirmation: { confirmationId: 'c', version: 1, title: 'Start?', fields: [], editableFields: [] },
  blocks: [{ type: 'SUMMARY', id: 's', title: 'Start?', body: 'b', tone: 'DEFAULT', actions: [] }],
  suggestions: [],
});

test('bug 1: a furnace the handler resolved is not reported missing because the message only mentioned it', () => {
  const entityResolution = resolveAskEntityState({ message: 'replace my furnace', operationId: 'REPLACEMENT_GUIDANCE', propertyId: 'p1' });
  assert.equal(entityResolution.outcome, 'MENTION_ONLY');
  const gated = gateUncertifiedCommandPreview({ operationId: 'REPLACEMENT_GUIDANCE', message: 'replace my furnace', routedDeterministically: true, operationConfirmedByUser: false, entityResolution, result: hvacPreview() });
  assert.equal(gated.verdict.admitted, true);
  assert.equal(gated.result.status, 'NEEDS_CONFIRMATION');
});

test('bug 1: when a slot really is missing, the clarification names it in plain words, never the field name', () => {
  const entityResolution = resolveAskEntityState({ message: 'replace my furnace', operationId: 'REPLACEMENT_GUIDANCE', propertyId: 'p1' });
  const result = { ...hvacPreview(), parameters: { confirmationVersion: 1 } };
  const gated = gateUncertifiedCommandPreview({ operationId: 'REPLACEMENT_GUIDANCE', message: 'replace my furnace', routedDeterministically: true, operationConfirmedByUser: false, entityResolution, result: { ...result, parameters: { ...result.parameters, hvacDecisionStart: {} } } });
  assert.equal(gated.verdict.admitted, false);
  const text = JSON.stringify(gated.result.blocks);
  assert.doesNotMatch(text, /inventory_itemId|inventoryItemId|Needed details/);
  assert.match(text, /which recorded item you mean/);
  assert.equal(describeMissingCommandSlot('maintenance_taskId'), 'which task you mean');
  assert.equal(describeMissingCommandSlot('somethingElse'), 'a few more details');
});

test('bug 1: an HVAC condition question is a read of the recorded age and condition, with the decision offered as a next step', () => {
  const r = hvacConditionReadResult({ id: 'f1', name: 'Furnace', condition: 'GOOD', installedOn: new Date('2012-01-01T12:00:00Z'), purchasedOn: new Date('2015-06-01T12:00:00Z') }, true, new Date('2026-12-13T12:00:00Z'));
  assert.equal(r.status, 'ANSWERED');
  assert.equal(r.confirmation, undefined);
  assert.match(r.blocks[0].body, /about 11 years old \(bought 2015\), recorded condition good/);
  assert.equal(r.blocks[0].actions[0].operationId, 'REPLACEMENT_GUIDANCE');
  assert.equal(hvacConditionReadResult({ id: 'f1', name: 'Furnace', condition: null, installedOn: null, purchasedOn: null }, false).blocks[0].actions.length, 0);
});

test('bug 2: "change my reserve fund contribution" answers with choices that pass the response block schema', async () => {
  const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
  const access = require('../../src/services/propertyAccess.service.ts');
  access.resolvePropertyAccess = async () => ({ propertyId: 'p1', userId: 'u1', role: 'OWNER', isOwner: true });
  require('../../src/services/ask/askOrchestrator.service.ts');
  const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
  const r = await capabilityInvoke('RESERVE_FUND_COMMAND', { userId: 'u1', propertyId: 'p1', message: 'change my reserve fund contribution', launchContext: null, executionId: 'e1' });
  assert.equal(r.reasonCode, 'RESERVE_FUND_ACTION_CHOICE');
  for (const block of r.blocks) assert.equal(AskPresentationBlockSchema.safeParse(block).success, true, block.id);
  assert.equal(r.blocks.flatMap((b) => b.actions).length, 4);
});

test('bug 4: a water heater or roof recorded under a broad inventory category plans on its own timeline category', () => {
  const { mapInventoryCategory } = require('../../src/services/homeCapitalTimeline.service.ts');
  assert.equal(mapInventoryCategory('PLUMBING', { name: 'Water Heater' }), 'WATER_HEATER');
  assert.equal(mapInventoryCategory('APPLIANCE', { name: 'Tankless unit', assetType: 'WATER_HEATER' }), 'WATER_HEATER');
  assert.equal(mapInventoryCategory('ROOF_EXTERIOR', { name: 'Roof' }), 'ROOF');
  assert.equal(mapInventoryCategory('ROOF_EXTERIOR', { name: 'Siding' }), 'EXTERIOR');
  assert.equal(mapInventoryCategory('PLUMBING', { name: 'Main shutoff valve' }), 'PLUMBING');
  assert.equal(mapInventoryCategory('HVAC'), 'HVAC');
});

test('bug 6: a general-guidance article needs more than one shared word with the question', () => {
  const { isRelevantGuidanceOverlap } = require('../../src/services/groundedAsk.service.ts');
  assert.equal(isRelevantGuidanceOverlap(1, 2), false, '"mortgage underwriting" vs a property-value article sharing "mortgage"');
  assert.equal(isRelevantGuidanceOverlap(2, 2), true);
  assert.equal(isRelevantGuidanceOverlap(1, 1), true);
  assert.equal(isRelevantGuidanceOverlap(2, 5), false);
  assert.equal(isRelevantGuidanceOverlap(3, 5), true);
});

test('bug 7: a new task is titled by what to do, not by the command words', () => {
  const { extractMaintenanceTaskTitle } = require('../../src/services/ask/askMaintenanceTaskInput.ts');
  assert.equal(extractMaintenanceTaskTitle('put dryer vent cleaning on my list'), 'Dryer vent cleaning');
  assert.equal(extractMaintenanceTaskTitle('new maintenance task replace water filter'), 'Replace water filter');
  assert.equal(extractMaintenanceTaskTitle('add gutter cleaning to my tasks'), 'Gutter cleaning');
  assert.equal(extractMaintenanceTaskTitle('new task: test sump pump'), 'Test sump pump');
});

test('bug 8: a command whose only target is a pronoun is recognised, so the reply says there is nothing to act on', () => {
  const { isUntargetedCommand } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');
  for (const message of ['accept this action', 'postpone it until next month', 'snooze that task for a week', 'approve it', 'dismiss that']) assert.equal(isUntargetedCommand(message), true, message);
  for (const message of ['snooze the gutter task for a week', 'what is it', 'postpone the chimney sweep', 'is that covered']) assert.equal(isUntargetedCommand(message), false, message);
});

test('bug 1: the HVAC condition read passes the answer-trust validator as production presents it', () => {
  const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
  const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  const { applyAskAudiencePresentation } = require('../../src/services/ask/askAudiencePresentation.ts');
  const raw = hvacConditionReadResult({ id: 'f1', name: 'Furnace', condition: 'GOOD', installedOn: null, purchasedOn: new Date('2015-06-01') }, true);
  const presented = applyAskAudiencePresentation({ result: raw, householdRole: 'OWNER', journeyContext: null, propertyId: 'p', lifecycleFramingEnabled: false });
  const result = attachAskAuthoritativeSourceEvidence(presented, [completedAskAuthoritativeSourceEvidence('REPLACEMENT_GUIDANCE')]);
  const r = validateAskAnswerTrust({ question: 'how is my furnace doing', operationId: 'REPLACEMENT_GUIDANCE', result, propertyId: 'p' });
  assert.equal(r.result.parameters.answerTrust.outcome, 'PASS');
  assert.equal(r.result.blocks[0].actions.length, 1);
});
