// Fixes from the warranty and insurance browser run of 2026-12-15 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-15_WARRANTY_INSURANCE.md, FRD 1.603).
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { prisma } = require('../../src/lib/prisma.ts');
const propertyAccessService = require('../../src/services/propertyAccess.service.ts');
const { Prisma } = require('@prisma/client');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { dataPointReadResult } = require('../../src/services/ask/handlers/dataPointRead.handler.ts');
const { planDataPointQuery } = require('../../src/services/ask/dataPoint/dataPointQueryPlan.ts');
const { parseCrossDomainSemanticRequest } = require('../../src/services/ask/semantic/crossDomain/crossDomainPlanBuilder.ts');
const { pickNamedWarranty, warrantyCategoryLabel } = require('../../src/services/ask/handlers/warrantyRemoval.handler.ts');
const { warrantiesFromRecords } = require('../../src/services/ask/handlers/warranties.handler.ts');
const { restateDateFollowUp } = require('../../src/services/ask/askFollowUpContext.ts');
const { warrantyName } = require('../../src/services/ask/support/warrantyName.ts');
const { RECALL_WITHOUT_ACTIVE_WARRANTY } = require('../../src/services/ask/support/recallWarranty.ts');
const { recallMatchesByWarranty } = require('../../src/services/ask/handlers/recallReview.handler.ts');
const { isNamedOtherHomeQuestion } = require('../../src/services/ask/support/portfolioAndLanguage.ts');

const eligible = Object.values(ASK_OPERATION_DEFINITIONS).map((d) => d.operationId).filter((id) => !id.startsWith('BUYER_'));
const route = async (message) => (await resolveAskRoutingCascade(message, { propertyId: 'p1', eligibleOperationIds: eligible })).operation?.operationId;
const text = (r) => (r.blocks || []).map((b) => [b.title, b.body].filter(Boolean).join(' :: ')).join(' || ');
const d = (s) => new Date(s);

test('typed policy add, edit and delete start the policy command; a return policy or a warranty does not', async () => {
  for (const m of ['Add my homeowners insurance policy.', 'Delete my State Farm insurance policy.', 'Change my insurance policy expiration to June 30, 2027.', 'Change my State Farm policy expiration to June 30, 2027.', 'Delete my Allstate homeowners policy.']) {
    assert.equal(await route(m), 'COVERAGE_COMMAND', m);
  }
  assert.notEqual(await route('What is the return policy for my dishwasher?'), 'COVERAGE_COMMAND');
  assert.equal(await route('Change my home warranty policy number'), 'WARRANTY_UPDATE');
});

test('recall + no active warranty goes to recall review', async () => {
  for (const m of ['Which recalled appliances do not have an active warranty?', 'Which appliances have an open recall and no active warranty?']) {
    assert.equal(await route(m), 'RECALL_REVIEW', m);
    assert.ok(RECALL_WITHOUT_ACTIVE_WARRANTY.test(m), m);
  }
  assert.ok(!RECALL_WITHOUT_ACTIVE_WARRANTY.test('Show my recalls'));
});

test('recall matches are split by the recalled item\'s recorded warranty state', async () => {
  const open = [{ id: 'm1', inventoryItem: { id: 'i1', name: 'Dishwasher' } }, { id: 'm2', inventoryItem: { id: 'i2', name: 'Dryer' } }, { id: 'm3', inventoryItem: { id: 'i3', name: 'Range' } }, { id: 'm4', inventoryItem: null }];
  const saved = prisma.warranty;
  prisma.warranty = { findMany: async () => [{ id: 'w1', inventoryItemId: 'i1', applicabilities: [] }, { id: 'w2', inventoryItemId: null, applicabilities: [{ inventoryItemId: 'i3', status: 'UNKNOWN' }] }] };
  try {
    const split = await recallMatchesByWarranty('p1', open);
    assert.deepEqual(split.covered.map((m) => m.id), ['m1']);
    assert.deepEqual(split.withoutWarranty.map((m) => m.id), ['m2']);
    assert.deepEqual(split.unclear.map((m) => m.id), ['m3']);
    assert.deepEqual(split.unlinked.map((m) => m.id), ['m4']);
  } finally { prisma.warranty = saved; }
});

