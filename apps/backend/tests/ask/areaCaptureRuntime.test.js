const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

require('ts-node/register');

// Runtime tests for the Property Summary per-area capture (PROPERTY_CONTEXT_AREA_CAPTURE). The real handlers, the real
// evaluator and the real completeness calculation run; only the database, the property-context snapshot, access and the
// canonical capture writer are replaced, so a wrong write fails loudly (the fake prisma throws on any undeclared call).

const prismaModule = require('../../src/lib/prisma.ts');
const getPropertyContextModule = require('../../src/modules/propertyContext/application/getPropertyContext.ts');
const captureModule = require('../../src/modules/propertyContext/application/captureFeatureContext.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { areaCaptureRowActions, areaCaptureSubmitResult } = require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { getCaptureDefinition } = require('../../src/modules/propertyContext/catalog/captureRegistry.ts');
const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');

const realPrisma = prismaModule.prisma;
const originals = { getPropertyContext: getPropertyContextModule.getPropertyContext, captureFeatureContext: captureModule.captureFeatureContext, capturePropertyContextAreaBatch: captureModule.capturePropertyContextAreaBatch, resolveAccess: propertyAccess.resolvePropertyAccess };
let facts; let models; let accessRole; let captureCalls; let captureError;

function install() {
  facts = {}; models = {}; accessRole = 'CONTRIBUTOR'; captureCalls = []; captureError = null;
  prismaModule.prisma = new Proxy({}, {
    get(_target, model) {
      if (model === 'then') return undefined;
      if (!models[model]) throw new Error(`Unexpected prisma.${String(model)} access`);
      return new Proxy({}, { get(_t, method) { if (!models[model][method]) throw new Error(`Unexpected prisma.${String(model)}.${String(method)} call`); return models[model][method]; } });
    },
  });
  getPropertyContextModule.getPropertyContext = async (propertyId, _actor, request) => ({ propertyId, contextVersion: 'ctx-1', generatedAt: '2026-09-21T00:00:00.000Z', scopes: request.scopes, facts, warnings: [] });
  propertyAccess.resolvePropertyAccess = async () => ({ role: accessRole, userId: 'u1', propertyId: 'p1' });
  captureModule.captureFeatureContext = async (propertyId, userId, input) => {
    captureCalls.push({ propertyId, userId, input });
    if (captureError) throw captureError;
    const updated = captureModule.normalizeAnswers(getCaptureDefinition(input.captureKey), input.answer, true).map(({ factKey }) => factKey);
    return { captureId: 'cap-1', contextVersion: 'ctx-2', updatedFactKeys: updated };
  };
  captureModule.capturePropertyContextAreaBatch = async (propertyId, userId, input) => {
    captureCalls.push({ propertyId, userId, input });
    if (captureError) throw captureError;
    return { captureId: 'cap-batch', contextVersion: 'ctx-2', updatedFactKeys: input.captures.flatMap((capture) => capture.factKeys), evidenceIds: [] };
  };
  models.property = { findUnique: async () => ({ name: null, address: '1 Main St', city: 'Austin' }) };
  models.askExecution = { findMany: async () => [], findFirst: async () => null };
  models.propertyContextCaptureReceipt = { findUnique: async () => null };
}
function restore() {
  prismaModule.prisma = realPrisma;
  getPropertyContextModule.getPropertyContext = originals.getPropertyContext;
  captureModule.captureFeatureContext = originals.captureFeatureContext;
  captureModule.capturePropertyContextAreaBatch = originals.capturePropertyContextAreaBatch;
  propertyAccess.resolvePropertyAccess = originals.resolveAccess;
}
test.beforeEach(install);
test.afterEach(restore);

const MESSAGE = 'Fill in the missing home systems details.';
const declared = { surface: 'ASK_WORKSPACE', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE', sourceExecutionId: 'summary-1', entityType: 'PROPERTY_CONTEXT_AREA', entityId: 'SYSTEMS' };
const envelope = (launchContext, message = MESSAGE) => ({ userId: 'u1', propertyId: 'p1', sessionId: 's1', executionId: 'area-exec', message, launchContext });
const start = (launchContext = declared) => capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope(launchContext));
// Real option values from the registered capture, so a "valid" answer here is valid to the real validator.
const HVAC_FACTS = ['systems.heatingType', 'systems.coolingType'];
const hvacAnswer = { c0__value: 'FURNACE' };
const valueFor = (schema) => schema.type === 'BOOLEAN' ? true
  : schema.type === 'SINGLE_SELECT' ? (schema.options.find((option) => option.value !== 'UNKNOWN') ?? schema.options[0]).value
    : schema.type === 'MULTI_SELECT' ? [schema.options[0].value]
      : schema.type === 'INTEGER' || schema.type === 'DECIMAL' ? (schema.min ?? 1)
        : schema.type === 'APPROXIMATE_DATE' ? { precision: 'YEAR', value: '2020' }
          : schema.type === 'TIME' ? '09:00' : 'Known'.slice(0, schema.maxLength);
const batchAnswer = (prompt) => Object.fromEntries(prompt.captureRequests[0].inputSchema.fields.map((field) => [field.key, valueFor(field.inputSchema)]));
const submit = (prompt, answer = batchAnswer(prompt), over = {}) => areaCaptureSubmitResult('u1', 'p1', 'SYSTEMS', new Set(over.skip ?? []), 'summary-1', {
  requirementId: prompt.captureRequests[0].requirementId, captureKey: prompt.captureRequests[0].captureKey, answer,
  expectedContextVersion: prompt.contextVersion, sensitiveDataConfirmed: false, ...over.submitted,
}, new Set(), prompt.parameters.batch);
const codeOf = async (promise) => { try { await promise; return null; } catch (error) { return error.code ?? `NO_CODE:${error.message}`; } };
const EXEC_CREATED = new Date('2026-09-20T00:00:00.000Z');
async function reviewedCard(answer) {
  const prompt = await start();
  return submit(prompt, answer ?? batchAnswer(prompt));
}
const confirm = (parameters) => confirmCapabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', {
  userId: 'u1', execution: { id: 'area-exec', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE', createdAt: EXEC_CREATED },
  parameters, access: { role: 'CONTRIBUTOR' }, command: getAskDomainCommandByOperation('PROPERTY_CONTEXT_AREA_CAPTURE'),
});

