// Browser re-run 2026-12-15 (rooms / inventory / scanning): the failures fixed after 8b8089ed, each checked at the function that decides it.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');

const { validateAskAnswerTrustPipeline } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { groundedReadVerdict } = require('../../src/services/ask/support/provisionalRead.ts');
const { INVENTORY_ROOM_COUNT_TEMPLATE } = require('../../src/services/ask/support/inventoryRoomCount.ts');
const { shouldForceAskOperation } = require('../../src/services/ask/askFollowUpContext.ts');
const { classifyAttachedDocumentRequest, MIN_DOCUMENT_PREFILTER } = require('../../src/services/ask/support/attachedDocumentRequest.ts');
const { namedDocumentFocus, documentsNamed, DOCUMENT_VERSION_QUESTION } = require('../../src/services/ask/handlers/documents.handler.ts');
const { staleLabelFieldCorrections } = require('../../src/services/inventoryOcr.service.ts');
const { groupRowsByRoom, NO_ROOM_TITLE, WHOLE_HOME_TITLE } = require('../../src/services/ask/support/inventoryRoomGrouping.ts');
const { validateAttachment } = require('../../src/services/ask/attachments/attachmentPolicy.ts');
const { assertSkillResultBlocksAllowed } = require('../../src/services/ask/support/answerGuards.ts');
const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
// Execution attaches the adapter's source evidence before the answer checks run; the tests do the same.
const withEvidence = (operationId, result) => attachAskAuthoritativeSourceEvidence(result, [completedAskAuthoritativeSourceEvidence(operationId)]);

const roomCountResult = (roomName) => ({
  status: 'ANSWERED', calculationProvenance: 'AUTHORITATIVE_ONLY',
  parameters: { sources: [{ sourceType: 'Property', sourceId: 'p1' }], dataPointQuery: { snapshot: true, shape: 'AGGREGATE', template: INVENTORY_ROOM_COUNT_TEMPLATE, roomName, asOf: '2026-12-15T00:00:00.000Z' } },
  blocks: [
    { type: 'SUMMARY', id: 'inventory-room-count-summary', title: `3 inventory items in Kitchen`, body: 'You have 3 recorded inventory items in Kitchen.', tone: 'DEFAULT', actions: [] },
    { type: 'EVIDENCE', id: 'inventory-room-count-evidence', title: 'Where this comes from', items: [{ label: 'Inventory assigned to Kitchen', source: 'Home inventory record', observedAt: '2026-12-15T00:00:00.000Z' }] },
  ],
  suggestions: [],
});

test('RI-08: a room count is grounded when it counts the room the question names', () => {
  const question = 'How many inventory items are in the kitchen?';
  assert.equal(groundedReadVerdict(question, roomCountResult('kitchen')).outcome, 'PASS');
  assert.equal(groundedReadVerdict(question, roomCountResult('garage')).outcome, 'FAIL');
  const piped = validateAskAnswerTrustPipeline({ question, operationId: 'DATA_POINT_READ', result: withEvidence('DATA_POINT_READ', roomCountResult('kitchen')), propertyId: 'p1', semanticEnabled: true, provisionalRead: true });
  assert.equal(piped.result.blocks[0].id, 'inventory-room-count-summary');
});

test('RI-24: the authored "can\'t move an item" answer is kept, not replaced by the answer check', () => {
  const result = {
    status: 'READY_WITH_LIMITATIONS', reasonCode: 'INVENTORY_PHYSICAL_MOVE_UNAVAILABLE', suggestions: [],
    blocks: [
      { type: 'LIMITATION', id: 'inventory-physical-move-unavailable', severity: 'INFO', title: 'I can’t move an item between rooms', body: 'Nothing changed. I can correct the room recorded for an inventory item if the saved record is wrong.' },
      { type: 'SUMMARY', id: 'inventory-room-correction-next-step', title: 'Is the recorded room wrong?', body: 'Use the governed correction flow to update only the saved inventory record.', tone: 'DEFAULT', actions: [] },
    ],
  };
  const piped = validateAskAnswerTrustPipeline({ question: 'Move my refrigerator to the basement.', operationId: 'INVENTORY_ITEM_CORRECT', result: withEvidence('INVENTORY_ITEM_CORRECT', result), propertyId: 'p1', semanticEnabled: true, provisionalRead: true });
  const ids = piped.result.blocks.map((block) => block.id);
  assert.ok(ids.includes('inventory-physical-move-unavailable') && ids.includes('inventory-room-correction-next-step'), ids.join(','));
  assert.equal(piped.semantic?.outcome ?? 'PASS', 'PASS');
});

