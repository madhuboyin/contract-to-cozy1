const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const { canonicalCapabilityRegistry, matchCapabilityGoal } = require('../../src/productFramework/capabilities/index.ts');
const { capabilityResult, messageNamesCapability } = require('../../src/services/ask/support/capabilityDiscovery.ts');

// Review screenshot (2026-11-07): "is there a tool for me to record my bedroom color and other details" answered "Quick Document Scan is not available here" —
// a tool the homeowner never named, chosen because the matcher read the verb "record" as the noun for paperwork, with the available tools hidden behind it.

const goal = (message) => matchCapabilityGoal({ registry: canonicalCapabilityRegistry, goal: message, limit: 5 }).matches.map((match) => match.capabilityId);
const adapterFor = (availableIds) => {
  const available = new Set(availableIds);
  return {
    resolve: (id) => ({ capabilityId: id, available: available.has(id), reason: available.has(id) ? null : 'ROLLOUT_DISABLED', rollout: null, policyApplied: true }),
    listAvailable: () => canonicalCapabilityRegistry.capabilities.filter((capability) => available.has(capability.id)),
  };
};
const cards = (result) => result.blocks.flatMap((block) => (block.capabilities ?? []).map((capability) => capability.label));

test('"record my …" is the verb: it no longer sends a goal to Documents, and Material Specs is found for finishes', () => {
  assert.ok(!goal('is there a tool for me to record my bedroom color and other details').includes('documents'));
  assert.ok(goal('is there a tool for me to record my bedroom color and other details').slice(0, 3).includes('material-specs'));
  assert.equal(goal('record my paint colors and materials')[0], 'material-specs');
});

test('"record" as the noun for paperwork, and document wording, still reach Documents', () => {
  assert.equal(goal('record my warranty documents')[0], 'documents');
  assert.equal(goal('where can i store my documents')[0] === 'documents' || goal('where can i store my documents')[0] === 'home-records', true);
  assert.ok(goal('where can i store my documents').includes('documents'));
  assert.ok(goal('keep my records organized').includes('documents'));
  assert.ok(goal('scan a document').includes('documents'));
});

test('a tool is "named" only by its label or a reviewed alias, not by keywords', () => {
  const documents = canonicalCapabilityRegistry.getById('documents');
  assert.equal(messageNamesCapability('is there a tool for quick document scan', documents), true);
  assert.equal(messageNamesCapability('can i scan a document', documents), true);
  assert.equal(messageNamesCapability('is there a tool for me to record my bedroom color and other details', documents), false);
  assert.equal(messageNamesCapability('where can i keep my paperwork', documents), false);
});

test('a keyword-top tool the homeowner never named is not reported as unavailable; the available tools are shown', async () => {
  const result = await capabilityResult('user-1', null, 'is there a tool for me to record my bedroom color and other details', { availability: adapterFor(['home-records', 'material-specs', 'property-brief']) });
  assert.notEqual(result.status, 'UNAVAILABLE');
  assert.doesNotMatch(result.blocks[0].title, /not available here/);
  assert.ok(cards(result).includes('Material Specs'), cards(result).join(','));
});

test('a tool that is named and genuinely unavailable is still reported as unavailable', async () => {
  const result = await capabilityResult('user-1', null, 'is there a tool for quick document scan', { availability: adapterFor(['material-specs']) });
  assert.equal(result.status, 'UNAVAILABLE');
  assert.equal(result.blocks[0].title, 'Quick Document Scan is not available here');
});

test('when something available matches as well as a named unavailable tool, the available one is shown (unchanged)', async () => {
  const result = await capabilityResult('user-1', null, 'is there a tool for quick document scan', { availability: adapterFor(['home-records', 'material-specs']) });
  assert.notEqual(result.status, 'UNAVAILABLE');
  assert.ok(cards(result).includes('Home Records'));
});

test('tool discovery cards survive the trust step; only the desktop link is removed', async () => {
  const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
  const question = 'is there a tool for me to record my bedroom color and other details';
  const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  const result = attachAskAuthoritativeSourceEvidence(await capabilityResult('user-1', null, question, { availability: adapterFor(['home-records', 'material-specs', 'property-brief']) }), [completedAskAuthoritativeSourceEvidence('CAPABILITY_DISCOVERY')]);
  const before = result.blocks.find((block) => block.id === 'capability-matches').capabilities.length;
  assert.ok(before >= 1);
  const checked = validateAskAnswerTrust({ question, operationId: 'CAPABILITY_DISCOVERY', result, propertyId: 'p1' });
  const block = checked.result.blocks.find((b) => b.id === 'capability-matches');
  assert.ok(block, 'the tool cards are kept');
  assert.equal(block.capabilities.length, before);
  for (const card of block.capabilities) assert.ok(card.href === null || card.href.startsWith('/dashboard/ask'), `no desktop link: ${card.href}`);
});

test('the tool discovery answer passes the full trust pipeline, relevance check included (review: "answer the right home question")', async () => {
  const { validateAskAnswerTrustPipeline } = require('../../src/services/ask/askAnswerTrustValidator.ts');
  const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  const question = 'is there a tool for me to record my bedroom color and other details';
  const result = attachAskAuthoritativeSourceEvidence(await capabilityResult('user-1', null, question, { availability: adapterFor(['home-records', 'material-specs', 'property-brief']) }), [completedAskAuthoritativeSourceEvidence('CAPABILITY_DISCOVERY')]);
  const validation = validateAskAnswerTrustPipeline({ question, operationId: 'CAPABILITY_DISCOVERY', result, propertyId: 'p1', semanticEnabled: true, routedDeterministically: true });
  assert.equal(validation.result.status, 'ANSWERED');
  assert.equal(validation.result.clarification ?? null, null);
  assert.ok(validation.result.blocks.some((block) => block.id === 'capability-matches'));
});

test('a named tool whose Ask read answers it is offered here, not reported unavailable (browser run 2026-12-13, Budget Planner)', async () => {
  const result = await capabilityResult('user-1', null, 'is there a tool for budgeting repairs', { availability: adapterFor(['material-specs']) });
  assert.equal(result.status, 'ANSWERED');
  assert.equal(result.reasonCode, 'CAPABILITY_ANSWERED_IN_ASK');
  assert.match(result.blocks[0].title, /^Yes — I can do the .+ here$/);
  assert.match(result.blocks[0].body, /Show my budget planner/);
  assert.doesNotMatch(JSON.stringify(result.blocks), /rollout|launch-readiness/);
});