test('the declared row action opens one grouped area form with progress and writes nothing', async () => {
  const result = await start();
  assert.equal(result.status, 'NEEDS_CONTEXT');
  assert.equal(result.reasonCode, 'AREA_CAPTURE_INPUT_REQUIRED');
  assert.equal(result.parameters.areaScope, 'SYSTEMS');
  assert.ok(result.parameters.batch.every((entry) => entry.factKeys.length === 1 && entry.factKeys[0].startsWith('systems.')), 'one question per fact, all about this area');
  assert.ok(result.parameters.batch.length > 1);
  const [request] = result.captureRequests;
  assert.equal(request.captureKey, 'PROPERTY_AREA_BATCH');
  assert.equal(request.classification, 'WORKFLOW_INPUT', 'a form submit is a proposal, not a write');
  assert.equal(request.skippable, false);
  assert.equal(request.presentation, 'FORM');
  assert.deepEqual(request.inputSchema.groups.map((group) => group.title), ['Heating and cooling', 'Water heater', 'Water and sewer', 'Solar and fireplace']);
  assert.deepEqual(request.inputSchema.groups.flatMap((group) => group.fieldKeys), request.inputSchema.fields.map((field) => field.key));
  assert.ok(request.inputSchema.fields.every((field) => field.required === false), 'nobody has to know everything');
  assert.equal(request.expectedContextVersion, result.contextVersion);
  assert.match(request.helpText, /leave the rest blank/i);
  assert.equal(result.blocks[0].id, 'area-capture-progress');
  assert.match(result.blocks[0].title, /Home systems: \d+ details? left to answer/);
  assert.equal(captureCalls.length, 0);
});

test('the command works typed or with its declaration dropped; words that name no area, other operations and mismatched rows stay closed', async () => {
  assert.equal(resolveAskOperation('Fill in the missing structure details.').operationId, 'PROPERTY_CONTEXT_AREA_CAPTURE');
  const recovered = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope(undefined, 'Fill in the missing structure details.'));
  assert.equal(recovered.status, 'NEEDS_CONTEXT');
  assert.equal(recovered.parameters.areaScope, 'STRUCTURE');
  for (const [launchContext, message] of [
    [undefined, 'fill in my missing details'], [{ ...declared, operationId: 'PROPERTY_SUMMARY' }, MESSAGE],
    [declared, 'fill in my missing details'], [declared, 'Fill in the missing financial details.'], [{ ...declared, entityId: 'STRUCTURE' }, MESSAGE],
  ]) {
    const result = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope(launchContext, message));
    assert.equal(result.reasonCode, 'ASK_AREA_CAPTURE_NOT_DIRECTLY_ROUTABLE', JSON.stringify([launchContext, message]).slice(0, 80));
    assert.equal(result.captureRequests, undefined);
  }
  accessRole = 'VIEWER';
  const blocked = await start();
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.captureRequests, undefined);
});