test('FU-02: a read about the one item just shown keeps its operation even when routing asks which request', () => {
  const base = { forcedOperationId: 'COVERAGE_GAPS', routingStage: 'CLARIFICATION', routingRequiresClarification: true, routedOperationId: 'GROUNDED_GUIDANCE', isFilterRefinement: false, declaredItemAction: false, contextual: false };
  assert.equal(shouldForceAskOperation(base), false);
  assert.equal(shouldForceAskOperation({ ...base, continuesPriorEntity: true }), true);
  assert.equal(shouldForceAskOperation({ ...base, continuesPriorEntity: true, routingStage: 'SAFETY' }), false);
});

test('chat attachment: the library wordings reach the file reader, two-part questions as facets', () => {
  const cases = [
    ['What does this warranty cover and what is the deductible?', ['cover', 'deductible']],
    ['What filter size does my furnace manual recommend and what does fault code 33 mean?', ['filter size', 'fault code 33']],
    ['Compare the filter guidance on page 1 with fault code 33 on page 2.', ['filter', 'fault code 33']],
  ];
  for (const [message, facets] of cases) {
    assert.ok(MIN_DOCUMENT_PREFILTER.test(message), message);
    assert.deepEqual(classifyAttachedDocumentRequest(message).facets, facets, message);
  }
  assert.deepEqual(classifyAttachedDocumentRequest('Which water filter cartridge does this manual specify?'), { kind: 'SEARCH', query: 'water filter cartridge' });
  assert.deepEqual(classifyAttachedDocumentRequest('What filter size does the attached manual specify?'), { kind: 'SEARCH', query: 'filter size' });
  assert.deepEqual(classifyAttachedDocumentRequest('Summarize the attached manual.'), { kind: 'SUMMARY' });
  // Home Records questions stay with Home Records, even with a file attached.
  for (const message of ['Find the Carrier warranty I added today.', 'What does my warranty cover?', 'Which manuals are on file?', 'What is the deductible on my policy?']) {
    assert.equal(classifyAttachedDocumentRequest(message), null, message);
  }
});

test('chat attachment: the file reader\'s blocks are not checked against the fallback operation\'s block list', () => {
  // This is what turned every file answer into FAILED_TERMINAL: the execution now skips this check for an attached-file answer.
  assert.throws(() => assertSkillResultBlocksAllowed('GROUNDED_GUIDANCE', { status: 'READY_WITH_LIMITATIONS', blocks: [{ type: 'EMPTY_STATE', id: 'attached-document-empty' }] }), /undeclared block type EMPTY_STATE/);
});

test('SU-57/58: manuals are found by title, and a version question is recognised', () => {
  const doc = (id, title) => ({ id, title, description: null, kind: 'OTHER', kindLabel: 'Other' });
  const docs = [doc('a', 'manual furnace carrier 59mn7'), doc('b', 'manual refrigerator lg'), doc('c', 'warranty hvac carrier 2025'), doc('d', 'receipt')];
  assert.deepEqual(documentsNamed(docs, namedDocumentFocus('Which manuals are on file?')).map((d) => d.id), ['a', 'b']);
  assert.deepEqual(namedDocumentFocus('Which version of my furnace manual is current?'), { word: 'manual', qualifier: 'furnace' });
  assert.deepEqual(documentsNamed(docs, namedDocumentFocus('Which version of my furnace manual is current?')).map((d) => d.id), ['a']);
  assert.ok(DOCUMENT_VERSION_QUESTION.test('Which version of my furnace manual is current?'));
  // Prod re-run: real titles are file names joined with "_"; "furnace" must still be found, and the refrigerator manual must not be called a furnace manual.
  const files = [doc('f', 'manual_furnace_carrier_59mn7'), doc('r', 'manual_refrigerator_lg_lrmvs3006s')];
  assert.deepEqual(documentsNamed(files, namedDocumentFocus('Which version of my furnace manual is current?')).map((d) => d.id), ['f']);
  assert.deepEqual(documentsNamed(files, namedDocumentFocus('Which manuals are on file?')).map((d) => d.id), ['f', 'r']);
  assert.ok(!DOCUMENT_VERSION_QUESTION.test('Which manuals are on file?'));
  assert.equal(namedDocumentFocus('Show my documents.'), null);
});

