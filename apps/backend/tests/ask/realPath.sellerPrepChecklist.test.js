// FR-GATE-2 real-path evidence for SELLER_PREP_CHECKLIST: the real handler, run through capabilityInvoke for each variant it can answer with (the open checklist, each narrowing, a narrowing that matches nothing, nothing left open, recorded
// upgrades, each stage of a closed sale's ownership transition, no sale case), against a stubbed sale case, household lookup and a fake prisma that answers only the appliance lookups. Nothing here reads handler source text.
const test = require('node:test'); const assert = require('node:assert/strict');
require('ts-node/register');
const prismaModule = require('../../src/lib/prisma.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { PropertySaleCaseService } = require('../../src/services/propertySaleCase.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { matchesOperationAnswerContract } = require('../../src/services/ask/answerContract/operationAnswerContract.ts');
const { matchesSellerPrepChecklistAnswerContract } = require('../../src/services/ask/askSellerPrepIntent.ts');
const { validateAskSemanticAnswerRelevance } = require('../../src/services/ask/askSemanticAnswerValidator.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { conformRealPath } = require('./support/realPathContract');

const originals = { prisma: prismaModule.prisma, getCase: PropertySaleCaseService.getCase, upgrades: PropertySaleCaseService.getNotableUpgradeCandidates, access: propertyAccess.resolvePropertyAccess };
const now = new Date('2026-09-20T00:00:00Z');
const item = (id, requirementClass, status, over = {}) => ({ id, saleCaseId: 'case-1', title: `Item ${id}`, detail: null, category: 'SAFETY_STRUCTURAL', requirementClass, status, estimatedCostMinCents: null, estimatedCostMaxCents: null, waivedReason: null, updatedAt: now, sourceEntityType: null, sourceEntityId: null, ...over });
const ITEMS = [
  item('wall', 'MATERIAL_BLOCKER', 'OPEN', { title: 'Repair the cracked foundation wall', estimatedCostMinCents: 20000, estimatedCostMaxCents: 40000 }),
  item('permit', 'VERIFICATION_NEEDED', 'OPEN', { title: 'Confirm the deck permit', category: 'PERMITS_DISCLOSURE' }),
  item('oven', 'OPTIONAL_IMPROVEMENT', 'OPEN', { title: 'Replace the oven', category: 'SYSTEMS_MAINTENANCE', sourceEntityType: 'INVENTORY_ITEM', sourceEntityId: 'oven-1' }),
  item('advice', 'PROFESSIONAL_DECISION', 'PURSUING', { category: 'FINANCIAL_DECISION' }), item('gate', 'VERIFICATION_NEEDED', 'WAIVED'),
];
let home;
test.beforeEach(() => {
  home = { items: ITEMS, status: 'PREPARING', upgrades: [], transitions: [], role: 'OWNER', noCase: false };
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'inventoryItem') return { findMany: async ({ where }) => where.id.in.map((id) => ({ id })) };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  PropertySaleCaseService.getCase = async () => ({ propertyId: 'p1', canCreate: true, saleCase: home.noCase ? null : { id: 'case-1', status: home.status, updatedAt: now }, readinessItems: home.items, transitions: home.transitions });
  PropertySaleCaseService.getNotableUpgradeCandidates = async () => ({ candidates: home.upgrades });
  propertyAccess.resolvePropertyAccess = async () => ({ role: home.role, userId: 'u1', propertyId: 'p1' });
});
test.afterEach(() => {
  prismaModule.prisma = originals.prisma; PropertySaleCaseService.getCase = originals.getCase; PropertySaleCaseService.getNotableUpgradeCandidates = originals.upgrades; propertyAccess.resolvePropertyAccess = originals.access;
});
const invoke = (message = 'Check my sale readiness', over = {}) => { Object.assign(home, over); return capabilityInvoke('SELLER_PREP_CHECKLIST', { userId: 'u1', propertyId: 'p1', message }); };

test('SELLER_PREP_CHECKLIST: every variant the real handler answers with conforms, and the typed contract accepts each answered one', async () => {
  const variants = {
    checklist: await invoke(),
    checklistForViewer: await invoke(undefined, { role: 'VIEWER' }),
    costNarrowed: await invoke('Show seller prep items that cost less than $500', { role: 'OWNER' }),
    highPriority: await invoke('Show my high priority seller prep items'),
    appliances: await invoke('Which seller prep items involve appliances?'),
    narrowedToNothing: await invoke('Show seller prep items that cost less than $5'),
    withUpgrades: await invoke(undefined, { upgrades: [{ id: 'u', confirmed: false }] }),
    transitionNotStarted: await invoke(undefined, { upgrades: [], status: 'CLOSED' }),
    transitionInProgress: await invoke(undefined, { transitions: [{ sellerRetentionDecision: 'KEEP', buyerPackageId: null, completedAt: null }] }),
    transitionComplete: await invoke(undefined, { transitions: [{ sellerRetentionDecision: 'KEEP', buyerPackageId: 'b', completedAt: now }] }),
    nothingOpen: await invoke(undefined, { status: 'PREPARING', items: [item('done', 'MATERIAL_BLOCKER', 'RESOLVED')] }),
    noSaleCase: await invoke(undefined, { noCase: true, items: [] }),
  };
  assert.equal(variants.noSaleCase.status, 'NOT_APPLICABLE');
  assert.equal(variants.appliances.blocks.find((b) => b.type === 'GROUPED_LIST').sections[0].items[0].title, 'Replace the oven');
  assert.ok(variants.withUpgrades.blocks.some((b) => b.id === 'seller-prep-upgrades'));
  for (const [name, result] of Object.entries(variants)) {
    if (name !== 'noSaleCase') { assert.equal(result.status, 'ANSWERED', name); assert.equal(matchesSellerPrepChecklistAnswerContract(result), true, `${name}: the typed contract rejects the handler's own answer`); }
    if (process.env.ASK_REAL_PATH_UPDATE !== '1') assert.equal(matchesOperationAnswerContract('SELLER_PREP_CHECKLIST', result), true, `${name}: the runtime variant contract rejects the handler's own answer`);
  }
  conformRealPath('SELLER_PREP_CHECKLIST', variants, __filename);
});

const relevance = (question, result, route) => validateAskSemanticAnswerRelevance({ question, operationId: 'SELLER_PREP_CHECKLIST', result, ...route });
test('the ordinary ways of asking are routed here by a rule, and their checklist is delivered', async () => {
  const result = await invoke();
  for (const question of ['Check my sale readiness', 'What do I need to fix before selling?', 'Am I ready to sell my home?', 'Is my home ready to list?', 'What is on my seller prep checklist?']) {
    const route = resolveAskRoutingCascade(question, { propertyId: 'p1' });
    assert.deepEqual([route.stage, route.operation.operationId], ['DETERMINISTIC', 'SELLER_PREP_CHECKLIST'], question);
    assert.deepEqual(relevance(question, result, { routedDeterministically: true }).reasonCodes, ['CANONICAL_TYPED_ANSWER_CONTRACT_MATCH'], question);
  }
});

test('the right shape is not enough: an untrusted route, a question for another tool, or a narrowing that was not applied gets no shortcut', async () => {
  const result = await invoke();
  const skipped = (question, route = { routedDeterministically: true }) => relevance(question, result, route).reasonCodes.includes('CANONICAL_TYPED_ANSWER_CONTRACT_MATCH');
  assert.equal(skipped('Check my sale readiness', {}), false);
  assert.equal(skipped('What is my home worth before selling?'), false);
  assert.equal(skipped('Show seller prep items that cost less than $500'), false);
  assert.equal(skipped('Waive the first seller prep item'), false);
});
