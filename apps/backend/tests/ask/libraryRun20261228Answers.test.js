// Browser run 2026-12-28 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-28.md), batch 2: answers that contradicted the home record.
const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const conflict = require('../../src/services/coverageConflict.service.ts');
const { homeDeadlineMonitorResult } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');
const { chooseFundingItems, selectFundingItems, spokenFundingTerm } = require('../../src/services/ask/support/itemFundingWording.ts');

const prisma = prismaModule.default ?? prismaModule.prisma ?? prismaModule;
const days = (n) => new Date(Date.now() + n * 86_400_000);
const original = { assert: conflict.assertCoverageConflictFree, policy: prisma.insurancePolicy, warranty: prisma.warranty };
test.afterEach(() => {
  conflict.assertCoverageConflictFree = original.assert;
  prisma.insurancePolicy = original.policy; prisma.warranty = original.warranty;
});

test('PM-17: "Monitor my home deadlines" reads policies and warranties and monitors whichever expires first', async () => {
  conflict.assertCoverageConflictFree = async () => undefined;
  const policy = { id: 'pol', expiryDate: days(184), carrierName: 'State Farm', coverageType: 'Homeowner', updatedAt: new Date() };
  const warranty = { id: 'war', expiryDate: days(34), providerName: 'Owens Corning', category: 'ROOFING', updatedAt: new Date() };
  prisma.insurancePolicy = { findFirst: async () => policy, findMany: async () => [] };
  prisma.warranty = { findFirst: async () => warranty, findMany: async () => [] };
  const both = await homeDeadlineMonitorResult('u1', 'prop1', 'Monitor my home deadlines.');
  assert.equal(both.status, 'NEEDS_CONFIRMATION');
  assert.equal(both.parameters.homeDeadlineMonitor.sourceId, 'war');

  prisma.warranty = { findFirst: async () => null, findMany: async () => [] };
  const onlyPolicy = await homeDeadlineMonitorResult('u1', 'prop1', 'Monitor my home deadlines.');
  assert.equal(onlyPolicy.parameters.homeDeadlineMonitor.sourceId, 'pol');
  assert.equal(onlyPolicy.parameters.homeDeadlineMonitor.sourceType, 'INSURANCE_POLICY');
});

test('SC-11/12/13: a singular "my furnace" over two recorded furnaces asks which one; a qualifier or "HVAC" does not', () => {
  const items = [{ name: 'HVAC Furnace', category: 'HVAC' }, { name: 'Basement furnace', category: 'HVAC' }, { name: 'Central AC', category: 'HVAC' }, { name: 'Roof', category: 'ROOF' }];
  const choose = (message) => chooseFundingItems(message, selectFundingItems(message, items));
  const furnace = choose('Set a funding goal for replacing my furnace.');
  assert.equal(furnace.ambiguous, true);
  assert.deepEqual(furnace.items.map((item) => item.name), ['HVAC Furnace', 'Basement furnace']);
  assert.equal(spokenFundingTerm('Show the reserve allocation for my furnace.'), 'furnace');
  assert.deepEqual(choose('What is the replacement cost recorded for my basement furnace?'), { items: [items[1]], ambiguous: false });
  assert.equal(choose('How much to replace my HVAC?').ambiguous, false);
  assert.equal(choose('How much would it cost to replace both of my furnace units?').ambiguous, false);
  assert.equal(choose('How much does a new roof cost').items.length, 1);
});

test('RI-36.2: a typed reply to "What different name would you like?" is the new name, not glued onto the old one', () => {
  const { roomRenameRequestFromMessage } = require('../../src/services/ask/support/roomRenameSeed.ts');
  assert.deepEqual(roomRenameRequestFromMessage('Rename Nursery to kitchen.\nClarification: Kitchen'), { subject: 'Rename Nursery', newName: 'Kitchen' });
  assert.deepEqual(roomRenameRequestFromMessage('Rename Nursery to kitchen.\nClarification: playroom'), { subject: 'Rename Nursery', newName: 'Playroom' });
  // A reply to "Which room?" names the room; it is not a new name.
  assert.equal(roomRenameRequestFromMessage('Rename the nursery\nClarification: Craft room').newName, null);
});