test('answering that there is no private outdoor space does not ask Outdoor space details again', async () => {
  facts = {
    'exterior.hasPrivateOutdoorSpace': { key: 'exterior.hasPrivateOutdoorSpace', state: 'KNOWN', value: false },
    'exterior.outdoorSpaceTypes': { key: 'exterior.outdoorSpaceTypes', state: 'KNOWN', value: [] },
    ...Object.fromEntries([
      'responsibility.roof', 'responsibility.buildingExterior', 'responsibility.treesShrubs',
      'responsibility.drivewayWalkways', 'responsibility.deckPatioBalcony', 'responsibility.plumbing',
      'responsibility.hvac', 'responsibility.commonSafety', 'responsibility.snowIce',
      'responsibility.pestControl', 'responsibility.sharedSystems',
    ].map((key) => [key, { key, state: 'KNOWN', value: 'OWNER' }])),
  };
  const result = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ ...declared, entityId: 'RESPONSIBILITY' }, 'Fill in the missing maintenance responsibility details.'));
  assert.equal(result.status, 'ANSWERED');
  assert.equal(result.reasonCode, 'AREA_CAPTURE_NO_MORE_QUESTIONS');
  assert.equal(result.captureRequests, undefined);
  assert.doesNotMatch(JSON.stringify(result), /Outdoor space details/i);
});

test('a refresh of an in-progress execution re-asks with ITS OWN stored skips and never resets them; without stored state it is not routable', async () => {
  models.askExecution.findFirst = async () => ({ parametersJson: { areaScope: 'SYSTEMS', skipFactKeys: HVAC_FACTS, sourceExecutionId: 'summary-1' } });
  const refreshed = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ surface: 'ASK_REFRESH', sourceExecutionId: 'area-exec' }));
  assert.equal(refreshed.status, 'NEEDS_CONTEXT');
  assert.ok(!refreshed.parameters.batch.some((entry) => HVAC_FACTS.includes(entry.factKeys[0])), 'what was skipped stays skipped');
  assert.deepEqual(refreshed.parameters.skipFactKeys, HVAC_FACTS);
  models.askExecution.findFirst = async () => null;
  const none = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ surface: 'ASK_REFRESH', sourceExecutionId: 'area-exec' }));
  assert.equal(none.reasonCode, 'ASK_AREA_CAPTURE_NOT_DIRECTLY_ROUTABLE');
});

test('a valid answer builds a review card naming the property, every fact and every area, and writes nothing', async () => {
  const card = await reviewedCard();
  assert.equal(card.status, 'NEEDS_CONFIRMATION');
  assert.equal(card.reasonCode, 'AREA_CAPTURE_CONFIRMATION_REQUIRED');
  assert.equal(card.confirmation.confirmLabel, 'Save area details');
  const rows = Object.fromEntries(card.confirmation.fields.map((field) => [field.label, field.value]));
  assert.equal(rows.Property, '1 Main St, Austin');
  assert.equal(rows['Left blank for now'], undefined);
  assert.ok(card.confirmation.fields.length > 5, 'the review includes the whole area, not only the first capture group');
  assert.equal(card.parameters.areaCapture.scope, 'SYSTEMS');
  assert.equal(card.parameters.confirmationVersion, 1);
  assert.equal(card.captureRequests[0].captureKey, 'PROPERTY_AREA_BATCH', 'the complete form is kept so the area can be changed');
  assert.deepEqual(card.captureRequests[0].currentAnswer, card.parameters.areaCapture.captures.reduce((all, item) => ({ ...all, [`${item.slot}__value`]: item.answer.value }), {}), 'with what was entered');
  assert.equal(captureCalls.length, 0);
});

test('the area batch rejects incomplete or client-invented fields and writes nothing', async () => {
  const prompt = await start();
  assert.equal(await codeOf(submit(prompt, {})), 'ASK_CAPTURE_VALIDATION_ERROR');
  assert.equal(await codeOf(submit(prompt, { ...batchAnswer(prompt), skipFactKeys: ['core.yearBuilt'] })), 'ASK_CAPTURE_VALIDATION_ERROR');
  assert.equal(captureCalls.length, 0, 'review preparation writes nothing');
});

test('a stale version, a question that is no longer current, an invalid answer and a missing permission are all refused without writing', async () => {
  const prompt = await start();
  assert.equal(await codeOf(submit(prompt, hvacAnswer, { submitted: { expectedContextVersion: 'ctx-old' } })), 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(await codeOf(submit(prompt, hvacAnswer, { submitted: { requirementId: 'someone-elses' } })), 'ASK_CAPTURE_NOT_ACTIVE');
  assert.equal(await codeOf(submit(prompt, hvacAnswer, { skip: HVAC_FACTS })), 'ASK_CAPTURE_NOT_ACTIVE', 'the question was skipped, so it is not the current one');
  assert.equal(await codeOf(submit(prompt, { c0__value: 'NOT_A_REAL_TYPE' })), 'ASK_CAPTURE_VALIDATION_ERROR');
  assert.equal(await codeOf(submit(prompt, {})), 'ASK_CAPTURE_VALIDATION_ERROR');
  accessRole = 'VIEWER';
  assert.equal(await codeOf(submit(prompt, hvacAnswer)), 'ASK_PERMISSION_REQUIRED');
  assert.equal(captureCalls.length, 0);
});

test('a security-sensitive form needs the sensitive-data confirmation before a review is offered', async () => {
  const prompt = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ ...declared, entityId: 'SAFETY' }, 'Fill in the missing safety details.'));
  assert.equal(prompt.captureRequests[0].sensitivity, 'SECURITY');
  const answer = batchAnswer(prompt);
  const args = (confirmed) => ['u1', 'p1', 'SAFETY', new Set(), null, { requirementId: prompt.captureRequests[0].requirementId, captureKey: prompt.captureRequests[0].captureKey, answer, expectedContextVersion: prompt.contextVersion, sensitiveDataConfirmed: confirmed }, new Set(), prompt.parameters.batch];
  assert.equal(await codeOf(areaCaptureSubmitResult(...args(false))), 'ASK_CAPTURE_CONFIRMATION_REQUIRED');
  assert.equal((await areaCaptureSubmitResult(...args(true))).status, 'NEEDS_CONFIRMATION');
});

