const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Documents D-1 (FRD v1.135) on the canonical document inventory (FRD v1.136). The real registered `documents.lookup` handler runs against a
// stubbed Home Records list and a fake legacy table. Nothing here reads a document's contents: the answer states only what is recorded, and
// each row's facts come from its own store (a Home Record needs review or is expiring; a transitional legacy document has a verification status).
const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { homeRecordsService } = require('../../src/services/homeRecords.service.ts');
const { documentsCalmCopy, documentNameSearch } = require('../../src/services/ask/handlers/documents.handler.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');

const realPrisma = prismaModule.prisma;
const originalAccess = propertyAccess.resolvePropertyAccess;
const realList = homeRecordsService.list;
const record = (id, recordType, createdAt, extra = {}) => ({
  id, title: `Record ${id}`, description: null, recordType, sensitivity: 'STANDARD', visibility: 'HOUSEHOLD', lifecycleStatus: 'ACTIVE',
  createdAt: new Date(createdAt), updatedAt: new Date(createdAt), needsReview: false, expiryStatus: null, ...extra,
});
const legacy = (id, type, verificationStatus, createdAt = '2026-09-01') => ({ id, name: `Legacy ${id}`, type, description: null, verificationStatus, createdAt: new Date(createdAt), updatedAt: new Date(createdAt) });
let listCalls;
function install(records, legacyRows = [], role = 'VIEWER') {
  listCalls = [];
  homeRecordsService.list = async (propertyId, callerRole, options) => { listCalls.push({ propertyId, callerRole, options }); return records; };
  prismaModule.prisma = new Proxy({}, { get(_t, model) {
    if (model === 'then') return undefined;
    if (model === 'document') return { findMany: async () => legacyRows };
    // The legacy list leaves out documents already copied into Home Records, by checksum: none are copies in these homes.
    if (model === 'propertyRecordVersion') return { findMany: async () => [] };
    // The archived and trashed counts behind the view chips (FRD v1.463): none in these homes.
    if (model === 'propertyRecord') return { count: async () => 0 };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
}
test.afterEach(() => { prismaModule.prisma = realPrisma; propertyAccess.resolvePropertyAccess = originalAccess; homeRecordsService.list = realList; });
const run = () => capabilityInvoke('DOCUMENT_LOOKUP', { userId: 'u1', propertyId: 'p1', message: 'Show my documents' });
const summary = (result) => result.blocks.find((block) => block.id === 'document-lookup-summary');
const list = (result) => result.blocks.find((block) => block.id === 'document-lookup-groups');

test('the headline counts what is on file, and each chip states only a fact its own store records', () => {
  const copy = (overrides) => documentsCalmCopy({ total: 0, newest: null, truncatedKinds: 0, ...overrides });
  assert.equal(copy({ total: 12 }).headline, '12 documents on file.');
  assert.equal(copy({ total: 1 }).headline, '1 document on file.');
  assert.equal(copy({}).headline, 'No documents on file.');
  const full = copy({ total: 12, needsReview: 2, expired: 1, expiringSoon: 1, unverified: 3, rejected: 1, verified: 4, legacy: 8, newest: { name: 'Roof invoice', addedOn: 'Sep 3, 2026' } });
  assert.deepEqual(full.chips.map((chip) => chip.label), ['2 need review', '1 expired', '1 expiring soon', '3 not yet verified', '1 rejected', '4 verified']);
  assert.equal(full.supportLine, 'Most recent: Roof invoice, added Sep 3, 2026. 8 are still in the older Documents vault.');
  assert.match(copy({ total: 25, newest: { name: 'A', addedOn: null }, truncatedKinds: 1 }).supportLine, /Showing the most recent of each type/);
  assert.doesNotMatch(JSON.stringify(full).toLowerCase(), /complete|valid|accepted|approved|covered|legal|correct/);
});

test('a real answer reads Home Records with the caller\'s role, marks legacy rows transitional, and routes each row to its own detail', async () => {
  install([record('r1', 'INVOICE', '2026-09-03', { needsReview: true }), record('r2', 'DEED', '2026-09-02', { expiryStatus: 'EXPIRED' })], [legacy('l1', 'INVOICE', 'UNVERIFIED'), legacy('l2', 'ESTIMATE', 'VERIFIED', '2026-08-01')]);
  const result = await run();
  assert.deepEqual(listCalls, [{ propertyId: 'p1', callerRole: 'VIEWER', options: { lifecycleStatus: 'ACTIVE' } }]);
  assert.equal(summary(result).headline, '4 documents on file.');
  assert.deepEqual(summary(result).chips.map((chip) => chip.label), ['1 need review', '1 expired', '1 not yet verified', '1 verified']);
  assert.match(summary(result).supportLine, /2 are still in the older Documents vault\./);
  const items = list(result).sections.flatMap((section) => section.items);
  const byId = Object.fromEntries(items.map((item) => [item.id, item]));
  assert.equal(byId.r1.entityType, 'PROPERTY_RECORD');
  assert.equal(byId.l1.entityType, 'DOCUMENT');
  assert.ok(byId.l1.meta.includes('older vault') && !byId.r1.meta.includes('older vault'));
  // No row links to a desktop page (owner decision, 2026-10-10): a Home Record and a transitional legacy document both open inline.
  assert.ok(byId.r1.href === null && byId.l1.href === null);
  assert.equal(byId.r1.status, 'NEEDS_REVIEW');
  // One vocabulary for kinds: a Home Record invoice and a legacy invoice share a section.
  assert.equal(list(result).sections.find((section) => section.title === 'Invoices').count, 2);
  assert.deepEqual(list(result).actions, []);
  assert.equal(JSON.stringify(result).includes('/dashboard/'), false);
  assert.equal(result.blocks.at(-1).id, 'document-lookup-boundary');
  assert.match(result.blocks.at(-1).body, /Ask has not read or interpreted the documents themselves/);
});

test('with no legacy rows the answer says nothing about an older vault', async () => {
  install([record('r1', 'INVOICE', '2026-09-03')]);
  const result = await run();
  assert.equal(summary(result).headline, '1 document on file.');
  assert.doesNotMatch(summary(result).supportLine ?? '', /older Documents vault/);
});

test('the boundary survives the trust validator, and the handler emits no Open Home Records link for it to remove', async () => {
  install([record('r1', 'INVOICE', '2026-09-03')]);
  const raw = await run();
  const validated = validateAskAnswerTrust({
    question: 'Show my documents', operationId: 'DOCUMENT_LOOKUP', propertyId: 'p1',
    result: attachAskAuthoritativeSourceEvidence(raw, [completedAskAuthoritativeSourceEvidence('DOCUMENT_LOOKUP')]),
  });
  assert.deepEqual(summary(validated.result).actions.map((action) => action.id), []);
  assert.deepEqual(list(validated.result).actions.map((action) => action.id), []);
  assert.ok(validated.result.blocks.some((block) => block.id === 'document-lookup-boundary'));
  assert.ok(!validated.trust.reasonCodes.includes('INAPPLICABLE_ACTION_REMOVED'), 'nothing was left for the trust pass to strip');
});

test('an empty record offers the in-Ask file intake without a desktop link and states what the answer shows', async () => {
  install([], []);
  const result = await run();
  assert.equal(result.blocks[0].id, 'document-lookup-empty');
  assert.equal(result.blocks.at(-1).id, 'document-lookup-boundary');
  const validated = validateAskAnswerTrust({
    question: 'Show my documents', operationId: 'DOCUMENT_LOOKUP', propertyId: 'p1',
    result: attachAskAuthoritativeSourceEvidence(result, [completedAskAuthoritativeSourceEvidence('DOCUMENT_LOOKUP')]),
  });
  assert.deepEqual(validated.result.blocks[0].actions, [{
    id: 'document-add-first', label: 'Add your first document', interactionType: 'OPEN_FILE_INTAKE', style: 'PRIMARY',
  }]);
  assert.equal(JSON.stringify(validated.result).includes('/dashboard/'), false);
  assert.ok(!validated.trust.reasonCodes.includes('INAPPLICABLE_ACTION_REMOVED'));
});

test('a request that matches nothing and a full list link to no desktop page, and every row opens inline', async () => {
  install([record('r1', 'INVOICE', '2026-09-03')]);
  const ask = (message) => capabilityInvoke('DOCUMENT_LOOKUP', { userId: 'u1', propertyId: 'p1', message });
  const none = await ask('Show my verified documents');
  assert.equal(none.reasonCode, 'DOCUMENT_MATCH_NOT_FOUND');
  assert.deepEqual(none.blocks[0].actions, []);
  assert.equal(JSON.stringify(none).includes('/dashboard/'), false);
  const populated = await ask('Show my documents');
  assert.equal(JSON.stringify(populated).includes('/dashboard/'), false);
  for (const block of populated.blocks) for (const section of block.sections ?? []) for (const item of section.items) assert.equal(item.href, null, item.id);
});

test('every date on a row says what it is (FRD 1.649)', async () => {
  const day = (value) => new Date(`${value}T00:00:00.000Z`);
  install([
    record('gone', 'PERMIT', '2026-09-03T15:00:00Z', { expiryStatus: 'EXPIRED', effectiveTo: day('2026-01-02') }), record('soon', 'PERMIT', '2026-09-03T15:00:00Z', { expiryStatus: 'EXPIRING_SOON', effectiveTo: day('2027-02-03') }),
    record('fine', 'PERMIT', '2026-09-03T15:00:00Z', { expiryStatus: 'CURRENT', effectiveTo: day('2030-05-01') }), record('open', 'PERMIT', '2026-09-03T15:00:00Z'),
  ]);
  const meta = Object.fromEntries(list(await run()).sections[0].items.map((item) => [item.id, item.meta]));
  assert.deepEqual(meta, {
    gone: ['Expired Jan 2, 2026', 'Added Sep 3, 2026'], soon: ['Expires soon, Feb 3, 2027', 'Added Sep 3, 2026'], fine: ['Expires May 1, 2030', 'Added Sep 3, 2026'], open: ['Added Sep 3, 2026'],
  });
});

test('a type sends up to 100 documents, each with its file name when the title does not say it', async () => {
  install([
    ...Array.from({ length: 104 }, (_, i) => record(`p${i}`, 'PHOTO', '2026-08-01')),
    record('named', 'MANUAL', '2026-09-03', { title: 'Furnace manual', currentVersion: { originalFileName: 'carrier_59mn7.pdf' } }),
    record('same', 'MANUAL', '2026-09-03', { title: 'Washer manual', currentVersion: { originalFileName: 'washer_manual.pdf' } }),
  ]);
  const result = await run();
  const photos = list(result).sections.find((section) => section.title === 'Photos');
  assert.deepEqual([photos.count, photos.items.length], [104, 100]);
  assert.match(summary(result).supportLine, /Showing the most recent of each type/);
  const items = Object.fromEntries(list(result).sections.flatMap((section) => section.items).map((item) => [item.id, item]));
  assert.equal(items.named.fileName, 'carrier_59mn7.pdf');
  assert.equal('fileName' in items.same, false);
});

test('a document is found by its title, description or file name, past the 100 that are listed', async () => {
  const ask = async (message) => {
    const raw = await capabilityInvoke('DOCUMENT_LOOKUP', { userId: 'u1', propertyId: 'p1', message });
    return validateAskAnswerTrust({ question: message, operationId: 'DOCUMENT_LOOKUP', propertyId: 'p1', result: attachAskAuthoritativeSourceEvidence(raw, [completedAskAuthoritativeSourceEvidence('DOCUMENT_LOOKUP')]) }).result;
  };
  install([
    ...Array.from({ length: 104 }, (_, i) => record(`p${i}`, 'PHOTO', '2026-09-01')),
    record('old', 'PHOTO', '2020-01-01', { title: 'Attic', currentVersion: { originalFileName: 'IMG_0042-roof.jpg' } }),
    record('furnace', 'MANUAL', '2026-09-03', { title: 'Manual', currentVersion: { originalFileName: 'carrier_59mn7.pdf' } }),
  ]);
  const ids = (result) => list(result).sections.flatMap((section) => section.items).map((item) => item.id);
  const found = await ask('Show documents named “img 0042”');
  assert.deepEqual(ids(found), ['old']);
  assert.equal(summary(found).headline, '1 document matches “img 0042”.');
  assert.deepEqual(list(found).filters, []);
  assert.equal(found.parameters?.viewState, undefined);
  assert.deepEqual(ids(await ask('Show documents named “carrier_59mn7.pdf”')), ['furnace']);
  assert.deepEqual(ids(await ask('Do I have a document called manual on file?')), ['furnace']);
  const none = await ask('Show documents named “verified_deed”');
  assert.equal(none.blocks[0].title, 'No document is named “verified deed”');
  assert.equal(none.reasonCode, 'DOCUMENT_MATCH_NOT_FOUND');
});

test('only a named document is a name search', () => {
  assert.equal(documentNameSearch('Show documents named “roof warranty”'), 'roof warranty');
  assert.equal(documentNameSearch('Find the file called scan_001.pdf'), 'scan_001.pdf');
  for (const other of ['Show my documents', 'Only show verified documents', 'Show the previous version of the document named “furnace manual”', 'Show documents named “”']) assert.equal(documentNameSearch(other), null, other);
});