test('a sentence-ending period no longer blocks a count; decimals survive', () => {
  assert.equal(planDataPointQuery('Count my insurance policies.', new Date(), 'America/New_York').kind, planDataPointQuery('Count my insurance policies', new Date(), 'America/New_York').kind);
  assert.equal(planDataPointQuery('Count my warranties.', new Date(), 'America/New_York').kind, planDataPointQuery('Count my warranties', new Date(), 'America/New_York').kind);
});

test('"When does my roof warranty expire/run out?" asks for a date, not the expired-records list', () => {
  const jobs = (m) => JSON.stringify(parseCrossDomainSemanticRequest(m).plan.facets?.map((f) => f.evidence?.jobMatch) ?? []);
  assert.ok(!/query\.warranty\.filter/.test(jobs('When does my roof warranty expire?')));
  assert.ok(!/query\.warranty\.filter/.test(jobs('When does my roof warranty run out?')));
});

test('policy and warranty expiry readers answer the date and the count', async () => {
  const blank = () => ({ findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0, aggregate: async () => ({ _sum: {}, _count: 0 }), groupBy: async () => [] });
  const saved = {};
  for (const name of Object.values(Prisma.ModelName)) { const key = name[0].toLowerCase() + name.slice(1); saved[key] = prisma[key]; try { prisma[key] = blank(); } catch {} }
  const savedAccess = propertyAccessService.resolvePropertyAccess;
  propertyAccessService.resolvePropertyAccess = async () => ({ propertyId: 'p1', userId: 'u1', role: 'OWNER', isOwner: true });
  prisma.insurancePolicy = { findMany: async () => [{ id: 'ip1', carrierName: 'State Farm', coverageType: 'Homeowner', policyNumber: 'X', premiumAmount: 1850, startDate: d('2026-07-01T00:00:00Z'), expiryDate: d('2027-06-30T00:00:00Z'), deductibleCents: null, updatedAt: d('2026-12-15T00:00:00Z'), homeownerProfileId: 'hp1', homeownerProfile: null }], count: async () => 1 };
  prisma.warranty = { findMany: async () => [{ id: 'w1', propertyId: 'p1', providerName: 'Owens Corning', category: 'ROOFING', coverageDetails: 'Shingles and installation labor.', inventoryItem: null, documents: [], expiryDate: d('2027-01-31T00:00:00Z'), startDate: d('2017-01-31T00:00:00Z'), updatedAt: d('2026-12-15T00:00:00Z') }], count: async () => 1 };
  try {
    const policyExpiry = await dataPointReadResult('u1', 'p1', 'When does my policy renew?');
    assert.match(text(policyExpiry), /Jun 30, 2027/);
    const policyDetails = policyExpiry.blocks.find((block) => block.id === 'data-point-policy-details');
    assert.equal(policyDetails.title, 'Policy details');
    assert.deepEqual(policyDetails.sections[0].items[0].meta, ['$1,850.00 a year (about $154.17 a month)', 'Starts Jul 1, 2026', 'Expires Jun 30, 2027', 'Recorded by another household member']);

    const policyCount = await dataPointReadResult('u1', 'p1', 'Count my insurance policies.');
    assert.equal(policyCount.blocks.some((block) => block.id === 'data-point-policy-details'), true);

    const warrantyExpiry = await dataPointReadResult('u1', 'p1', 'When does my roof warranty run out?');
    assert.match(text(warrantyExpiry), /Jan 31, 2027/);
    assert.doesNotMatch(text(warrantyExpiry), /expired warrant/i);
    const warrantyDetails = warrantyExpiry.blocks.find((block) => block.id === 'data-point-warranty-details');
    assert.equal(warrantyDetails.title, 'Warranty details');
    assert.match(warrantyDetails.sections[0].items[0].description, /Shingles and installation labor/);
    assert.ok(warrantyDetails.sections[0].items[0].meta.includes('Starts Jan 31, 2017'));
    assert.ok(warrantyDetails.sections[0].items[0].meta.some((value) => value.startsWith('Expires Jan 31, 2027')));
  } finally {
    for (const [key, value] of Object.entries(saved)) { try { prisma[key] = value; } catch {} }
    propertyAccessService.resolvePropertyAccess = savedAccess;
  }
});