test('confirming writes the reviewed area batch with the server-held scope and a per-execution idempotency key', async () => {
  const card = await reviewedCard();
  const { result, artifactType } = await confirm(card.parameters);
  assert.equal(captureCalls.length, 1);
  const { input } = captureCalls[0];
  assert.equal(input.scope, 'SYSTEMS');
  assert.deepEqual(input.skipFactKeys, []);
  assert.equal(input.captures.length, card.parameters.areaCapture.captures.length);
  assert.equal(input.expectedContextVersion, 'ctx-1');
  assert.equal(input.idempotencyKey, `ask-area-${createHash('sha256').update('area-exec:batch:SYSTEMS:1').digest('hex').slice(0, 40)}`);
  assert.equal(result.reasonCode, 'AREA_CAPTURE_SAVED');
  assert.equal(result.blocks[0].title, 'Home systems details saved');
  assert.deepEqual(result.blocks[0].actions, [], 'the saved receipt must not navigate out of Ask');
  assert.deepEqual(result.blocks[0].details, card.parameters.areaCapture.rows);
  assert.deepEqual(result.blocks[1].actions.map((action) => [action.label, action.operationId]), [['Continue with Home systems', 'PROPERTY_CONTEXT_AREA_CAPTURE']], 'remaining questions continue through the inline capture workflow only');
  assert.equal(artifactType, 'PROPERTY_CONTEXT');
});

test('a retry after a lost response is reported as already saved', async () => {
  const card = await reviewedCard();
  models.propertyContextCaptureReceipt.findUnique = async () => ({ id: 'r1', result: { captureId: 'cap-1' } });
  const { result } = await confirm(card.parameters);
  assert.equal(result.blocks[0].title, 'Already saved');
  assert.match(result.blocks[0].description, /nothing was written again/);
});

test('confirm maps a stale record, a rejected answer and a missing permission to clear refusals, and rejects invalid stored input', async () => {
  const card = await reviewedCard();
  captureError = new captureModule.PropertyContextVersionConflictError({});
  assert.equal(await codeOf(confirm(card.parameters)), 'ASK_CONTEXT_VERSION_CONFLICT');
  captureError = new Error('Capture requirement is no longer active.');
  assert.equal(await codeOf(confirm(card.parameters)), 'ASK_CONTEXT_VERSION_CONFLICT');
  captureError = new captureModule.PropertyContextCaptureValidationError('bad');
  assert.equal(await codeOf(confirm(card.parameters)), 'ASK_INVALID_CONFIRMATION_EDIT');
  captureError = new Error('db down');
  assert.equal(await codeOf(confirm(card.parameters)), 'NO_CODE:db down');
  captureError = null;
  for (const bad of [{}, { ...card.parameters, areaCapture: { ...card.parameters.areaCapture, scope: 'FINANCIAL' } }, { ...card.parameters, areaCapture: { ...card.parameters.areaCapture, extra: 1 } }, { ...card.parameters, areaScope: undefined }]) {
    assert.equal(await codeOf(confirm(bad)), 'ASK_CONFIRMATION_NOT_ACTIVE');
  }
  accessRole = 'VIEWER';
  assert.equal(await codeOf(confirm(card.parameters)), 'ASK_PERMISSION_REQUIRED');
});

