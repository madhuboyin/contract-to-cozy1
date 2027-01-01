const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register/transpile-only');

// "Find a Document" steps 2 and 3: adding from a list that already has documents, editing a document's details, linking it to an item from its own row, and the
// plain states. No database, browser or native module.
const sharpPath = require.resolve('sharp');
require.cache[sharpPath] = { id: sharpPath, filename: sharpPath, loaded: true, exports: () => { throw new Error('sharp is stubbed in tests'); }, children: [], paths: [] };

const prismaModule = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { homeRecordsService } = require('../../src/services/homeRecords.service.ts');
const { validateAskSemanticAnswerRelevance } = require('../../src/services/ask/askSemanticAnswerValidator.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { HOME_RECORD_MESSAGES, parseHomeRecordAnswer } = require('../../src/services/ask/support/homeRecordStateCommand.ts');
const { homeRecordStateResult } = require('../../src/services/ask/handlers/homeRecordStateCommands.handler.ts');
const { RECORD_LINK_LAUNCH_MESSAGE, InventoryRecordLinkAnswerSchema } = require('../../src/services/ask/support/inventoryRecordLink.ts');
const { inventoryRecordLinkResult } = require('../../src/services/ask/handlers/inventoryRecordLink.handler.ts');
const { OPERATION_SPECIFIC_CONTINUATION_RECIPES } = require('../../src/services/ask/suggestedActions/operationSpecificContinuationRecipes.ts');

const T = new Date('2026-12-01T00:00:00Z');
const record = (id, recordType, extra = {}) => ({
  id, title: `Record ${id}`, description: null, recordType, sensitivity: 'STANDARD', visibility: 'HOUSEHOLD', lifecycleStatus: 'ACTIVE', createdAt: T, updatedAt: T,
  verificationStatus: 'UNVERIFIED', verificationNotes: null, verifiedAt: null, needsReview: false, expiryStatus: null, effectiveFrom: null, effectiveTo: null, versions: [], ...extra,
});
const real = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess, list: homeRecordsService.list, get: homeRecordsService.get, set: homeRecordsService.setDetails };
let records; let saved;
function install(list, role = 'OWNER', items = []) {
  records = list; saved = [];
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
  homeRecordsService.list = async (_p, _r, options) => (options?.lifecycleStatus && options.lifecycleStatus !== 'ACTIVE' ? [] : records);
  homeRecordsService.get = async (_p, id) => { const found = records.find((r) => r.id === id); if (!found) throw new Error('none'); return found; };
  homeRecordsService.setDetails = async (input) => { saved.push(input); };
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'propertyRecord') return { count: async () => 0, findMany: async () => records };
    if (model === 'inventoryItem') return { findMany: async () => items };
    return { findMany: async () => [], findFirst: async () => null, updateMany: async () => ({ count: 0 }) };
  } });
}
test.afterEach(() => { prismaModule.prisma = real.prisma; propertyAccess.resolvePropertyAccess = real.access; homeRecordsService.list = real.list; homeRecordsService.get = real.get; homeRecordsService.setDetails = real.set; });
const documents = (message = 'Show my documents') => capabilityInvoke('DOCUMENT_LOOKUP', { userId: 'u1', propertyId: 'p1', message });
const summaryOf = (result) => result.blocks.find((b) => b.type === 'SUMMARY');

