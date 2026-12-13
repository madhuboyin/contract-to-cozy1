// Browser run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §5): command families that never reached a preview, and pickers that
// asked for ids, exact titles, or records the home does not have.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { hvacPreferenceSaveDetailsResult } = require('../../src/services/ask/handlers/hvacDecision.handler.ts');
const { parseRepairReplaceApproachFromMessage, parseOwnershipHorizonFromMessage } = require('../../src/services/decisionPlatform/decisionPreferenceService.ts');
const { typedPropertyBriefPurpose } = require('../../src/services/ask/handlers/propertyBriefCommands.handler.ts');
const { namedEntityMatch } = require('../../src/services/ask/support/domainHelpers.ts');
const { pickTypedClaim } = require('../../src/services/ask/handlers/claimActivity.handler.ts');
const { maintenanceCompletionMatch, maintenanceUpdateSubject } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { parseRefinanceScenarioEdit } = require('../../src/services/ask/handlers/refinance.handler.ts');
const { guidanceItemByWord, guidanceScopeBlock } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');

const route = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true, classifierEnabled: true, embeddingRetrievalEnabled: true, propertyId: 'p' });

test('typed commands from the run reach their command, not a dead end or the opposite command', () => {
  const expected = {
    'remember that i prefer a heat pump': 'HVAC_PREFERENCE_SAVE',
    'note that i want a quiet furnace': 'HVAC_PREFERENCE_SAVE',
    'store my hvac priorities': 'HVAC_PREFERENCE_SAVE',
    'set my hvac decision preference': 'HVAC_PREFERENCE_SAVE',
    'forget my hvac plan': 'HVAC_PREFERENCE_FORGET',
    'prepare a property brief': 'PROPERTY_BRIEF_COMMAND',
    'make a brief for my insurer': 'PROPERTY_BRIEF_COMMAND',
    'revoke the shared brief': 'PROPERTY_BRIEFS_LIST',
    'republish my brief': 'PROPERTY_BRIEFS_LIST',
    'skip the paint item on my seller checklist': 'SELLER_PREP_ITEM_DECISION',
    'waive the landscaping item for sale prep': 'SELLER_PREP_ITEM_DECISION',
    'mark the repair item not worth doing before sale': 'SELLER_PREP_ITEM_DECISION',
    'checklist for my water damage claim': 'CLAIM_CHECKLIST_VIEW',
    'claim to do list': 'CLAIM_CHECKLIST_VIEW',
    'what steps remain for my insurance claim': 'CLAIM_CHECKLIST_VIEW',
    'create a refinance what if at 5.5 percent': 'REFINANCE_ANALYSIS',
    'save a loan estimate': 'REFINANCE_COMMAND',
    'record my loan estimate': 'REFINANCE_COMMAND',
  };
  for (const [message, operationId] of Object.entries(expected)) {
    const decision = route(message);
    assert.equal(decision.stage, 'DETERMINISTIC', message);
    assert.equal(decision.operation.operationId, operationId, message);
  }
  assert.equal(route('compare my purchase loan estimates').operation.operationId, 'BUYER_LOAN_ESTIMATES');
  assert.equal(route('show my claims').operation.operationId, 'INCIDENT_CLAIM_STATUS');
  assert.equal(route('give me a brief summary of my home').operation.operationId, 'PROPERTY_SUMMARY');
});

test('HVAC preference save: an unsupported preference is named, nothing is saved, and the two supported kinds are listed', () => {
  const heatPump = hvacPreferenceSaveDetailsResult('remember that i prefer a heat pump');
  assert.equal(heatPump.reasonCode, 'HVAC_PREFERENCE_SAVE_UNSUPPORTED_PREFERENCE');
  assert.equal(heatPump.blocks[0].title, 'I can’t save that preference yet');
  assert.match(heatPump.blocks[0].body, /heat pump isn’t one of them yet, so nothing was saved/);
  assert.match(hvacPreferenceSaveDetailsResult('i care most about low cost for hvac').blocks[0].title, /Upfront cost, or cost over time\?/);
  assert.equal(parseRepairReplaceApproachFromMessage('I care most about the lowest upfront cost for my furnace', { routedAsSaveCommand: true }).approach, 'MINIMIZE_UPFRONT_COST');
  assert.equal(parseRepairReplaceApproachFromMessage('I care most about the lowest upfront cost for my furnace'), null, 'other callers still need a save verb');
  assert.equal(parseOwnershipHorizonFromMessage('we plan to sell in 2 years', { routedAsSaveCommand: true }).horizonMonths, 24);
});