test('the end state never claims the area is done: it says no more questions THIS SESSION and reports what is still incomplete and what needs another surface', async () => {
  const everything = ['systems.heatingType', 'systems.coolingType', 'responsibility.hvac', 'systems.waterHeaterType', 'systems.hvacInstallYear', 'systems.waterHeaterInstallYear', 'systems.waterSource', 'systems.sewerSystem', 'systems.hasSolar', 'systems.hasFireplace'];
  models.askExecution.findFirst = async () => ({ parametersJson: { areaScope: 'SYSTEMS', skipFactKeys: everything, sourceExecutionId: null } });
  const terminal = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ surface: 'ASK_REFRESH', sourceExecutionId: 'area-exec' }));
  assert.equal(terminal.status, 'ANSWERED');
  assert.equal(terminal.reasonCode, 'AREA_CAPTURE_NO_MORE_QUESTIONS');
  const summary = terminal.blocks.find((block) => block.id === 'area-capture-progress');
  assert.equal(summary.title, 'That’s all for home systems for now');
  assert.doesNotMatch(`${summary.title} ${summary.body}`, /all done|complete!|fully complete/i);
  assert.match(summary.body, /left blank or marked not sure/);
  assert.match(summary.body, /cannot be filled in here/);
  assert.match(summary.body, /Installed system types \(from your inventory\)/);
  assert.equal(summary.actions.some((action) => action.id === 'continue-area-capture'), false, 'nothing left to continue with in this area');
  // Other areas with open details are offered next, so the homeowner is never left at a dead end.
  assert.ok(summary.actions.every((action) => /^next-area-capture-(?!systems$)/.test(action.id)), 'only other areas are offered');
  assert.ok(summary.actions.length <= 3);
});

test('"Continue" from a receipt carries that workflow\'s skips; a start from anywhere else or for another scope begins with none', async () => {
  const stored = { areaScope: 'SYSTEMS', skipFactKeys: HVAC_FACTS, sourceExecutionId: null };
  let asked;
  models.askExecution.findFirst = async (args) => { asked = args.where; return { parametersJson: stored }; };
  const carried = await start({ ...declared, sourceExecutionId: 'receipt-exec' });
  assert.deepEqual(carried.parameters.skipFactKeys, HVAC_FACTS);
  assert.deepEqual(asked, { id: 'receipt-exec', userId: 'u1', propertyId: 'p1', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE' }, 'only this user\'s own area execution on this property can supply skips');
  models.askExecution.findFirst = async () => ({ parametersJson: { ...stored, areaScope: 'STRUCTURE' } });
  assert.deepEqual((await start({ ...declared, sourceExecutionId: 'receipt-exec' })).parameters.skipFactKeys, [], 'another scope\'s skips are not carried');
  models.askExecution.findFirst = async () => null;
  assert.deepEqual((await start({ ...declared, sourceExecutionId: 'summary-1' })).parameters.skipFactKeys, [], 'a fresh click from the row starts with no skips');
});

test('row actions: contributors get the area flow for an incomplete area, the rooms and inventory rows reuse the Add actions, viewers and complete or read-only areas get none', () => {
  const [area] = areaCaptureRowActions('STRUCTURE', true, 2);
  assert.deepEqual([area.operationId, area.message, area.interactionType], ['PROPERTY_CONTEXT_AREA_CAPTURE', 'Fill in the missing structure details.', 'MUTATE_RECORD']);
  assert.deepEqual(areaCaptureRowActions('ROOMS', true, 1).map((action) => [action.operationId, action.message]), [['ROOM_CREATE', 'Add a room to my home record.']]);
  assert.deepEqual(areaCaptureRowActions('INVENTORY', true, 1).map((action) => [action.operationId, action.message]), [['INVENTORY_ITEM_CREATE', 'Add an item to my home inventory.']]);
  assert.equal(areaCaptureRowActions('STRUCTURE', false, 2), undefined);
  assert.equal(areaCaptureRowActions('STRUCTURE', true, 0), undefined);
  for (const readOnly of ['FINANCIAL', 'RISK', 'COVERAGE', 'SALE_PREP']) assert.equal(areaCaptureRowActions(readOnly, true, 3), undefined, readOnly);
});

const { AskConfirmationSchema, AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { PROPERTY_AREA_CAPTURE_SCOPES } = require('../../src/modules/propertyContext/catalog/featureRequirementRegistry.ts');
const { AREA_CAPTURE_MESSAGES } = require('../../src/services/ask/support/capture.ts');
const startArea = (scope) => capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ ...declared, entityId: scope }, AREA_CAPTURE_MESSAGES[scope]));
const submitArea = (scope, prompt, answer) => areaCaptureSubmitResult('u1', 'p1', scope, new Set(prompt.parameters.skipFactKeys), null, {
  requirementId: prompt.captureRequests[0].requirementId, captureKey: 'PROPERTY_AREA_BATCH', answer, expectedContextVersion: prompt.contextVersion, sensitiveDataConfirmed: true,
}, new Set(), prompt.parameters.batch);
const keyFor = (prompt, factKey) => prompt.parameters.batch.find((entry) => entry.factKeys[0] === factKey).slot + '__value';