test('stale label draft: a heading as the brand and the serial\'s digits as a barcode are corrected on reopen', () => {
  const rawText = 'MANUFACTURER RATING PLATE - ELECTRIC WATER HEATER\nBRAND: RHEEM\nSERIAL NO.\nQ1234567890123\n';
  assert.deepEqual(staleLabelFieldCorrections({ manufacturer: 'RATING PLATE - ELECTRIC', upc: '1234567890123', serialNumber: 'Q1234567890123' }, rawText), { manufacturer: 'RHEEM', upc: null });
  assert.deepEqual(staleLabelFieldCorrections({ manufacturer: 'Bosch', upc: '012345678905', serialNumber: 'FD9901' }, 'BOSCH\n012345678905'), {});
});

test('RI-03: home systems with no room are grouped as Whole home, apart from items with no room', () => {
  const rows = [{ id: 'furnace', room: null, system: true }, { id: 'toaster', room: null, system: false }, { id: 'fridge', room: 'Kitchen', system: false }];
  const groups = groupRowsByRoom(rows, (row) => row.room, (row) => row.system);
  assert.deepEqual(groups.map((group) => [group.title, group.items.map((row) => row.id)]), [['Kitchen', ['fridge']], [WHOLE_HOME_TITLE, ['furnace']], [NO_ROOM_TITLE, ['toaster']]]);
});

test('a refused file type does not offer HEIC when HEIC cannot be read', () => {
  const text = new TextEncoder().encode('plain text file');
  assert.equal(validateAttachment({ declaredMimeType: 'text/plain', bytes: text }).message, 'Choose a PDF, JPEG or PNG file.');
  assert.match(validateAttachment({ declaredMimeType: 'text/plain', bytes: text, canConvertHeic: true }).message, /HEIC/);
});

test('SU-57 prod re-run: one furnace manual saved under its file name is answered, not blocked as an internal code', async () => {
  const { prisma } = require('../../src/lib/prisma.ts');
  const { documentVersionResult } = require('../../src/services/ask/handlers/documents.handler.ts');
  const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
  const saved = prisma.propertyRecord;
  const created = new Date('2026-12-15T10:00:00Z');
  prisma.propertyRecord = { findMany: async () => [{ id: 'f', title: 'manual_furnace_carrier_59mn7', currentVersionId: 'v1', versions: [{ id: 'v1', versionNumber: 1, originalFileName: 'manual_furnace_carrier_59mn7.pdf', createdAt: created }] }] };
  try {
    const result = await documentVersionResult([{ id: 'f', title: 'manual_furnace_carrier_59mn7', description: null, kind: 'OTHER', kindLabel: 'Other', source: 'HOME_RECORD' }], { word: 'manual', qualifier: 'furnace' });
    assert.equal(result.blocks[0].title, 'Version 1 of “manual furnace carrier 59mn7” is current');
    const checked = validateAskAnswerTrust({ question: 'Which version of my furnace manual is current?', operationId: 'DOCUMENT_LOOKUP', result, propertyId: 'p' });
    assert.ok(!checked.trust.reasonCodes.includes('INTERNAL_PRESENTATION_TOKEN'), JSON.stringify(checked.trust.reasonCodes));
  } finally { prisma.propertyRecord = saved; }
});
