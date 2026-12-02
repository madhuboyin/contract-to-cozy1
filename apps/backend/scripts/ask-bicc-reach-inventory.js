#!/usr/bin/env node
// BICC-1A.1: the authoritative, reproducible deterministic-reach inventory (plan docs/architecture/ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_IMPLEMENTATION_PLAN.md).
// Offline, no database, no network. It classifies every registered operation and every catalogue data point so the reach denominator and the missing-target list
// are generated, not hand-counted (BICC-OPS-004). It claims no gate: it produces evidence only.
//
//   node scripts/ask-bicc-reach-inventory.js [--json=out.json] [--md=out.md]
const fs = require('node:fs');
const path = require('node:path');
const BACKEND = path.resolve(__dirname, '..');
process.env.TS_NODE_TRANSPILE_ONLY = process.env.TS_NODE_TRANSPILE_ONLY || 'true';
process.env.TS_NODE_PROJECT = process.env.TS_NODE_PROJECT || path.join(BACKEND, 'tsconfig.test-cache.json');
require(path.join(BACKEND, 'node_modules/ts-node/register'));

const ask = (p) => require(path.join(BACKEND, 'src/services/ask', p));
const { ASK_OPERATION_DEFINITIONS } = ask('askOperationRegistry.ts');
const { isWriteCapableOperation } = ask('support/writeCapability.ts');
const cert = ask('fastPath/fastPathCertificates.ts');
const { DATA_POINT_DEFINITIONS, resolveDataPoint } = ask('dataPoint/dataPointCatalogue.ts');
const { canonicalDataPointReaderEntities } = ask('dataPoint/dataPointReader.ts');
const { QUERY_TEMPLATES } = ask('dataPoint/dataPointQueryPlan.ts');
const { TIME_SERIES_REGISTRY, ABSENCE_REQUIREMENT_REGISTRY, CROSS_ENTITY_RELATION_REGISTRY, queryShapesEnabled } = ask('dataPoint/queryShapeRegistries.ts');
const { SKILL_DEFINITIONS } = require(path.join(BACKEND, 'src/services/skills/skillRegistry.ts'));
const { canonicalCapabilityRegistry } = require(path.join(BACKEND, 'src/productFramework/capabilities/canonicalCapabilityRegistry.ts'));
const { CAPABILITY_SKILL_GUIDANCE_BRIDGE, ASK_OPERATION_CAPABILITY } = require(path.join(BACKEND, 'src/services/intelligence/capabilitySkillGuidanceBridge.registry.ts'));
const { CARD_ENTRY_BINDINGS, ASK_DISCOVERY_BINDINGS, ASK_ADVERTISED_CARD_READ_CAPABILITY_IDS } = ask('askCapabilityBindings.ts');
const { ASK_EXPLORER_ENTRIES, validateAskExplorerRegistry, validateAskCapabilityBindings } = ask('askExplorerRegistry.ts');

const args = process.argv.slice(2);
const val = (name) => (args.find((a) => a.startsWith(`--${name}=`)) ?? '').slice(name.length + 3) || null;

// ---------------- operations ----------------
const rulesByOp = new Map();
for (const rule of cert.FAST_PATH_RULES) rulesByOp.set(rule.operationId, [...(rulesByOp.get(rule.operationId) ?? []), rule]);
function operationRoute(id, def) {
  if (def.safetyClass && String(def.safetyClass).endsWith('_BOUNDARY')) return 'SAFETY_BOUNDARY';
  if (!def.messageRoutable) return 'NOT_MESSAGE_ROUTABLE';
  if (isWriteCapableOperation(id)) return 'WRITE_PREVIEW_ONLY';
  const rules = rulesByOp.get(id) ?? [];
  if (rules.some((rule) => rule.status === 'CERTIFIED')) return 'CERTIFIED_FAST_PATH';
  if (cert.PROVISIONAL_READ_OPERATIONS.has(id)) return 'PROVISIONAL_READ';
  if (rules.length) return 'DEMOTED_FAST_PATH_ONLY';
  return 'CLASSIFIER_OR_CLARIFICATION_ONLY';
}
const operations = Object.entries(ASK_OPERATION_DEFINITIONS).map(([id, def]) => ({
  id, family: def.family, executionMode: def.executionMode, effect: def.semantic?.effect ?? null, messageRoutable: Boolean(def.messageRoutable),
  fastPathRules: (rulesByOp.get(id) ?? []).length, fastPathCertified: (rulesByOp.get(id) ?? []).filter((r) => r.status === 'CERTIFIED').length, route: operationRoute(id, def),
  reachClassification: ['SAFETY_BOUNDARY', 'NOT_MESSAGE_ROUTABLE', 'WRITE_PREVIEW_ONLY'].includes(operationRoute(id, def)) ? 'INTENTIONAL_BOUNDARY' : 'ROUTABLE',
})).sort((a, b) => a.id.localeCompare(b.id));
const routeCounts = {}; for (const op of operations) routeCounts[op.route] = (routeCounts[op.route] ?? 0) + 1;