for (const scope of PROPERTY_AREA_CAPTURE_SCOPES) {
  test(`every ${scope} detail can be filled in at once, reviewed and saved, and both can be shown`, async () => {
    const prompt = await startArea(scope);
    const [request] = prompt.captureRequests;
    assert.doesNotMatch(`${request.title} ${request.question}`, /details details/i);
    const labels = request.inputSchema.fields.map((field) => field.label);
    assert.equal(new Set(labels).size, labels.length, 'no two questions share a name');
    assert.doesNotMatch(labels.join('|'), /\bHas\b|Hvac|Sq Ft|\bIn [A-Z]/);
    const answer = Object.fromEntries(request.inputSchema.fields.map((field) => [field.key, field.inputSchema.type === 'SINGLE_SELECT' && field.label === 'Foundation' ? 'BASEMENT' : field.label === 'ZIP code' ? '08536' : field.label === 'Time zone' ? 'America/New_York' : valueFor(field.inputSchema)]));
    const card = await submitArea(scope, prompt, answer);
    assert.equal(card.status, 'NEEDS_CONFIRMATION');
    assert.equal(card.parameters.areaCapture.captures.length, request.inputSchema.fields.length);
    const shown = AskConfirmationSchema.safeParse(card.confirmation);
    assert.ok(shown.success, JSON.stringify(shown.error?.issues));
    const { result } = await confirm(card.parameters);
    for (const block of result.blocks) assert.ok(AskPresentationBlockSchema.safeParse(block).success, `${block.id} can be shown`);
  });
}

test('what is left blank is stepped over, named on the review, and not asked again straight after saving', async () => {
  const prompt = await startArea('LOCATION');
  const card = await submitArea('LOCATION', prompt, { [keyFor(prompt, 'location.city')]: 'Plainsboro', [keyFor(prompt, 'location.inFloodZone')]: null });
  const rows = Object.fromEntries(card.confirmation.fields.map((field) => [field.label, field.value]));
  assert.equal(rows.City, 'Plainsboro');
  assert.equal(rows['Flood zone'], 'Not sure');
  assert.match(rows['Left blank for now'], /Hurricane zone/);
  const { result } = await confirm(card.parameters);
  const { input } = captureCalls[0];
  assert.deepEqual(input.captures.flatMap((item) => item.factKeys).sort(), ['location.city', 'location.inFloodZone']);
  assert.ok(input.skipFactKeys.includes('location.inHurricaneZone'));
  const progress = result.blocks.find((block) => block.id === 'area-capture-progress');
  assert.ok(!progress.actions.some((action) => action.id === 'continue-area-capture' && /inFloodZone/.test(JSON.stringify(action))));
  models.askExecution.findFirst = async () => ({ parametersJson: card.parameters });
  const next = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ ...declared, entityId: 'LOCATION', sourceExecutionId: 'receipt' }, AREA_CAPTURE_MESSAGES.LOCATION));
  assert.ok(!(next.parameters.batch ?? []).some((entry) => ['location.inFloodZone', 'location.inHurricaneZone'].includes(entry.factKeys[0])));
});

test('a question that depends on another is asked, and counted, only when it applies', async () => {
  const safety = await startArea('SAFETY');
  const backup = safety.captureRequests[0].inputSchema.fields.find((field) => field.label === 'Sump pump backup');
  assert.deepEqual(backup.when, { fieldKey: keyFor(safety, 'safety.hasSumpPump'), operator: 'EQUALS', value: true });
  const card = await submitArea('SAFETY', safety, { [keyFor(safety, 'safety.hasSumpPump')]: false });
  assert.deepEqual(card.parameters.areaCapture.captures.map((item) => item.factKeys[0]), ['safety.hasSumpPump']);
  assert.doesNotMatch(card.confirmation.fields.at(-1).value, /Sump pump backup/, 'a question that was never shown was not left blank');
  facts['safety.hasSumpPump'] = { key: 'safety.hasSumpPump', state: 'KNOWN', value: false };
  facts['exterior.hasPrivateOutdoorSpace'] = { key: 'exterior.hasPrivateOutdoorSpace', state: 'KNOWN', value: false };
  assert.ok(!(await startArea('SAFETY')).parameters.batch.some((entry) => entry.factKeys[0] === 'safety.hasSumpPumpBackup'));
  assert.deepEqual((await startArea('EXTERIOR')).captureRequests[0].inputSchema.fields.map((field) => field.label), ['Lot size', 'Driveway', 'Drainage problems']);
});

test('years, counts and sizes read naturally, and a year that has not happened is refused', async () => {
  const prompt = await startArea('CORE');
  const at = (factKey) => keyFor(prompt, factKey);
  const card = await submitArea('CORE', prompt, { [at('core.yearBuilt')]: 2004, [at('core.propertySizeSqFt')]: 2400, [at('core.bedrooms')]: 3, [at('core.bathrooms')]: 2.5 });
  const rows = Object.fromEntries(card.confirmation.fields.map((field) => [field.label, field.value]));
  assert.deepEqual([rows['Year built'], rows['Living area'], rows.Bedrooms, rows.Bathrooms], ['2004', '2,400 sq ft', '3', '2.5']);
  await assert.rejects(submitArea('CORE', prompt, { [at('core.yearBuilt')]: 2099 }), /Year built: .*above/);
  const location = await startArea('LOCATION');
  await assert.rejects(submitArea('LOCATION', location, { [keyFor(location, 'location.zipCode')]: 'abc' }), (error) => /^ZIP code: /.test(error.message) && !/"code"/.test(error.message));
});

