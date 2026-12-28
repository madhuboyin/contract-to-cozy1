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