test('property brief: a typed prepare names the purpose it was asked for', () => {
  assert.equal(typedPropertyBriefPurpose('make a brief for my insurer'), 'INSURER_CLAIM_SUPPORT');
  assert.equal(typedPropertyBriefPurpose('prepare a brief for my contractor'), 'CONTRACTOR_SERVICE_PROFESSIONAL');
  assert.equal(typedPropertyBriefPurpose('create a home brief to send to my agent'), 'LISTING_AGENT');
  assert.equal(typedPropertyBriefPurpose('prepare a property brief'), null);
});

test('named items: "the paint item" picks the one item about paint; an ambiguous name picks none', () => {
  const items = [{ id: 'item-0001', title: 'Touch up interior paint' }, { id: 'item-0002', title: 'Stage the living room' }, { id: 'item-0003', title: 'Repair the fence' }, { id: 'item-0004', title: 'Repair loose railing' }];
  assert.equal(namedEntityMatch(items, 'skip the paint item on my seller checklist').id, 'item-0001');
  assert.equal(namedEntityMatch(items, 'i want to pursue the staging item').id, 'item-0002');
  assert.equal(namedEntityMatch(items, 'mark the repair item not worth doing before sale'), null);
});

test('claim checklist: a typed request picks the claim it names, or the only open claim', () => {
  const claims = [{ id: 'claim-w', title: 'Kitchen leak', type: 'WATER_DAMAGE', status: 'DRAFT' }, { id: 'claim-s', title: 'Hail on roof', type: 'STORM_WIND_HAIL', status: 'SUBMITTED' }, { id: 'claim-old', title: 'Old', type: 'THEFT_VANDALISM', status: 'CLOSED' }];
  assert.equal(pickTypedClaim(claims, 'checklist for my water damage claim').claim.id, 'claim-w');
  assert.equal(pickTypedClaim(claims, 'what steps remain for my hail claim').claim.id, 'claim-s');
  assert.equal(pickTypedClaim(claims, 'claim to do list').claim, null);
  assert.equal(pickTypedClaim(claims, 'claim to do list').candidates.length, 2, 'closed claims are not offered while open ones exist');
  assert.equal(pickTypedClaim([claims[0]], 'claim to do list').claim.id, 'claim-w');
});

test('maintenance: one task sharing a word with the request is that task; dates are not task words', () => {
  const tasks = ['Have chimney inspected and swept', 'Replace furnace filters monthly', 'Clean gutters', 'Inspect roof for damage'].map((title, i) => ({ id: `t${i}`, title }));
  assert.equal(maintenanceCompletionMatch(maintenanceUpdateSubject('reschedule the chimney sweep to may'), tasks).title, 'Have chimney inspected and swept');
  assert.equal(maintenanceCompletionMatch('mark the filter change as done', tasks).title, 'Replace furnace filters monthly');
  assert.equal(maintenanceCompletionMatch(maintenanceUpdateSubject('reschedule it to may'), tasks), null);
});

test('refinance what-if reads "percent" as a rate', () => {
  assert.equal(parseRefinanceScenarioEdit('create a refinance what if at 5.5 percent').targetRatePct, 5.5);
  assert.equal(parseRefinanceScenarioEdit('create a refinance scenario'), null);
});

test('guided plan: a word from a recorded item names it; an unrecorded one is said plainly', () => {
  const inventory = [{ id: 'r', name: 'Asphalt shingle roof' }, { id: 'f', name: 'Main furnace' }];
  assert.equal(guidanceItemByWord(inventory, 'start a guided plan for fixing my leaky roof').id, 'r');
  assert.equal(guidanceItemByWord([{ id: 'f', name: 'Main furnace' }], 'start a guided plan for fixing my leaky roof'), undefined);
  assert.equal(guidanceScopeBlock('start a guided plan for fixing my leaky roof').title, 'Your roof isn’t a recorded item yet');
});