test('a review that cannot be shown gives the form back with what was entered', async () => {
  const { mapPersistedExecution } = require('../../src/services/ask/support/executionState.ts');
  const prompt = await start();
  const answer = batchAnswer(prompt);
  const card = await submit(prompt, answer);
  const stored = (fields) => ({
    id: 'e1', sessionId: 's1', message: MESSAGE, status: 'NEEDS_CONFIRMATION', reasonCode: null, propertyId: 'p1', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE', operationVersion: '1.0',
    intentFamily: 'COMMAND', contextVersion: 'ctx-1', launchContextJson: {}, parametersJson: null, skillId: null, skillVersion: null, skillDomain: null, createdAt: EXEC_CREATED, updatedAt: EXEC_CREATED,
    resultJson: { schemaVersion: '1.0', blocks: card.blocks, captureRequests: card.captureRequests, confirmation: { ...card.confirmation, fields }, clarification: null, suggestions: [] },
  });
  const property = { id: 'p1', label: 'Main' };
  assert.equal(mapPersistedExecution(stored(card.confirmation.fields), property).status, 'NEEDS_CONFIRMATION');
  const broken = mapPersistedExecution(stored([{ label: 'No value' }]), property);
  assert.equal(broken.status, 'NEEDS_CONTEXT');
  assert.equal(broken.confirmation, null);
  assert.equal(broken.blocks[0].title, 'We couldn’t prepare your review');
  assert.deepEqual(broken.captureRequests[0].currentAnswer, answer);
});

test('the flood-zone question says what the map shows at the address, on the form and again beside the review, and fills nothing in', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async (url) => ({ ok: true, json: async () => (url.includes('census.gov')
    ? { result: { addressMatches: [{ coordinates: { x: -74.5, y: 40.3 }, addressComponents: { zip: '08536' } }] } }
    : { features: [{ attributes: { FLD_ZONE: 'AE', SFHA_TF: 'T' } }] }) });
  models.property = { findUnique: async () => ({ name: null, address: '77 River Rd', city: 'Plainsboro', state: 'NJ', zipCode: '08536' }) };
  const prompt = await startArea('LOCATION');
  const flood = (result) => result.captureRequests[0].inputSchema.fields.find((field) => field.key === keyFor(prompt, 'location.inFloodZone'));
  assert.match(flood(prompt).helpText, /high-risk flood zone \(AE\), so this is likely Yes/);
  assert.equal(prompt.captureRequests[0].currentAnswer, undefined);
  const card = await submitArea('LOCATION', prompt, { [keyFor(prompt, 'location.city')]: 'Plainsboro' });
  assert.equal(flood(card).helpText, flood(prompt).helpText);
  assert.match(card.confirmation.fields.find((field) => field.label === 'Left blank for now').value, /Flood zone/);

  global.fetch = async () => { throw new Error('offline'); };
  models.property = { findUnique: async () => ({ name: null, address: '78 River Rd', city: 'Plainsboro', state: 'NJ', zipCode: '08536' }) };
  assert.equal(flood(await startArea('LOCATION')).helpText, undefined);
});

test('the roof and equipment cannot be older than the home: the form says from which year, and an earlier one is refused', async () => {
  models.property = { findUnique: async () => ({ name: null, address: '1 Main St', city: 'Austin', yearBuilt: 1994 }) };
  const prompt = await startArea('STRUCTURE');
  const roof = keyFor(prompt, 'structure.roofReplacementYear');
  const field = prompt.captureRequests[0].inputSchema.fields.find((entry) => entry.key === roof);
  assert.equal(field.inputSchema.min, 1994);
  assert.equal(field.inputSchema.max, new Date().getFullYear());
  await assert.rejects(submitArea('STRUCTURE', prompt, { [roof]: 1700 }), (error) => error.code === 'ASK_CAPTURE_VALIDATION_ERROR' && /Roof replaced in: this home was built in 1994, so enter 1994 or later\./.test(error.message));
  assert.equal((await submitArea('STRUCTURE', prompt, { [roof]: 1994 })).status, 'NEEDS_CONFIRMATION');
  models.property = { findUnique: async () => ({ name: null, address: '1 Main St', city: 'Austin', yearBuilt: null }) };
  const unknown = await startArea('STRUCTURE');
  assert.equal(unknown.captureRequests[0].inputSchema.fields.find((entry) => entry.key === roof).inputSchema.min, 1600);
  assert.equal(captureCalls.length, 0);
});

