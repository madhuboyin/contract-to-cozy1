const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
require('ts-node/register');

const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { DATA_POINT_DEFINITIONS } = require('../../src/services/ask/dataPoint/dataPointCatalogue.ts');
const { SKILL_DEFINITIONS } = require('../../src/services/skills/skillRegistry.ts');
const { canonicalCapabilityRegistry } = require('../../src/productFramework/capabilities/canonicalCapabilityRegistry.ts');
const { CAPABILITY_SKILL_GUIDANCE_BRIDGE, ASK_OPERATION_CAPABILITY } = require('../../src/services/intelligence/capabilitySkillGuidanceBridge.registry.ts');
const { CARD_ENTRY_BINDINGS, ASK_DISCOVERY_BINDINGS, ASK_ADVERTISED_CARD_READ_CAPABILITY_IDS } = require('../../src/services/ask/askCapabilityBindings.ts');
const { ASK_EXPLORER_ENTRIES } = require('../../src/services/ask/askExplorerRegistry.ts');

// BICC-1A.1 / BICC-OPS-004: the reach inventory is generated from the registries and is internally consistent.
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reach-')), 'inventory.json');
const run = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/ask-bicc-reach-inventory.js'), `--json=${out}`], { encoding: 'utf8' });
const inventory = run.status === 0 ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;

test('the inventory script runs offline and succeeds', () => {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(inventory.scope, 'DETERMINISTIC_REACH_EVIDENCE_NO_GATE_CLAIMED');
});

test('the denominators equal the registries, with no hand-counted totals', () => {
  assert.equal(inventory.operations.total, Object.keys(ASK_OPERATION_DEFINITIONS).length);
  assert.equal(inventory.dataPoints.total, DATA_POINT_DEFINITIONS.length);
  assert.equal(Object.values(inventory.operations.byRoute).reduce((a, b) => a + b, 0), inventory.operations.total);
  assert.equal(Object.values(inventory.dataPoints.byCatalogueProbeStatus).reduce((a, b) => a + b, 0), inventory.dataPoints.total);
});

test('identifiers are unique and every row is classified', () => {
  assert.equal(inventory.dataPoints.duplicateIds, 0);
  assert.equal(new Set(inventory.operations.rows.map((row) => row.id)).size, inventory.operations.total);
  for (const row of inventory.operations.rows) assert.ok(row.route, row.id);
  for (const row of inventory.dataPoints.rows) assert.ok(row.catalogueProbeStatus, row.id);
});

test('the missing-target list is exactly the unreachable or colliding data points', () => {
  const expected = inventory.dataPoints.rows.filter((row) => row.parserGap || row.canonicalReader === 'UNAVAILABLE').map((row) => row.id).sort();
  assert.deepEqual(inventory.missingTargets.map((row) => row.id).sort(), expected);
  for (const row of inventory.missingTargets) assert.ok(['DETERMINISTIC_PARSER_GAP', 'ENTITY_OR_FILTER_GAP', 'UNAVAILABLE_CANONICAL_READER'].includes(row.gap));
});

test('neutral catalogue probes do not manufacture parser collisions', () => {
  assert.deepEqual(inventory.missingTargets, []);
  assert.equal(inventory.dataPoints.byCatalogueProbeStatus.REACHABLE, inventory.dataPoints.total);
});

test('catalogue self-probes are distinct from natural-language and canonical-reader evidence', () => {
  assert.ok(inventory.dataPoints.untuned > 0, 'self-probe reach must not erase missing natural-language tuning evidence');
  for (const row of inventory.dataPoints.rows) {
    assert.ok(['TUNING_FIXTURE_PRESENT', 'NO_TUNING_FIXTURE'].includes(row.naturalLanguageEvidence), row.id);
    assert.ok(['AVAILABLE', 'UNAVAILABLE'].includes(row.canonicalReader), row.id);
    assert.equal(typeof row.queryShapes.directRead, 'boolean', row.id);
  }
  assert.equal(inventory.dataPoints.unavailableCanonicalReaders, 0);
});