test('IP-24: a premium or deductible that is not a number is named back', () => {
  const { unreadableInsuranceAmount } = require('../../src/services/ask/support/insurancePolicyCommand.ts');
  assert.deepEqual(unreadableInsuranceAmount('Change my insurance premium to free dollars.'), { label: 'premium', text: 'free dollars' });
  assert.deepEqual(unreadableInsuranceAmount('Update my deductible to two thousand'), { label: 'deductible', text: 'two thousand' });
  assert.equal(unreadableInsuranceAmount('Change my premium to $2,100'), null);
  assert.equal(unreadableInsuranceAmount('Change my State Farm policy'), null);
});

test('WA-11: an edit request naming a provider the home has no warranty from is recognised', () => {
  const { warrantyProviderFocus } = require('../../src/services/ask/handlers/warranties.handler.ts');
  const providers = ['Owens Corning', 'Acme Home Warranty'];
  assert.equal(warrantyProviderFocus('Change the Carrier warranty expiration date to March 15, 2036.', providers).unmatched, 'Carrier');
  assert.deepEqual(warrantyProviderFocus('Change my Acme warranty end date', providers).named, ['Acme Home Warranty']);
  assert.equal(warrantyProviderFocus('Edit my roof warranty', providers).unmatched, null);
});

test('CP-05: the home summary never says nothing is urgent while maintenance is overdue', () => {
  const { propertyOverviewStatusObservation } = require('../../src/services/ask/handlers/propertySummary.handler.ts');
  assert.match(propertyOverviewStatusObservation(3, 21), /^21 maintenance tasks are overdue\./);
  assert.doesNotMatch(propertyOverviewStatusObservation(0, 1), /nothing in the current record suggests an urgent issue/i);
  assert.equal(propertyOverviewStatusObservation(0, 0), 'Nothing in the current record suggests an urgent issue.');
});

test('CP-02: "and estimate what it may cost" is its own part, so the declined-composition note can name it', () => {
  const { splitQuestionClauses } = require('../../src/services/ask/support/alsoAnswer.ts');
  assert.deepEqual(splitQuestionClauses('Show overdue maintenance and estimate what it may cost.'), ['Show overdue maintenance', 'estimate what it may cost']);
});

// ---- Round 3: the items left open after batch 2 ----------------------------------------------------------------------------

test('CD-09: a utility price what-if is sized against recorded utilities, with its assumptions, or says none are recorded', () => {
  const { utilityPriceChange, utilityPriceWhatIfAnswer } = require('../../src/services/ask/handlers/savingsOwnership.handler.ts');
  assert.deepEqual(utilityPriceChange('What if electricity prices increase by 15%?'), { percent: 15, fuel: 'electricity' });
  assert.deepEqual(utilityPriceChange('What if my utility bills go up 10 percent?'), { percent: 10, fuel: 'utility' });
  assert.equal(utilityPriceChange('What are my utility costs?'), null);
  const answer = utilityPriceWhatIfAnswer({ percent: 15, fuel: 'electricity' }, { label: 'Utilities', amountCents: 360000, amountKind: 'CONFIRMED' });
  assert.match(answer.blocks[0].title, /15% rise in electricity prices would add about \$540 a year/);
  assert.ok(answer.blocks[0].bullets.some((bullet) => /same amount/.test(bullet.body)));
  assert.ok(answer.blocks[0].bullets.some((bullet) => /not split by electricity/.test(bullet.body)));
  const none = utilityPriceWhatIfAnswer({ percent: 15, fuel: 'electricity' }, null);
  assert.equal(none.reasonCode, 'UTILITY_PRICE_WHAT_IF_NO_UTILITIES');
});

test('FU-05.2: the ownership-cost assumptions answer lists each category by its source', () => {
  const { ownershipAssumptionsAnswer, OWNERSHIP_ASSUMPTIONS_QUESTION } = require('../../src/services/ask/handlers/savingsOwnership.handler.ts');
  assert.ok(OWNERSHIP_ASSUMPTIONS_QUESTION.test('What assumptions did you use for the ownership costs?'));
  const result = ownershipAssumptionsAnswer([
    { category: 'PROPERTY_TAX', label: 'Property tax', amountCents: 900000, amountKind: 'CONFIRMED' },
    { category: 'UTILITIES', label: 'Utilities', amountCents: 300000, amountKind: 'ESTIMATED' },
    { category: 'HOA', label: 'HOA', amountCents: null, amountKind: 'MISSING' },
  ], 1200000);
  assert.equal(result.reasonCode, 'OWNERSHIP_COST_ASSUMPTIONS');
  assert.match(result.blocks[0].body, /1 is an estimate/);
  assert.deepEqual(result.blocks[1].sections.map((section) => section.title), ['From your records', 'Estimated', 'Missing — not counted']);
});