test('asking in words to fill in an area opens that area; questions and other requests do not', async () => {
  const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
  const { isAskOperationDiscoverableForAudience } = require('../../src/services/ask/askAudiencePolicy.ts');
  const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
  const eligibleOperationIds = Object.values(ASK_OPERATION_DEFINITIONS).filter(({ operationId, version }) => isAskOperationDiscoverableForAudience({ operationId, operationVersion: version, accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode: 'UNKNOWN' })).map(({ operationId }) => operationId);
  const route = (message) => resolveAskRoutingCascade(message, { propertyId: 'p1', eligibleOperationIds }).operation.operationId;
  for (const [message, scope] of [
    ['Fill in the missing structure details', 'STRUCTURE'], ['fill in missing location details', 'LOCATION'], ['Please complete the missing safety information for my home.', 'SAFETY'],
    ['Add the missing home systems details', 'SYSTEMS'], ['Fill out my missing maintenance responsibility details', 'RESPONSIBILITY'], ['add the missing exterior info to my home record', 'EXTERIOR'],
  ]) {
    assert.equal(route(message), 'PROPERTY_CONTEXT_AREA_CAPTURE', message);
    const opened = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ surface: 'MOBILE_ASK' }, message));
    assert.equal(opened.parameters?.areaScope, scope, message);
  }
  for (const message of ['What structure details are missing?', 'Add the missing smoke detector', 'Which details are missing from my warranty?', 'Add a location to my dishwasher', 'Fill in the missing permit details']) {
    assert.notEqual(route(message), 'PROPERTY_CONTEXT_AREA_CAPTURE', message);
  }
  assert.equal(captureCalls.length, 0);
});

// Home review 2026-12-30: what was already recorded could be read but not changed from the app.
const EDIT = 'Edit my home systems details.';
const known = (values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { key, state: 'KNOWN', value }]));
const openEdit = () => capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope({ surface: 'MOBILE_ASK', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE', sourceExecutionId: 'summary-1' }, EDIT));
const submitEdit = (prompt, answer) => areaCaptureSubmitResult('u1', 'p1', 'SYSTEMS', new Set(), 'summary-1', {
  requirementId: prompt.captureRequests[0].requirementId, captureKey: prompt.captureRequests[0].captureKey, answer, expectedContextVersion: prompt.contextVersion, sensitiveDataConfirmed: false,
}, new Set(), prompt.parameters.batch, true);

test('editing an area opens with what is recorded, reviews only what changed, and saves only that', async () => {
  facts = known({ 'systems.heatingType': 'FURNACE', 'systems.hasSolar': false });
  const prompt = await openEdit();
  assert.equal(prompt.status, 'NEEDS_CONTEXT');
  assert.equal(prompt.parameters.edit, true);
  const [request] = prompt.captureRequests;
  assert.equal(request.title, 'Edit home systems details');
  const slotFor = (factKey) => `${prompt.parameters.batch.find((entry) => entry.factKeys[0] === factKey).slot}__value`;
  assert.equal(request.currentAnswer[slotFor('systems.heatingType')], 'FURNACE');
  assert.equal(request.currentAnswer[slotFor('systems.hasSolar')], false);
  assert.equal(await codeOf(submitEdit(prompt, request.currentAnswer)), 'ASK_CAPTURE_VALIDATION_ERROR', 'an untouched form saves nothing');
  const card = await submitEdit(prompt, { ...request.currentAnswer, [slotFor('systems.hasSolar')]: true, [slotFor('systems.heatingType')]: null });
  assert.equal(card.status, 'NEEDS_CONFIRMATION');
  AskConfirmationSchema.parse(card.confirmation);
  assert.deepEqual(card.parameters.areaCapture.captures.map((entry) => entry.factKeys), [['systems.hasSolar']]);
  assert.ok(card.confirmation.fields.some((field) => /→/.test(field.value)), 'the review shows before and after');
  assert.match(card.confirmation.fields.find((field) => field.label === 'Left blank, so not changed').value, /./, 'an emptied detail is said to be kept');
  const saved = await confirm(card.parameters);
  assert.equal(saved.result.status, 'COMPLETED');
  assert.equal(saved.result.blocks[1].id, 'area-edit');
  assert.equal(saved.result.blocks[1].actions.length, PROPERTY_AREA_CAPTURE_SCOPES.length - 1);
});

test('every edit message opens its own area, typed or pressed', async () => {
  const { AREA_EDIT_MESSAGES } = require('../../src/services/ask/support/capture.ts');
  for (const scope of PROPERTY_AREA_CAPTURE_SCOPES) {
    assert.equal(resolveAskOperation(AREA_EDIT_MESSAGES[scope]).operationId, 'PROPERTY_CONTEXT_AREA_CAPTURE', scope);
    const result = await capabilityInvoke('PROPERTY_CONTEXT_AREA_CAPTURE', envelope(undefined, AREA_EDIT_MESSAGES[scope]));
    assert.equal(result.parameters.areaScope, scope);
  }
});
