require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const { starterFits, planFits } = require('../../src/services/ask/suggestedActions/suggestedActionDomainAffinity');
const { activePlanCandidates } = require('../../src/services/ask/suggestedActions/activePlanCandidates');
const { starterProducers } = require('../../src/services/ask/suggestedActions/suggestedNextActionProducers');
const { eventCity } = require('../../src/community/providers/ticketmaster.provider');
const { stepFinish } = require('../../src/services/ask/handlers/guidanceOverview.handler');
const { coverageAnalysisBlocks } = require('../../src/services/ask/handlers/coverageReview.handler');
const { recentChangesTitle } = require('../../src/services/ask/handlers/miscHandlers.handler');

const starters = (operationId) => starterProducers.flatMap((p) => p.nominate({ propertyId: 'p1', sourceOperationId: operationId })).map((c) => c.label);

test('a starter is offered only under an answer about the same thing', () => {
  for (const operation of ['COMMUNITY_UPDATES', 'HOME_CHANGE_SUMMARY', 'COVERAGE_GAPS', 'INCIDENT_CLAIM_STATUS', 'GUIDANCE_JOURNEYS_LIST', 'GUIDANCE_JOURNEY_CONTINUE']) assert.deepEqual(starters(operation), [], operation);
  assert.deepEqual(starters('HOME_EVENT_RADAR_FEED'), ['Home safety basics']);
  assert.ok(starters('MAINTENANCE_STATUS').includes('A simple monthly routine'));
  assert.equal(starters('HOME_ACTIONS').length, 7, 'the whole home is about all of them');
  assert.equal(starterFits(null, 'REVIEW_SAFETY_BASICS'), true);
});

test('unfinished work is offered under its own subject, the guides, or the whole home', async () => {
  const state = async () => ({ sellHoldRentActive: true, hvacThreads: [{ id: 't1', contextVersion: 'v' }], guidanceJourneys: [{ id: 'j1', contextVersion: 'v', title: 'Review a financial exposure', issueDomain: 'FINANCIAL' }] });
  const labels = async (sourceOperationId) => (await activePlanCandidates({ propertyId: 'p1', sourceOperationId }, state)).map((c) => c.label);
  assert.deepEqual(await labels('COMMUNITY_UPDATES'), []);
  assert.deepEqual(await labels('HOME_CHANGE_SUMMARY'), []);
  assert.deepEqual(await labels('OWNERSHIP_COSTS'), ['Continue your sell, hold, or rent plan', 'Continue an active HVAC decision', 'Continue: Review a financial exposure']);
  assert.deepEqual(await labels('GUIDANCE_JOURNEYS_LIST'), ['Continue: Review a financial exposure']);
  assert.equal((await labels('HOME_ACTIONS')).length, 3);
  assert.equal(planFits('WARRANTY_LOOKUP', { operationId: 'GUIDANCE_JOURNEY_CONTINUE', issueDomain: null }), false);
});

test('events are searched by the name of the place', () => {
  assert.equal(eventCity('Plainsboro Township'), 'Plainsboro');
  assert.equal(eventCity('Township of Edison'), 'Edison');
  assert.equal(eventCity('Highland Park Borough'), 'Highland Park');
  assert.equal(eventCity('New York City'), 'New York City');
  assert.equal(eventCity('Township'), 'Township');
});

test('a guide step says what finishes it, not how that is stored', () => {
  assert.equal(stepFinish("A saved quote check is recorded as this step's proof."), 'A saved quote check.');
  assert.equal(stepFinish("Your review, recorded with the time and the signal version, is this step's proof."), 'Your review.');
  assert.equal(stepFinish("A fresh, saved coverage evaluation for this journey's subject is recorded as this step's proof."), 'A new, saved coverage check.');
  const source = require('node:fs').readFileSync(require.resolve('../../src/services/ask/askGuidanceStepHandlers.ts'), 'utf8');
  for (const [, outcome] of source.matchAll(/outcome: '((?:[^'\\]|\\.)*)'/g)) assert.doesNotMatch(stepFinish(outcome.replace(/\\'/g, "'")), /proof|signal version|recorded as/, outcome);
});

test('an older cost comparison is put plainly', () => {
  const blocks = coverageAnalysisBlocks({ exists: true, analysis: { id: 'a', status: 'READY', computedAt: '2026-01-01T00:00:00.000Z', confidence: 'LOW', scenarioState: 'COSTS_ARE_CLOSE', insuranceReviewState: 'X',
    summary: 'Coverage stack appears valuable for this property. Keep limits and deductible settings aligned to risk signals.',
    nextSteps: [{ title: 'Close inventory coverage gaps', detail: '2 high-value item(s) are missing active warranty or insurance mapping.' }, { title: 'Review optional protection add-ons at next renewal', detail: 'Use the add-on list as questions for your current carrier/warranty provider.' }] } }, true, 'p1');
  const text = JSON.stringify(blocks);
  assert.doesNotMatch(text, /stack|item\(s\)|mapping|carrier\/warranty/);
  assert.match(text, /2 valuable items have no warranty or insurance recorded/);
});

test('the title of recent changes counts the way its filters do', () => {
  assert.equal(recentChangesTitle(['URGENT', 'IMPORTANT', 'IMPORTANT', 'MEANINGFUL'], 2), '4 recent changes (1 urgent and 2 important) and 2 tasks due');
  assert.equal(recentChangesTitle(['MEANINGFUL'], 0), '1 recent change from the last 30 days');
});