// ---------------- data points ----------------
const basic = JSON.parse(fs.readFileSync(path.join(BACKEND, 'tests/fixtures/askBasicQuestions.json'), 'utf8'));
const testedBy = new Map();
for (const entry of basic) { const point = resolveDataPoint(entry.question); if (point) testedBy.set(point.id, (testedBy.get(point.id) ?? 0) + 1); }
// Implementer-authored data-point tuning corpus (expected id per question). Tuning evidence only: never sealed, never independently reviewed.
const dpTuning = JSON.parse(fs.readFileSync(path.join(BACKEND, 'tests/fixtures/askDataPointTuning.json'), 'utf8'));
for (const entry of dpTuning) { const point = resolveDataPoint(entry.question); if (point && point.id === entry.dataPointId) testedBy.set(point.id, (testedBy.get(point.id) ?? 0) + 1); }
const probesFor = (point) => {
  const cue = point.cues?.[0];
  const bases = point.aliases.length ? point.aliases : [point.label.toLowerCase().replace(/^the /, '')];
  // These are catalogue self-probes, not authored homeowner questions. Neutral
  // declarative wrappers avoid injecting another point's alias (for example,
  // "how much" belongs to taxBill.amount) or manufacturing ungrammatical
  // collisions such as "what is the assessed on my assessment".
  return bases.flatMap((alias) => [
    cue ? `tell me my ${cue} ${alias}` : `tell me my ${alias}`,
    cue ? `show me my ${cue} ${alias}` : `show me my ${alias}`,
  ]);
};
const readerEntities = new Set(canonicalDataPointReaderEntities());
const queryTemplateByEntity = new Map(QUERY_TEMPLATES.map((template) => [template.entity, template]));
const queryPointIds = new Set(QUERY_TEMPLATES.flatMap((template) => Object.values(template.fields).map((field) => field.point)));
const timeSeriesPointIds = new Set(TIME_SERIES_REGISTRY.map((entry) => entry.dataPointId));
const absencePointIds = new Set(ABSENCE_REQUIREMENT_REGISTRY.map((entry) => entry.dataPointId).filter(Boolean));
const dataPoints = DATA_POINT_DEFINITIONS.map((point) => {
  const probes = probesFor(point);
  const hits = new Set(probes.map((probe) => resolveDataPoint(probe)?.id ?? null));
  const competing = [...hits].filter((id) => id && id !== point.id);
  const own = hits.has(point.id);
  const status = own ? (competing.length ? 'REACHABLE_WITH_COLLISIONS' : 'REACHABLE') : (competing.length ? 'SHADOWED_BY_OTHER_POINT' : 'NOT_REACHED_BY_ALIAS');
  const parserGap = status === 'REACHABLE' ? null : status === 'NOT_REACHED_BY_ALIAS' ? 'DETERMINISTIC_PARSER_GAP' : 'ENTITY_OR_FILTER_GAP';
  const canonicalReader = readerEntities.has(point.entity) ? 'AVAILABLE' : 'UNAVAILABLE';
  const naturalLanguageEvidence = (testedBy.get(point.id) ?? 0) > 0 ? 'TUNING_FIXTURE_PRESENT' : 'NO_TUNING_FIXTURE';
  return {
    id: point.id, domain: point.domain, entity: point.entity, family: point.family, audience: point.audience,
    aliases: point.aliases.length, hasCue: Boolean(point.cues?.length), catalogueProbeStatus: status,
    parserGap, competing, probes: probes.length, tunedQuestions: testedBy.get(point.id) ?? 0,
    naturalLanguageEvidence, canonicalReader,
    queryShapes: {
      directRead: canonicalReader === 'AVAILABLE',
      listFilterTopKAggregate: queryPointIds.has(point.id),
      timeSeries: timeSeriesPointIds.has(point.id),
      absence: absencePointIds.has(point.id),
    },
    queryTemplate: queryTemplateByEntity.get(point.entity)?.id ?? null,
  };
}).sort((a, b) => a.id.localeCompare(b.id));
const statusCounts = {}; for (const p of dataPoints) statusCounts[p.catalogueProbeStatus] = (statusCounts[p.catalogueProbeStatus] ?? 0) + 1;
const ids = dataPoints.map((p) => p.id);
const shapesEnabled = queryShapesEnabled();
const queryShapes = {
  listFilterTopKAggregate: { templates: QUERY_TEMPLATES.length, entities: QUERY_TEMPLATES.map((t) => t.entity).sort(), dataPoints: queryPointIds.size },
  timeSeries: { enabled: shapesEnabled.timeSeries, declarations: TIME_SERIES_REGISTRY.length },
  absence: { enabled: shapesEnabled.absence, declarations: ABSENCE_REQUIREMENT_REGISTRY.length },
  crossEntity: { enabled: shapesEnabled.crossEntity, declarations: CROSS_ENTITY_RELATION_REGISTRY.length },
};