// The executor attaches the source's own evidence before the check.
const { completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const withEvidence = (result) => ({ ...result, parameters: { ...result.parameters, answerTrustEvidence: { schemaVersion: '1.0', sources: [completedAskAuthoritativeSourceEvidence('DOCUMENT_LOOKUP', new Date().toISOString())] } } });

test('a home with documents can be given another one, except by a viewer, and the action survives the answer check', async () => {
  for (const message of ['Show my documents', 'Show documents named “zebra”']) {
    install([record('a', 'RECEIPT')]);
    const result = await documents(message);
    const [add] = summaryOf(result).actions;
    assert.deepEqual([add.id, add.interactionType, add.message], ['document-add', 'OPEN_FILE_INTAKE', undefined], message);
    for (const block of result.blocks) AskPresentationBlockSchema.parse(block);
    const checked = validateAskAnswerTrust({ question: message, operationId: 'DOCUMENT_LOOKUP', propertyId: 'p1', householdRole: 'OWNER', result: withEvidence(result) });
    assert.ok(JSON.stringify(checked.result.blocks).includes('"document-add"'), message + JSON.stringify(checked).slice(0, 1500));
  }
  install([record('a', 'RECEIPT')], 'VIEWER');
  assert.deepEqual(summaryOf(await documents()).actions, []);
});

test('a saved file nobody has checked is not a warning; details waiting to be checked are', async () => {
  install([record('a', 'RECEIPT')]);
  assert.equal(summaryOf(await documents()).tone, 'DEFAULT');
  install([record('a', 'RECEIPT', { needsReview: true })]);
  const asked = summaryOf(await documents());
  assert.equal(asked.tone, 'CAUTION');
  assert.equal(asked.body, '1 has details to check.');
});

test('a document says what file it is and who can open it; editing comes first', async () => {
  install([record('a', 'RECEIPT', { visibility: 'OWNER_ONLY', currentVersion: { mimeType: 'application/pdf', originalFileName: 'a.pdf', availability: 'AVAILABLE' } })]);
  const row = (await documents()).blocks.find((b) => b.type === 'GROUPED_LIST').sections[0].items[0];
  assert.ok(row.meta.includes('PDF') && row.meta.includes('only owners'));
  assert.deepEqual(row.actions.map((a) => a.id), ['home-record-details', 'home-record-link-item', 'home-record-verification', 'home-record-archive', 'home-record-options']);
  for (const action of row.actions) assert.equal(isAskActionApplicable({ action, operationId: 'DOCUMENT_LOOKUP', propertyId: 'p1', householdRole: 'OWNER', authoritativeSourceAvailable: true }), true, action.id);
});

test('an empty home is not sent to check what was read from its documents', async () => {
  install([]);
  const result = await documents();
  assert.equal(result.reasonCode, 'NO_DOCUMENTS_ON_FILE');
  assert.deepEqual(OPERATION_SPECIFIC_CONTINUATION_RECIPES.DOCUMENT_LOOKUP.find((r) => r.operationId === 'DOCUMENT_PROMOTION_REVIEW').omitWhenResultReason, ['NO_DOCUMENTS_ON_FILE']);
});

const details = (id, answer) => homeRecordStateResult('u1', 'p1', { kind: 'DETAILS', entityId: id, sourceExecutionId: null }, answer);
const fields = (result) => result.captureRequests[0].inputSchema.fields.map((f) => f.key);
test('the details form holds what is recorded; type and audience appear only when they can change', async () => {
  install([record('a', 'RECEIPT', { effectiveTo: new Date('2027-05-01T12:00:00Z') }), record('read', 'WARRANTY', { versions: [{ extractedFacts: [{}] }] })]);
  const form = await details('a');
  assert.deepEqual(fields(form), ['title', 'recordType', 'effectiveFrom', 'effectiveTo', 'visibility']);
  assert.deepEqual(form.captureRequests[0].currentAnswer, { title: 'Record a', recordType: 'RECEIPT', effectiveTo: { precision: 'EXACT_DATE', value: '2027-05-01' }, visibility: 'HOUSEHOLD' });
  assert.equal(parseHomeRecordAnswer('DETAILS', form.captureRequests[0].currentAnswer).success, true, 'the form sends back what it was given');
  assert.equal(validateAskSemanticAnswerRelevance({ question: HOME_RECORD_MESSAGES.DETAILS, operationId: 'HOME_RECORD_STATE_COMMAND', result: form }).outcome, 'SKIPPED');
  assert.deepEqual(fields(await details('read')), ['title', 'effectiveFrom', 'effectiveTo', 'visibility']);
  install([record('a', 'RECEIPT')], 'CONTRIBUTOR');
  assert.deepEqual(fields(await details('a')), ['title', 'recordType', 'effectiveFrom', 'effectiveTo']);
});

test('the review names each change, a date taken away included; only what changed is written', async () => {
  install([record('a', 'OTHER', { effectiveTo: new Date('2027-05-01T12:00:00Z') })]);
  const same = await details('a', { title: 'Record a', recordType: 'OTHER', effectiveTo: '2027-05-01', visibility: 'HOUSEHOLD' });
  assert.equal(same.reasonCode, 'HOME_RECORD_DETAILS_UNCHANGED');
  const review = await details('a', { title: 'Dishwasher receipt', recordType: 'RECEIPT', visibility: 'OWNER_ONLY' });
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.deepEqual(review.confirmation.fields.map((f) => f.label), ['Name', 'Type', 'Expires or ends', 'Who can see it']);
  assert.equal(saved.length, 0);
  const execution = { id: 'e1', propertyId: 'p1', createdAt: new Date() };
  const command = getAskDomainCommandByOperation('HOME_RECORD_STATE_COMMAND');
  const done = await confirmCapabilityInvoke('HOME_RECORD_STATE_COMMAND', { userId: 'u1', execution, access: { role: 'OWNER' }, parameters: review.parameters, command });
  assert.equal(done.result.status, 'COMPLETED');
  assert.deepEqual(saved, [{ propertyId: 'p1', recordId: 'a', userId: 'u1', role: 'OWNER', title: 'Dishwasher receipt', recordType: 'RECEIPT', effectiveTo: null, visibility: 'OWNER_ONLY' }]);
});

test('linking from a document asks only for the item, and links that document', async () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, name: `Item ${i}`, category: 'APPLIANCE', updatedAt: T, room: null }));
  install([record('m', 'MANUAL'), record('other', 'RECEIPT')], 'OWNER', items);
  const form = await capabilityInvoke('INVENTORY_ITEM_RECORD_LINK', { userId: 'u1', propertyId: 'p1', message: RECORD_LINK_LAUNCH_MESSAGE, launchContext: { surface: 'ASK_PAGE', operationId: 'INVENTORY_ITEM_RECORD_LINK', entityType: 'PROPERTY_RECORD', entityId: 'm' } });
  assert.equal(form.status, 'NEEDS_CONTEXT');
  assert.deepEqual(fields(form), ['itemId']);
  assert.equal(form.captureRequests[0].inputSchema.fields[0].inputSchema.options.length, 40);
  assert.notEqual(validateAskSemanticAnswerRelevance({ question: RECORD_LINK_LAUNCH_MESSAGE, operationId: 'INVENTORY_ITEM_RECORD_LINK', result: form }).status, 'FAIL');
  const launch = form.parameters.recordLinkLaunch;
  const review = await inventoryRecordLinkResult('u1', 'p1', launch.request, { answer: InventoryRecordLinkAnswerSchema.parse({ itemId: 'i39' }), launch });
  assert.deepEqual([review.parameters.recordLinkItemId, review.parameters.recordLinkRecordId, review.parameters.recordLinkPurpose], ['i39', 'm', 'MANUAL']);
  const gone = await capabilityInvoke('INVENTORY_ITEM_RECORD_LINK', { userId: 'u1', propertyId: 'p1', message: RECORD_LINK_LAUNCH_MESSAGE, launchContext: { surface: 'ASK_PAGE', entityType: 'PROPERTY_RECORD', entityId: 'nope' } });
  assert.equal(gone.reasonCode, 'INVENTORY_RECORD_LINK_RECORD_UNAVAILABLE');
});