test('query-shape support is generated from its authoritative registries', () => {
  assert.ok(inventory.queryShapes.listFilterTopKAggregate.templates > 0);
  assert.ok(inventory.queryShapes.listFilterTopKAggregate.dataPoints > 0);
  for (const shape of ['timeSeries', 'absence', 'crossEntity']) {
    assert.equal(inventory.queryShapes[shape].enabled, true, shape);
    assert.ok(inventory.queryShapes[shape].declarations > 0, shape);
  }
});

test('intentional operation boundaries are explicit and excluded from missing targets', () => {
  assert.ok(inventory.intentionalBoundaries.length > 0);
  assert.deepEqual(inventory.intentionalBoundaries.map((row) => row.id).sort(), inventory.operations.rows.filter((row) => row.reachClassification === 'INTENTIONAL_BOUNDARY').map((row) => row.id).sort());
  assert.ok(inventory.intentionalBoundaries.every((row) => ['SAFETY_BOUNDARY', 'NOT_MESSAGE_ROUTABLE', 'WRITE_PREVIEW_ONLY'].includes(row.route)));
});

test('no operation is reported as a certified fast path while no certificate exists', () => {
  assert.equal(inventory.operations.byRoute.CERTIFIED_FAST_PATH ?? 0, inventory.operations.rows.filter((row) => row.fastPathCertified > 0 && row.route === 'CERTIFIED_FAST_PATH').length);
});

// BICC-OPS-004: the capability inventory comes from the handler registry itself, so a drift between operations and handlers is a generated finding, not prose.
test('every operation has a registered capability handler and no handler is orphaned', () => {
  const c = inventory.capabilities;
  assert.deepEqual(c.operationsWithoutHandler, []);
  assert.deepEqual(c.handlersNoOperationUses, []);
  assert.equal(c.registeredHandlers, c.adaptersReferencedByOperations);
  assert.equal(c.registeredHandlers, Object.keys(ASK_OPERATION_DEFINITIONS).length, 'one handler per operation');
});

test('the capability counts are generated from the registries and agree with the operation rows', () => {
  const c = inventory.capabilities;
  assert.equal(Object.values(c.operationsByEffect).reduce((n, v) => n + v, 0), inventory.operations.total);
  assert.ok(c.writeCapableOperations > 0 && c.writeCapableOperations <= inventory.operations.total);
  assert.ok(c.registeringFiles > 0);
});

test('Skills, canonical capabilities, cards and reviewed discovery bindings are generated from their authoritative registries', () => {
  const surfaces = inventory.productSurfaces;
  assert.equal(surfaces.canonicalCapabilities, canonicalCapabilityRegistry.capabilities.length);
  assert.deepEqual(surfaces.canonicalCapabilityIds, canonicalCapabilityRegistry.capabilities.map((capability) => capability.id).sort());
  assert.equal(surfaces.skills.total, Object.keys(SKILL_DEFINITIONS).length);
  assert.equal(surfaces.skills.enabled, Object.values(SKILL_DEFINITIONS).filter((skill) => skill.operationalStatus === 'ENABLED').length);
  assert.deepEqual(surfaces.skills.rows.map((skill) => skill.id), Object.values(SKILL_DEFINITIONS).map((skill) => skill.id).sort());
  assert.equal(surfaces.bridge.entries, CAPABILITY_SKILL_GUIDANCE_BRIDGE.length);
  assert.deepEqual(surfaces.bridge.operationIds, Object.keys(ASK_OPERATION_CAPABILITY).sort());
  assert.equal(surfaces.discovery.cardBindings, Object.keys(CARD_ENTRY_BINDINGS).length);
  assert.equal(surfaces.discovery.advertisedCardReads, ASK_ADVERTISED_CARD_READ_CAPABILITY_IDS.length);
  assert.equal(surfaces.discovery.reviewedBindings, ASK_DISCOVERY_BINDINGS.length);
  assert.equal(surfaces.discovery.derivedExplorerEntries, ASK_EXPLORER_ENTRIES.length);
  assert.deepEqual(surfaces.discovery.bindingIssues, []);
});
