// "No cooling" and "Doesn't apply" are answers: never read as "this home has cooling", as "not known", or as someone's job.
const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const { prisma } = require('../../src/lib/prisma.ts');
const { getCaptureDefinition } = require('../../src/modules/propertyContext/catalog/captureRegistry.ts');
const { systemsAssembler } = require('../../src/modules/propertyContext/infrastructure/prismaAssemblers.ts');
const { evaluateDiyApplicability } = require('../../src/services/diy/applicabilityPolicy.ts');
const { evaluateEnergyApplicability } = require('../../src/services/energy/applicabilityPolicy.ts');
const { evaluateEnvironmentApplicability } = require('../../src/services/environment/applicabilityPolicy.ts');
const { evaluateProtectionContext } = require('../../src/services/protection/applicabilityPolicy.ts');
const { computeRadarImpact } = require('../../src/modules/homeEventRadar/domain/radarImpactRules.ts');

const context = (values) => ({
  propertyId: 'p1', contextVersion: 'v1', generatedAt: '2026-12-30T00:00:00.000Z', scopes: [], warnings: [],
  facts: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { key, value, state: 'KNOWN', observations: [] }])),
});

test('both answers are offered in plain words', () => {
  const cooling = getCaptureDefinition('SYSTEMS_COOLING_TYPE').inputSchema.options;
  assert.deepEqual(cooling.find((o) => o.value === 'NONE'), { value: 'NONE', label: 'No cooling' });
  const who = getCaptureDefinition('RESPONSIBILITY_ROOF').inputSchema.options;
  assert.deepEqual(who.slice(-2).map((o) => o.label), ['Doesn’t apply', 'I’m not sure']);
});

test('no cooling is known, and is not cooling; a recorded air conditioner outweighs it', async (t) => {
  const saved = [prisma.property.findUnique, prisma.propertyFactEvidence.findMany];
  t.after(() => { [prisma.property.findUnique, prisma.propertyFactEvidence.findMany] = saved; });
  prisma.propertyFactEvidence.findMany = async () => [];
  const read = async (coolingType, items = []) => {
    prisma.property.findUnique = async () => ({ coolingType, heatingType: null, inventoryItems: items });
    const facts = await systemsAssembler.assemble('p1', new Date());
    return Object.fromEntries(facts.map((f) => [f.key, f.value]));
  };
  const none = await read('NONE');
  assert.equal(none['systems.coolingType'], 'NONE');
  assert.equal(none['systems.hasCooling'], false);
  assert.equal((await read('UNKNOWN'))['systems.hasCooling'], null);
  assert.equal((await read('NONE', [{ category: 'HVAC', name: 'Window air conditioner', tags: [] }]))['systems.hasCooling'], true);
});

test('advice about heating and cooling equipment does not take no cooling for equipment', () => {
  assert.equal(evaluateDiyApplicability(context({ 'systems.coolingType': 'NONE', 'responsibility.hvac': 'OWNER' }), 'HVAC').status, 'UNKNOWN');
  assert.equal(evaluateDiyApplicability(context({ 'systems.coolingType': 'NONE', 'systems.heatingType': 'FURNACE', 'responsibility.hvac': 'OWNER' }), 'HVAC').status, 'APPLICABLE');
  assert.equal(evaluateEnergyApplicability(context({ 'systems.coolingType': 'NONE', 'systems.hasCooling': false })).hvacRecommendations.status, 'UNKNOWN');
  assert.equal(evaluateEnvironmentApplicability(context({ 'systems.coolingType': 'NONE', 'systems.installedItemTypes': [], 'responsibility.hvac': 'OWNER' })).hvacFilterMaintenance.status, 'NOT_APPLICABLE');
});

test('a part the home does not have asks nothing of anyone', () => {
  const decision = evaluateProtectionContext(context({ 'responsibility.roof': 'NOT_APPLICABLE' })).roofActions;
  assert.deepEqual([decision.status, decision.reasonCodes], ['NOT_APPLICABLE', ['NOT_PART_OF_HOME']]);
});

test('a heat wave at a home without cooling is about staying cool, even when nobody looks after an HVAC system', () => {
  const property = { id: 'p1', yearBuilt: 1990, propertySize: 1500, dwellingType: 'CONDO_UNIT', zip: '08536', zipCode: '08536', city: 'Plainsboro', state: 'NJ', coolingType: 'NONE', hvacInstallYear: 2000,
    responsibilities: [{ scope: 'HVAC', party: 'NOT_APPLICABLE' }, { scope: 'BUILDING_EXTERIOR', party: 'NOT_APPLICABLE' }] };
  const result = computeRadarImpact({ eventType: 'heat_wave', eventSubType: null, severity: 'high' }, property, new Date('2026-12-30T00:00:00Z'));
  assert.match(result.impactSummary, /no cooling/);
  assert.deepEqual(result.recommendedActionsJson.actions.map((a) => [a.code, a.responsibleParty]), [['VERIFY_COOLING', undefined]]);
  assert.doesNotMatch(JSON.stringify(result), /COOLING_TYPE_UNKNOWN|AGING_HVAC/);
});