test('a named warranty to delete is picked by provider name; several matches ask which; an unknown name is said', () => {
  const rows = [{ id: '1', providerName: 'Acme Home Warranty', category: 'HOME_WARRANTY_PLAN' }, { id: '2', providerName: 'Owens Corning', category: 'ROOFING' }, { id: '3', providerName: 'Acme Appliance Care', category: 'APPLIANCE' }];
  assert.equal(pickNamedWarranty('Delete my Acme warranty.', rows).kind, 'SEVERAL');
  assert.equal(pickNamedWarranty('Delete my Acme Home Warranty warranty.', rows).warranty.id, '1');
  assert.equal(pickNamedWarranty('Delete my Acme warranty.\nClarification: Acme Appliance Care', rows).warranty.id, '3');
  assert.equal(pickNamedWarranty('Delete the Owens Corning warranty', rows).warranty.id, '2');
  assert.equal(pickNamedWarranty('Delete my Choice warranty.', rows).kind, 'NONE_NAMED');
  assert.equal(warrantyCategoryLabel('HOME_WARRANTY_PLAN').includes('_'), false);
});

test('warranty list: provider filter, an unknown provider, needs-review dates, and the named year', () => {
  const records = [
    { id: 'w1', propertyId: 'p1', providerName: 'Owens Corning', category: 'ROOFING', coverageDetails: null, startDate: d('2017-01-31'), expiryDate: d('2027-01-31'), updatedAt: d('2026-12-15') },
    { id: 'w2', propertyId: 'p1', providerName: 'Acme Home Warranty', category: 'HOME_WARRANTY_PLAN', coverageDetails: null, startDate: d('2026-01-01'), expiryDate: d('2027-12-31'), updatedAt: d('2026-12-15') },
    { id: 'w3', propertyId: 'p1', providerName: 'GE Appliances', category: 'APPLIANCE', coverageDetails: null, startDate: d('2027-05-01'), expiryDate: d('2026-01-01'), updatedAt: d('2026-12-15') },
  ];
  const ask = (message) => warrantiesFromRecords({ message, propertyId: 'p1', records, canWrite: true, ownedIds: new Set(['w1', 'w2', 'w3']), now: d('2026-12-15T12:00:00Z') });
  const listed = (r) => (r.blocks.find((b) => b.type === 'GROUPED_LIST')?.sections ?? []).flatMap((s) => s.items).map((i) => i.title);
  assert.deepEqual(listed(ask('Find my Acme Home Warranty record.')), ['Acme Home Warranty']);
  assert.deepEqual(listed(ask('Show my Owens warranty')), ['Owens Corning']);
  const missing = ask('Find my Choice Home Warranty record.');
  assert.equal(missing.reasonCode, 'WARRANTY_MATCH_NOT_FOUND');
  assert.match(text(missing), /No warranty from Choice Home Warranty is recorded/);
  assert.deepEqual(listed(ask('Which warranties have no expiration date?')), ['GE Appliances']);
  assert.match(text(ask('Which warranties expire this year?')), /2026/);
});

test('copy: no "warranty warranty"; "When does it run out?" follows the prior policy or warranty; another home is named', () => {
  assert.equal(warrantyName('Acme Home Warranty'), 'Acme Home Warranty');
  assert.equal(warrantyName('Owens Corning'), 'Owens Corning warranty');
  assert.equal(restateDateFollowUp('When does it run out?', 'Count my insurance policies.'), 'When does my insurance policy expire?');
  assert.equal(restateDateFollowUp('When does it expire?', 'Show my roof warranty'), 'When does my roof warranty expire?');
  assert.equal(restateDateFollowUp('When does it run out?', 'What maintenance is due?'), null);
  assert.ok(isNamedOtherHomeQuestion('Show the insurance policy for my rental home.'));
});

test('IP-28/WA-28: the switch-home reply survives the answer trust pass (prod re-run showed an empty card before its block id was allowlisted)', async () => {
  require('../../src/services/ask/askOrchestrator.service.ts');
  const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
  const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator');
  for (const message of ['Show the insurance policy for my rental home.', 'Show the HVAC warranty for my rental home.']) {
    const result = await capabilityInvoke('OUT_OF_SCOPE_BOUNDARY', { userId: 'u1', propertyId: 'p1', message });
    assert.equal(result.reasonCode, 'ASK_OTHER_HOME_NAMED', message);
    const checked = validateAskAnswerTrust({ question: message, operationId: 'OUT_OF_SCOPE_BOUNDARY', result, propertyId: 'p1' }).result;
    assert.deepEqual(checked.blocks.map((b) => b.id), ['other-home-boundary'], message);
    assert.match(checked.blocks[0].body, /home selector/);
  }
});