test('BD-17: accessibility is said to be unrecorded, with the entry-level rooms that are recorded', () => {
  const { homeAccessibilityAnswer } = require('../../src/services/ask/handlers/propertySummary.handler.ts');
  const result = homeAccessibilityAnswer([
    { name: 'Basement', type: 'BASEMENT', floorLevel: -1 }, { name: 'Kitchen', type: 'KITCHEN', floorLevel: 1 }, { name: 'Half bath', type: 'BATHROOM', floorLevel: 1 }, { name: 'Primary', type: 'BEDROOM', floorLevel: 2 },
  ]);
  assert.equal(result.blocks[0].title, 'Wheelchair accessibility isn’t recorded for this home');
  assert.deepEqual(result.blocks[0].bullets.map((bullet) => bullet.body), ['Kitchen, Half bath', 'None recorded', 'Yes']);
  assert.equal(homeAccessibilityAnswer([]).blocks[0].bullets, undefined);
});

test('SU-76: an earlier version is the record version before the current one; a document without versions says so', async () => {
  const prismaModule = require('../../src/lib/prisma.ts');
  const db = prismaModule.default ?? prismaModule.prisma ?? prismaModule;
  const { documentVersionResult } = require('../../src/services/ask/handlers/documents.handler.ts');
  const legacy = await documentVersionResult([{ id: 'd1', title: 'furnace_manual', source: 'LEGACY_DOCUMENT' }], { word: 'manual', qualifier: 'furnace' }, true);
  assert.equal(legacy.reasonCode, 'DOCUMENT_VERSION_HISTORY_UNSUPPORTED');
  const original = db.propertyRecord;
  db.propertyRecord = { findMany: async () => [{ id: 'r1', title: 'Furnace manual', currentVersionId: 'v2', versions: [
    { id: 'v2', versionNumber: 2, originalFileName: 'manual-2024.pdf', createdAt: new Date('2025-03-01') },
    { id: 'v1', versionNumber: 1, originalFileName: 'manual-2019.pdf', createdAt: new Date('2020-01-10') },
  ] }] };
  try {
    const result = await documentVersionResult([{ id: 'r1', title: 'Furnace manual', source: 'HOME_RECORD' }], { word: 'manual', qualifier: 'furnace' }, true);
    assert.equal(result.reasonCode, 'DOCUMENT_PREVIOUS_VERSION_ANSWERED');
    assert.equal(result.blocks[0].title, 'The previous version of “Furnace manual” is version 1');
  } finally { db.propertyRecord = original; }
});

test('SL-03: a refresh that only fails to re-confirm relevance keeps the answer already shown', () => {
  const { refreshWouldDowngradeAnswer } = require('../../src/services/ask/execution/executeOperation.ts');
  const unverified = { status: 'READY_WITH_LIMITATIONS', reasonCode: 'ASK_ANSWER_UNVERIFIED_NO_ALTERNATIVE' };
  assert.equal(refreshWouldDowngradeAnswer('ANSWERED', unverified, 'HOME_ACTIONS_READY'), true);
  assert.equal(refreshWouldDowngradeAnswer('READY_WITH_LIMITATIONS', unverified, 'ASK_ANSWER_UNVERIFIED_NO_ALTERNATIVE'), false);
  assert.equal(refreshWouldDowngradeAnswer('ANSWERED', { status: 'ANSWERED', reasonCode: null }, null), false);
});

test('WA-08: a bare status word after a warranty list narrows that list', () => {
  const { restateFollowUpAboutPriorAnswer } = require('../../src/services/ask/askFollowUpContext.ts');
  assert.equal(restateFollowUpAboutPriorAnswer('Expiring soon', 'WARRANTY_LOOKUP'), 'Show my warranties that are expiring soon');
  assert.equal(restateFollowUpAboutPriorAnswer('What about the expired ones?', 'WARRANTY_LOOKUP'), 'Show my expired warranties');
  assert.equal(restateFollowUpAboutPriorAnswer('Expiring soon', 'MAINTENANCE_STATUS'), null);
});