// ---------------- capabilities (BICC-OPS-004): the adapter behind every operation, from the handler registry itself ----------------
// Handlers register at import time and live in several folders (handlers/, execution/askCapture.ts, support/capabilityDiscovery.ts), so every file that registers one is found by content, not by name.
const askRoot = path.join(BACKEND, 'src/services/ask');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
const registeringFiles = walk(askRoot).filter((file) => file.endsWith('.ts') && !file.endsWith('capabilityHandlerRegistry.ts') && /\bregisterCapabilityHandler\(/.test(fs.readFileSync(file, 'utf8'))).sort();
for (const file of registeringFiles) require(file);
// Loading the registries without the runtime bootstrap is a guarded mistake (askRuntimeBootstrap.test.js): the bootstrap is what every real entry point loads.
require(path.join(askRoot, 'askRuntimeBootstrap.ts'));
const { registeredCapabilityHandlerKeys } = ask('capabilityHandlerRegistry.ts');
const registeredKeys = registeredCapabilityHandlerKeys();
const adapterToOps = new Map();
for (const [id, def] of Object.entries(ASK_OPERATION_DEFINITIONS)) adapterToOps.set(def.adapterKey, [...(adapterToOps.get(def.adapterKey) ?? []), id]);
const capabilities = {
  registeringFiles: registeringFiles.length,
  registeredHandlers: registeredKeys.length,
  adaptersReferencedByOperations: adapterToOps.size,
  operationsWithoutHandler: [...adapterToOps.entries()].filter(([key]) => !registeredKeys.includes(key)).flatMap(([, ops]) => ops).sort(),
  handlersNoOperationUses: registeredKeys.filter((key) => !adapterToOps.has(key)),
  adaptersSharedByOperations: [...adapterToOps.entries()].filter(([, ops]) => ops.length > 1).map(([key, ops]) => ({ adapter: key, operations: ops.sort() })).sort((a, b) => a.adapter.localeCompare(b.adapter)),
  operationsByEffect: Object.fromEntries(Object.entries(operations.reduce((acc, op) => { acc[op.effect ?? 'UNDECLARED'] = (acc[op.effect ?? 'UNDECLARED'] ?? 0) + 1; return acc; }, {})).sort()),
  writeCapableOperations: operations.filter((op) => isWriteCapableOperation(op.id)).length,
};

// ---------------- product capability, Skill and discovery surfaces (BICC-OPS-004) ----------------
// These registries determine what Ask advertises and which governed Skill owns
// execution. They are separate from adapter handlers and must be inventoried
// explicitly so a green handler count cannot conceal discovery/binding drift.
const canonicalCapabilityIds = canonicalCapabilityRegistry.capabilities.map((capability) => capability.id).sort();
const skillRows = Object.values(SKILL_DEFINITIONS).map((skill) => ({
  id: skill.id, version: skill.version, status: skill.operationalStatus,
  operationIds: skill.operations.map((operation) => operation.operationId).sort(),
  consumers: skill.consumerPolicy.map((policy) => policy.consumer).sort(),
})).sort((a, b) => a.id.localeCompare(b.id));
const bridgeCapabilityIds = CAPABILITY_SKILL_GUIDANCE_BRIDGE.map((entry) => entry.capabilityId).sort();
const bridgeOperationIds = Object.keys(ASK_OPERATION_CAPABILITY).sort();
const discovery = {
  cardBindings: Object.keys(CARD_ENTRY_BINDINGS).length,
  advertisedCardReads: ASK_ADVERTISED_CARD_READ_CAPABILITY_IDS.length,
  reviewedBindings: ASK_DISCOVERY_BINDINGS.length,
  derivedExplorerEntries: ASK_EXPLORER_ENTRIES.length,
  boundCapabilityIds: [...new Set(ASK_DISCOVERY_BINDINGS.map((binding) => binding.capabilityId))].sort(),
  bindingIssues: [...validateAskCapabilityBindings(), ...validateAskExplorerRegistry()].sort(),
};
const productSurfaces = {
  canonicalCapabilities: canonicalCapabilityIds.length,
  canonicalCapabilityIds,
  skills: { total: skillRows.length, enabled: skillRows.filter((skill) => skill.status === 'ENABLED').length, rows: skillRows },
  bridge: {
    entries: CAPABILITY_SKILL_GUIDANCE_BRIDGE.length,
    capabilityIds: bridgeCapabilityIds,
    operationIds: bridgeOperationIds,
    canonicalCapabilitiesWithoutBridge: canonicalCapabilityIds.filter((id) => !bridgeCapabilityIds.includes(id)),
    bridgeCapabilitiesNotCanonical: bridgeCapabilityIds.filter((id) => !canonicalCapabilityIds.includes(id)),
    operationsWithoutCapability: operations.map((operation) => operation.id).filter((id) => !bridgeOperationIds.includes(id)),
  },
  discovery,
};

const inventory = {
  scope: 'DETERMINISTIC_REACH_EVIDENCE_NO_GATE_CLAIMED',
  operations: { total: operations.length, byRoute: routeCounts, rows: operations },
  capabilities,
  productSurfaces,
  dataPoints: {
    total: dataPoints.length, byCatalogueProbeStatus: statusCounts, duplicateIds: ids.length - new Set(ids).size,
    untuned: dataPoints.filter((p) => !p.tunedQuestions).length,
    unavailableCanonicalReaders: dataPoints.filter((p) => p.canonicalReader === 'UNAVAILABLE').length,
    rows: dataPoints,
  },
  queryShapes,
  intentionalBoundaries: operations.filter((op) => op.reachClassification === 'INTENTIONAL_BOUNDARY').map((op) => ({ id: op.id, route: op.route })),
  missingTargets: dataPoints.filter((p) => p.parserGap || p.canonicalReader === 'UNAVAILABLE').map((p) => ({
    id: p.id,
    gap: p.canonicalReader === 'UNAVAILABLE' ? 'UNAVAILABLE_CANONICAL_READER' : p.parserGap,
    competing: p.competing,
  })),
};
if (val('json')) fs.writeFileSync(val('json'), JSON.stringify(inventory, null, 2));
if (val('md')) {
  const pct = (n, d) => `${((100 * n) / d).toFixed(1)}%`;
  const lines = [
    '# Ask Cozy BICC — Deterministic Reach Inventory', '',
    '**Slice:** `BICC-1A.1`. **Generated by:** `node apps/backend/scripts/ask-bicc-reach-inventory.js --md=<file>` (offline; no database or network). **Claims no gate.**', '',
    '## 1. Operations', '', `${inventory.operations.total} registered operations (generated from \`ASK_OPERATION_DEFINITIONS\`, not hand-counted, BICC-OPS-004).`, '',
    '| Route today | Operations |', '|---|---|', ...Object.entries(routeCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| \`${k}\` | ${v} |`), '',
    'Routes: `CERTIFIED_FAST_PATH` executes deterministically; `PROVISIONAL_READ` may start a harmless read; `DEMOTED_FAST_PATH_ONLY` has rules that are demoted (no certificate); `CLASSIFIER_OR_CLARIFICATION_ONLY` is reached only through the local classifier or a clarification; `WRITE_PREVIEW_ONLY` may only open a validated preview; `SAFETY_BOUNDARY` and `NOT_MESSAGE_ROUTABLE` are outside message routing.', '',
    '## 2. Data points', '', `${inventory.dataPoints.total} catalogue data points. Catalogue-probe status is a self-consistency check: a probe built from a point\'s own aliases and cue resolves through the deterministic parser. It is not natural-language reach evidence.`, '',
    '| Status | Data points | Share |', '|---|---|---|', ...Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| \`${k}\` | ${v} | ${pct(v, dataPoints.length)} |`), '',
    `Data points with no independent tuning question (\`askBasicQuestions.json\`): **${inventory.dataPoints.untuned}** of ${dataPoints.length}.`,
    `Data points with no canonical reader: **${inventory.dataPoints.unavailableCanonicalReaders}**.`, '',
    '## 3. Missing-target list', '',
    inventory.missingTargets.length ? ['| Data point | Gap class | Competing point(s) |', '|---|---|---|', ...inventory.missingTargets.map((m) => `| \`${m.id}\` | \`${m.gap}\` | ${m.competing.map((c) => `\`${c}\``).join(', ') || '—'} |`)].join('\n') : 'None: every data point has a canonical reader and passes its catalogue self-probe.', '',
    '## 4. Query-shape reach', '',
    `- List/filter/top-k/aggregate: **${queryShapes.listFilterTopKAggregate.templates}** templates across **${queryShapes.listFilterTopKAggregate.entities.length}** entities, covering **${queryShapes.listFilterTopKAggregate.dataPoints}** catalogue fields.`,
    `- Time series: **${queryShapes.timeSeries.enabled ? 'enabled' : 'not enabled'}**, ${queryShapes.timeSeries.declarations} reviewed declarations.`,
    `- Absence: **${queryShapes.absence.enabled ? 'enabled' : 'not enabled'}**, ${queryShapes.absence.declarations} reviewed declarations.`,
    `- Cross-entity: **${queryShapes.crossEntity.enabled ? 'enabled' : 'not enabled'}**, ${queryShapes.crossEntity.declarations} reviewed declaration${queryShapes.crossEntity.declarations === 1 ? '' : 's'}.`, '',
    'Query-shape absence is not automatically a missing target: singleton and named direct reads intentionally do not imply a collection query. Only declarations in the owner-reviewed registries enable advanced shapes.', '',
    '## 5. Intentional boundaries', '',
    `${inventory.intentionalBoundaries.length} operation routes are explicitly classified as intentional boundaries: ${Object.entries(inventory.intentionalBoundaries.reduce((acc, row) => { acc[row.route] = (acc[row.route] ?? 0) + 1; return acc; }, {})).map(([route, count]) => `\`${route}\` ${count}`).join(', ')}. They are reported, not counted as missing reach.`, '',
    '## 6. Capabilities', '', 'Generated from the capability-handler registry and the operation definitions (BICC-OPS-004), so no hand-counted total is kept in prose.', '',
    `- Registered capability handlers: **${capabilities.registeredHandlers}** (from ${capabilities.registeringFiles} source files); adapters referenced by operations: **${capabilities.adaptersReferencedByOperations}**.`,
    `- Operations with no registered handler: **${capabilities.operationsWithoutHandler.length}**${capabilities.operationsWithoutHandler.length ? ` (${capabilities.operationsWithoutHandler.map((id) => `\`${id}\``).join(', ')})` : ''}.`,
    `- Handlers no operation uses: **${capabilities.handlersNoOperationUses.length}**${capabilities.handlersNoOperationUses.length ? ` (${capabilities.handlersNoOperationUses.map((key) => `\`${key}\``).join(', ')})` : ''}.`,
    `- Write-capable operations (preview or confirmation first): **${capabilities.writeCapableOperations}**.`,
    `- Operations by declared effect: ${Object.entries(capabilities.operationsByEffect).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
    `- Adapters shared by more than one operation: **${capabilities.adaptersSharedByOperations.length}**${capabilities.adaptersSharedByOperations.length ? ` (${capabilities.adaptersSharedByOperations.map((entry) => `\`${entry.adapter}\` ← ${entry.operations.join(', ')}`).join('; ')})` : ''}.`, '',
    '## 7. Skills, capability cards and discovery bindings', '',
    'Generated from the canonical capability registry, Skill registry, capability-to-Skill guidance bridge, card bindings and reviewed explorer bindings.', '',
    `- Canonical capabilities: **${productSurfaces.canonicalCapabilities}**; governed Skills: **${productSurfaces.skills.total}** (${productSurfaces.skills.enabled} enabled).`,
    `- Capability/Skill guidance bridge entries: **${productSurfaces.bridge.entries}**; mapped operations: **${productSurfaces.bridge.operationIds.length}**.`,
    `- Canonical capabilities without a bridge entry: **${productSurfaces.bridge.canonicalCapabilitiesWithoutBridge.length}**${productSurfaces.bridge.canonicalCapabilitiesWithoutBridge.length ? ` (${productSurfaces.bridge.canonicalCapabilitiesWithoutBridge.map((id) => `\`${id}\``).join(', ')})` : ''}.`,
    `- Bridge entries without a canonical capability: **${productSurfaces.bridge.bridgeCapabilitiesNotCanonical.length}**${productSurfaces.bridge.bridgeCapabilitiesNotCanonical.length ? ` (${productSurfaces.bridge.bridgeCapabilitiesNotCanonical.map((id) => `\`${id}\``).join(', ')})` : ''}.`,
    `- Registered operations without a capability mapping: **${productSurfaces.bridge.operationsWithoutCapability.length}**. These remain visible findings; internal boundaries and generic operations are not silently assigned to a product capability.`,
    `- Capability-card bindings: **${discovery.cardBindings}**; advertised card reads: **${discovery.advertisedCardReads}**; reviewed discovery bindings: **${discovery.reviewedBindings}**; derived explorer entries: **${discovery.derivedExplorerEntries}**.`,
    `- Binding validation issues: **${discovery.bindingIssues.length}**${discovery.bindingIssues.length ? ` (${discovery.bindingIssues.join('; ')})` : ''}.`, '',
    '## 8. Limits', '',
    '- Probes are generated from the catalogue itself, so they measure whether the catalogue can reach its own entries, not whether real homeowner phrasings do (that is the held-out measure, `BICC-GATE-001`/`-003`).',
    '- Entity-level data reachability (which database entities Ask can read) is measured separately by `scripts/ask-data-reachability.js`.',
    '- Missing catalogue entries require a separately approved product denominator; this generator does not infer desired fields from the database schema.',
    '- Query-shape declarations prove configured support, not phrase-level accuracy. Held-out routing remains governed by BICC-GATE-001/-003.', '',
  ];
  fs.writeFileSync(val('md'), lines.join('\n'));
}
console.log(`operations ${operations.length} (${Object.entries(routeCounts).map(([k, v]) => `${k} ${v}`).join(', ')})`);
console.log(`data points ${dataPoints.length} (${Object.entries(statusCounts).map(([k, v]) => `${k} ${v}`).join(', ')}); untuned ${inventory.dataPoints.untuned}`);
console.log(`capabilities: ${capabilities.registeredHandlers} handlers, ${capabilities.operationsWithoutHandler.length} operations without a handler, ${capabilities.handlersNoOperationUses.length} unused handlers`);
console.log(`product surfaces: ${productSurfaces.canonicalCapabilities} canonical capabilities, ${productSurfaces.skills.total} skills, ${productSurfaces.bridge.entries} bridge entries, ${discovery.reviewedBindings} discovery bindings`);
console.log(`missing targets ${inventory.missingTargets.length}`);
