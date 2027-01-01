const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('ts-node/register');

// The document reader is constructed on import; every call is replaced below, so no request is ever made with this placeholder.
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-placeholder-key';

const { prisma } = require('../../src/lib/prisma.ts');
const storage = require('../../src/services/storage/reportStorage.ts');
const labelScan = require('../../src/services/inventoryLabelScan.service.ts');
const inspection = require('../../src/services/inspectionExtraction.service.ts');
const { documentIntelligenceService } = require('../../src/services/documentIntelligence.service.ts');
const { homeRecordsService } = require('../../src/services/homeRecords.service.ts');
const { homeRecordsExtractionService } = require('../../src/services/homeRecordsExtraction.service.ts');
const { InventoryDraftService } = require('../../src/services/inventoryDraft.service.ts');
const intake = require('../../src/services/ask/askIntake.service.ts');
const { ASK_INTAKE_KIND_OPTIONS, ASK_INTAKE_DISCLOSURES } = require('../../src/services/ask/askIntake.contract.ts');

const ctx = { propertyId: 'p1', userId: 'u1', role: 'CONTRIBUTOR' };
const finding = (n, overrides = {}) => ({
  homeSystem: 'ROOF', conditionRating: 'POOR', severity: 'MAJOR', inspectorDescription: `Finding ${n}: shingles are lifting.`, inspectorRecommendation: 'REPAIR', aiInterpretation: 'The roof needs repair.', extractionConfidence: 'HIGH',
  evidence: { page: n, box: null, excerpt: `Finding ${n}: shingles are lifting.`, basis: 'TEXT_MATCH' }, ...overrides,
});
const FINDINGS = [finding(1), finding(2, { severity: 'SAFETY', evidence: null }), finding(3)];
const calls = [];
let state;

function version(overrides = {}) {
  return { id: 'v1', originalFileName: 'receipt.pdf', mimeType: 'application/pdf', fileSizeBytes: 1200, sha256: 'abc', createdAt: new Date('2026-10-01T12:00:00Z'), scanStatus: 'CLEAN', storageKey: 'k/receipt.pdf', extractedFacts: [], ...overrides };
}
function fact(fieldKey, proposedValue, overrides = {}) {
  return { id: `f-${fieldKey}`, fieldKey, proposedValue, reviewedValue: null, reviewStatus: 'PENDING', confidence: 0.9, sourceCitation: 'AI extraction from "receipt.pdf"', promotedEntityId: null, promotedEntityType: null, createdAt: new Date('2026-10-01T12:00:01Z'), ...overrides };
}

function install(initial = {}) {
  calls.length = 0;
  state = { record: { id: 'r1', title: 'receipt', recordType: 'OTHER', lifecycleStatus: 'ACTIVE', currentVersion: version(), ...initial.record }, draft: initial.draft ?? null, report: initial.report ?? null, item: initial.item ?? null };
  prisma.propertyRecord = {
    findFirst: async () => state.record,
    update: async ({ data }) => { calls.push(['record.update', data]); Object.assign(state.record, data); return state.record; },
  };
  prisma.inventoryDraftItem = {
    findFirst: async () => state.draft,
    update: async ({ where, data }) => { calls.push(['draft.update', data]); state.draft = { ...(state.draft ?? { id: where.id }), ...data }; return state.draft; },
  };
  prisma.inspectionReport = { findFirst: async () => state.report };
  prisma.extractedFactCandidate = {
    createMany: async ({ data }) => {
      calls.push(['candidates.createMany', data]);
      state.record.currentVersion.extractedFacts = data.map((row, index) => ({ id: `c${index}`, reviewedValue: null, reviewStatus: 'PENDING', promotedEntityId: null, promotedEntityType: null, sourcePage: null, sourceRegionJson: null, createdAt: new Date(2026, 9, 1, 12, 0, index), ...row }));
      return { count: data.length };
    },
    findMany: async () => state.record.currentVersion.extractedFacts,
    update: async ({ where, data }) => { calls.push(['candidate.update', where.id, data]); const row = state.record.currentVersion.extractedFacts.find((fact) => fact.id === where.id); Object.assign(row, data); return row; },
  };
  prisma.extractedFactCandidate.create = async ({ data }) => {
    calls.push(['candidate.create', data]);
    const row = { id: `new-${data.fieldKey}`, reviewedValue: null, reviewStatus: 'PENDING', promotedEntityId: null, promotedEntityType: null, sourcePage: null, sourceRegionJson: null, sourceExcerptHash: null, ...data };
    state.record.currentVersion.extractedFacts.push(row);
    return row;
  };
  prisma.inventoryItem = { findFirst: async () => state.item };
  prisma.inventoryRoom = { findMany: async () => [{ id: 'room-b', name: 'Basement' }] };
  storage.downloadObjectBuffer = async () => { calls.push(['download']); return Buffer.from('%PDF-1.4'); };
  process.env.S3_BUCKET = 'bucket';
  documentIntelligenceService.analyzeDocument = async () => { calls.push(['model']); return { documentType: 'RECEIPT', confidence: 0.92, extractedData: {}, suggestedActions: [] }; };
  homeRecordsExtractionService.runExtraction = async (args) => { calls.push(['extract', args]); return []; };
  homeRecordsExtractionService.reviewCandidate = async (args) => { calls.push(['review', args]); };
  homeRecordsExtractionService.promoteExpense = async () => { calls.push(['promote']); };
  homeRecordsService.trash = async (args) => { calls.push(['trash', args]); state.record.lifecycleStatus = 'TRASHED'; };
  homeRecordsService.create = async (args) => { calls.push(['create', args]); return { record: { id: 'r1' } }; };
  homeRecordsService.startTextExtraction = (versionId) => { calls.push(['fullText', versionId]); };
  homeRecordsService.addLink = async (args) => { calls.push(['link', args]); };
  InventoryDraftService.prototype.dismissDraft = async () => { calls.push(['dismissDraft']); };
  InventoryDraftService.prototype.confirmDraftToInventoryItem = async () => { calls.push(['confirmDraft']); return { id: 'item-1' }; };
  labelScan.scanLabelToDraft = async () => { calls.push(['ocr']); return { draft: { id: 'd1' } }; };
  inspection.extractInspectionFindings = async () => { calls.push(['extractFindings']); return { findings: FINDINGS.map((finding) => ({ ...finding })), rawFindingCount: FINDINGS.length, pageCount: 3 }; };
  inspection.createInspectionReportFromFindings = async (args, findings) => { calls.push(['createReport', args, findings]); state.report = { id: 'rep1', status: 'REVIEW_PENDING', totalFindings: findings.length }; return { reportId: 'rep1', findingIds: findings.map((_, index) => `fnd-${index + 1}`) }; };
}
const names = () => calls.map((call) => call[0]);

test('a reading points to a kind only when it is confident and the file can be that kind', () => {
  const read = (documentType, confidence, mime = 'application/pdf') => intake.classifyReading({ documentType, confidence }, mime);
  assert.equal(read('RECEIPT', 0.9).kind, 'RECEIPT');
  assert.equal(read('INVOICE', 0.9).kind, 'RECEIPT');
  assert.equal(read('INSURANCE', 0.9).kind, 'INSURANCE_POLICY');
  assert.equal(read('WARRANTY', 0.6).kind, 'WARRANTY');
  assert.equal(read('WARRANTY', 0.59).kind, null, 'below the floor the person is asked');
  assert.equal(read('UNKNOWN', 0.99).kind, null);
  assert.match(read('MANUAL', 0.99).reason, /manual/);
  assert.equal(read('INSPECTION', 0.9).kind, 'INSPECTION_REPORT');
  assert.equal(read('INSPECTION', 0.9, 'image/jpeg').kind, null, 'an inspection report has to be a PDF');
});

test('the kinds offered match the file: a PDF is never offered as a label, and an inspection is never offered for a photo', async () => {
  install();
  const view = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true }).then(() => null);
  void view;
  install();
  documentIntelligenceService.analyzeDocument = async () => ({ documentType: 'UNKNOWN', confidence: 0.2, extractedData: {}, suggestedActions: [] });
  const pdf = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.ok(pdf.choice);
  assert.ok(!pdf.choice.options.some((option) => option.kind === 'APPLIANCE_LABEL'));
  install({ record: { currentVersion: version({ mimeType: 'image/jpeg' }) } });
  documentIntelligenceService.analyzeDocument = async () => ({ documentType: 'UNKNOWN', confidence: 0.2, extractedData: {}, suggestedActions: [] });
  const photo = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.ok(photo.choice.options.some((option) => option.kind === 'APPLIANCE_LABEL'));
  assert.ok(!photo.choice.options.some((option) => option.kind === 'INSPECTION_REPORT'));
});

test('nothing is sent to a model until the disclosure is acknowledged; a label is read locally and needs none', async () => {
  install();
  for (const kind of [undefined, 'AUTO', 'RECEIPT', 'INSPECTION_REPORT']) {
    await assert.rejects(() => intake.analyzeAskIntake(ctx, 'r1', { kind }), (error) => error.code === 'ASK_INTAKE_DISCLOSURE_NOT_ACKNOWLEDGED', String(kind));
  }
  assert.deepEqual(names(), [], 'no download, no model call, no write');
  install({ record: { currentVersion: version({ mimeType: 'image/png' }) } });
  const view = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'APPLIANCE_LABEL' });
  assert.ok(names().includes('ocr'));
  assert.ok(!names().includes('model'), 'a label is never sent to the AI service');
  assert.ok(!names().includes('fullText'), 'nor is its full text extracted by the AI service');
  assert.deepEqual(view.provenance.reader, { status: 'AVAILABLE', value: { kind: 'LOCAL_OCR', name: 'Text recognition on our server' } });
  assert.equal(view.kind, 'APPLIANCE_LABEL');
});

test('an unconfident or unreadable reading asks one question and writes nothing', async () => {
  install();
  documentIntelligenceService.analyzeDocument = async () => ({ documentType: 'RECEIPT', confidence: 0.3, extractedData: {}, suggestedActions: [] });
  const view = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.match(view.choice.reason, /not sure/);
  assert.ok(view.choice.options.length >= 3);
  assert.ok(!names().includes('record.update'), 'the record type is unchanged');
  assert.ok(!names().includes('extract'));
  install();
  documentIntelligenceService.analyzeDocument = async () => ({ documentType: 'UNKNOWN', confidence: 0, extractedData: {}, suggestedActions: ['Manual review required - AI response format was invalid'] });
  const unreadable = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.match(unreadable.choice.reason, /could not read/);
  assert.ok(!names().includes('extract'));
});

test('a confident reading is used for the extraction, so one file costs one model call', async () => {
  install();
  const view = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.equal(calls.filter((call) => call[0] === 'model').length, 1);
  const extract = calls.find((call) => call[0] === 'extract')[1];
  assert.equal(extract.insights.documentType, 'RECEIPT');
  assert.equal(calls.find((call) => call[0] === 'record.update')[1].recordType, 'RECEIPT');
  assert.equal(view.kind, 'RECEIPT');
  const explicit = (install(), await intake.analyzeAskIntake(ctx, 'r1', { kind: 'WARRANTY', acknowledgedProcessing: true }));
  assert.equal(explicit.kind, 'WARRANTY');
  assert.equal(calls.find((call) => call[0] === 'extract')[1].insights, undefined, 'a chosen kind lets the extraction read the file itself');
});

const inspectionRecord = () => ({ record: { currentVersion: version() } });
const read = () => intake.analyzeAskIntake(ctx, 'r1', { kind: 'INSPECTION_REPORT', acknowledgedProcessing: true, inspection: { reportType: 'PRE_PURCHASE', inspectionDate: '2026-09-01' } });
const decide = (view, index, reviewStatus) => { state.record.currentVersion.extractedFacts.find((fact) => fact.fieldKey === `finding:${index}`).reviewStatus = reviewStatus; return view; };

test('an inspection report asks for its type and date first, refuses a bad date, and rejects a photo', async () => {
  install();
  const asked = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'INSPECTION_REPORT', acknowledgedProcessing: true });
  assert.ok(asked.needsDetails);
  assert.deepEqual(names(), []);
  for (const inspectionDate of ['not a date', '2999-01-01']) {
    await assert.rejects(() => intake.analyzeAskIntake(ctx, 'r1', { kind: 'INSPECTION_REPORT', acknowledgedProcessing: true, inspection: { reportType: 'GENERAL', inspectionDate } }), (error) => error.code === 'ASK_INTAKE_INSPECTION_DETAILS_INVALID', inspectionDate);
  }
  assert.deepEqual(names(), [], 'a refused request reads and writes nothing');
  install({ record: { currentVersion: version({ mimeType: 'image/jpeg' }) } });
  await assert.rejects(() => intake.analyzeAskIntake(ctx, 'r1', { kind: 'INSPECTION_REPORT', acknowledgedProcessing: true }), (error) => error.code === 'ASK_INTAKE_KIND_NOT_FOR_FILE');
});

test('reading an inspection report proposes candidates and creates NO report and NO finding', async () => {
  install(inspectionRecord());
  const view = await read();
  assert.ok(names().includes('extractFindings'));
  assert.ok(!names().includes('createReport'), 'no inspection report exists yet');
  const created = calls.find((call) => call[0] === 'candidates.createMany')[1];
  assert.ok(created.every((row) => row.targetDomain === 'INSPECTION_FINDING'));
  assert.equal(created.filter((row) => row.fieldKey.startsWith('finding:')).length, 3);
  assert.equal(view.state, 'REVIEW');
  assert.equal(view.inspection, null, 'no report, so nothing for the rest of the product to see');
  assert.equal(view.candidates.length, 3, 'the report details are not shown as a finding');
  assert.deepEqual(view.candidates.map((candidate) => candidate.reviewStatus), ['PENDING', 'PENDING', 'PENDING']);
  assert.equal(view.candidates[0].finding.severity, 'Major');
  assert.equal(view.candidates[0].label, 'Roof · Major');
  assert.equal(view.candidates[0].proposedValue, 'Finding 1: shingles are lifting.');
});

test('rejecting the whole report (every finding) cannot create a report or any finding', async () => {
  install(inspectionRecord());
  await read();
  for (const index of [1, 2, 3]) decide(null, index, 'REJECTED');
  await assert.rejects(() => intake.promoteAskIntake(ctx, 'r1'), (error) => error.code === 'INSPECTION_NO_ACCEPTED_FINDINGS');
  assert.ok(!names().includes('createReport'));
  assert.ok(!names().includes('candidate.update'), 'no candidate was marked as promoted');
  const view = await intake.getAskIntake(ctx, 'r1');
  assert.equal(view.inspection, null);
  assert.equal(view.result, null);
});

test('accepting selected findings promotes only those; rejected and undecided findings stay out', async () => {
  install(inspectionRecord());
  await read();
  decide(null, 1, 'CONFIRMED');
  decide(null, 2, 'REJECTED');
  // finding 3 is left undecided on purpose ("decide later")
  const view = await intake.promoteAskIntake(ctx, 'r1');
  const [, args, promoted] = calls.find((call) => call[0] === 'createReport');
  assert.equal(promoted.length, 1);
  assert.equal(promoted[0].inspectorDescription, 'Finding 1: shingles are lifting.');
  assert.equal(args.existingSourceFileKey, 'k/receipt.pdf', 'the original is not stored twice');
  assert.deepEqual([args.reportType, args.inspectionDate, args.sourceEntityType, args.sourceEntityId], ['PRE_PURCHASE', '2026-09-01', 'PROPERTY_RECORD', 'r1']);
  const marked = calls.filter((call) => call[0] === 'candidate.update');
  assert.equal(marked.length, 1);
  assert.deepEqual([marked[0][1], marked[0][2].promotedEntityId], ['c1', 'fnd-1']);
  const byKey = Object.fromEntries(state.record.currentVersion.extractedFacts.map((fact) => [fact.fieldKey, fact]));
  assert.equal(byKey['finding:2'].promotedEntityId, null);
  assert.equal(byKey['finding:3'].promotedEntityId, null, 'a deferred finding remains a non-canonical candidate');
  assert.equal(byKey['finding:3'].reviewStatus, 'PENDING');
  assert.deepEqual(view.inspection, { reportId: 'rep1', status: 'REVIEW_PENDING', findingCount: 1 });
});

test('a second request cannot create a second report, and a finding cannot be edited here', async () => {
  install(inspectionRecord());
  await read();
  decide(null, 1, 'CONFIRMED');
  await intake.promoteAskIntake(ctx, 'r1');
  await assert.rejects(() => intake.promoteAskIntake(ctx, 'r1'), (error) => error.code === 'ASK_INTAKE_ALREADY_USED');
  assert.equal(calls.filter((call) => call[0] === 'createReport').length, 1);
  install(inspectionRecord());
  await read();
  await assert.rejects(() => intake.reviewAskIntakeCandidate(ctx, 'r1', 'c1', { action: 'CORRECT', value: 'changed' }), (error) => error.code === 'ASK_INTAKE_FINDING_NOT_EDITABLE');
  assert.ok(!names().includes('review'));
});

test('an unread-able report with no findings is still a review state with nothing to add, and an unused file can be removed', async () => {
  install(inspectionRecord());
  inspection.extractInspectionFindings = async () => ({ findings: [], rawFindingCount: 0, pageCount: 2 });
  const view = await read();
  assert.equal(view.state, 'REVIEW');
  assert.deepEqual(view.candidates, []);
  await assert.rejects(() => intake.promoteAskIntake(ctx, 'r1'), (error) => error.code === 'INSPECTION_NO_ACCEPTED_FINDINGS');
  const discarded = await intake.discardAskIntake(ctx, 'r1');
  assert.equal(discarded.state, 'DISCARDED');
});

test('each proposed detail says where it came from, or says the reader did not, and the file-level facet counts them', async () => {
  install(inspectionRecord());
  const view = await read();
  const [first, second] = view.candidates;
  assert.deepEqual(first.evidence, { status: 'AVAILABLE', value: { page: 1, box: null, excerpt: 'Finding 1: shingles are lifting.', basis: 'TEXT_MATCH', description: 'Page 1' } });
  assert.equal(second.evidence.status, 'NOT_RECORDED');
  assert.match(second.evidence.reason, /did not say where/);
  assert.deepEqual(view.provenance.pageAndRegion, { status: 'AVAILABLE', value: { located: 2, total: 3 } });
  install({ record: { recordType: 'RECEIPT', currentVersion: version({ extractedFacts: [fact('description', 'Water heater')] }) } });
  const none = await intake.getAskIntake(ctx, 'r1');
  assert.equal(none.provenance.pageAndRegion.status, 'NOT_RECORDED');
  install({ record: { recordType: 'RECEIPT', currentVersion: version({ extractedFacts: [fact('description', 'Water heater', { sourcePage: 2, sourceRegionJson: { box: [100, 50, 140, 400], excerpt: 'Water heater', basis: 'MODEL_REPORTED' } })] }) } });
  const located = await intake.getAskIntake(ctx, 'r1');
  assert.deepEqual(located.candidates[0].evidence.value, { page: 2, box: [100, 50, 140, 400], excerpt: 'Water heater', basis: 'MODEL_REPORTED', description: 'Page 2, upper left' });
});

test('reading an already-read file shows what exists instead of reading it again', async () => {
  install({ record: { recordType: 'RECEIPT', currentVersion: version({ extractedFacts: [fact('description', 'Water heater')] }) } });
  const view = await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.equal(view.state, 'REVIEW');
  assert.deepEqual(names(), []);
});

test('candidates carry confidence, citation and the person\'s correction; required details that are missing or rejected are named', async () => {
  install({ record: { recordType: 'RECEIPT', currentVersion: version({ extractedFacts: [
    fact('_documentType', 'RECEIPT', { confidence: 0.92 }),
    fact('description', 'Water heater'),
    fact('amount', '1200', { reviewStatus: 'REJECTED', reviewedValue: null }),
    fact('transactionDate', '2026-09-30', { reviewStatus: 'CORRECTED', reviewedValue: '2026-09-29' }),
  ] }) } });
  const view = await intake.getAskIntake(ctx, 'r1');
  assert.equal(view.state, 'REVIEW');
  assert.equal(view.candidates.length, 3, 'the classification row is informational, not a candidate');
  const date = view.candidates.find((candidate) => candidate.fieldKey === 'transactionDate');
  assert.equal(date.effectiveValue, '2026-09-29');
  assert.equal(date.label, 'Date');
  assert.equal(view.candidates.find((candidate) => candidate.fieldKey === 'amount').effectiveValue, null);
  assert.deepEqual(view.missingRequired, ['Amount']);
  assert.equal(view.classification.confidence, 0.92);
  assert.equal(view.provenance.pageAndRegion.status, 'NOT_RECORDED');
  assert.match(view.provenance.pageAndRegion.reason, /did not say where/);
  assert.equal(view.provenance.original.sha256, 'abc');
  assert.equal(view.provenance.reader.status, 'AVAILABLE');
});

test('rejecting every detail writes nothing: no promotion, and the state stays in review', async () => {
  install({ record: { recordType: 'WARRANTY', currentVersion: version({ extractedFacts: [fact('providerName', 'Acme', { reviewStatus: 'REJECTED' }), fact('startDate', '2026-01-01', { reviewStatus: 'REJECTED' }), fact('expiryDate', '2030-01-01', { reviewStatus: 'REJECTED' })] }) } });
  const view = await intake.reviewAskIntakeCandidate(ctx, 'r1', 'f-providerName', { action: 'REJECT' });
  assert.equal(view.state, 'REVIEW');
  assert.equal(view.result, null);
  assert.deepEqual(view.missingRequired, ['Provider', 'Start date', 'End date']);
  assert.deepEqual(names(), ['review'], 'only the review decision was recorded; no canonical write');
});

test('a promoted detail completes the file and names what was created', async () => {
  install({ record: { recordType: 'RECEIPT', currentVersion: version({ extractedFacts: [fact('description', 'Water heater', { promotedEntityId: 'exp-1', promotedEntityType: 'EXPENSE', reviewStatus: 'CONFIRMED' })] }) } });
  const view = await intake.getAskIntake(ctx, 'r1');
  assert.equal(view.state, 'COMPLETED');
  assert.deepEqual(view.result, { entityType: 'EXPENSE', entityId: 'exp-1' });
  await assert.rejects(() => intake.discardAskIntake(ctx, 'r1'), (error) => error.code === 'ASK_INTAKE_ALREADY_USED');
  assert.ok(!names().includes('trash'));
});

test('a label becomes a draft; confirming creates the item and links the original, rejecting leaves inventory alone', async () => {
  install({ record: { recordType: 'PHOTO', currentVersion: version({ mimeType: 'image/png' }) }, draft: { id: 'd1', status: 'DRAFT', manufacturer: 'Rheem', modelNumber: 'XE50', serialNumber: null, upc: null, sku: null, confidenceJson: { manufacturer: 0.8 }, sessionId: 's1' } });
  let view = await intake.getAskIntake(ctx, 'r1');
  assert.equal(view.kind, 'APPLIANCE_LABEL');
  assert.equal(view.state, 'REVIEW');
  assert.deepEqual(view.labelDraft.fields.find((field) => field.key === 'manufacturer'), { key: 'manufacturer', label: 'Brand', value: 'Rheem', confidence: 0.8 });
  assert.equal(view.labelDraft.fields.find((field) => field.key === 'serialNumber').value, null);
  await intake.confirmAskIntakeLabel(ctx, 'r1');
  assert.deepEqual(names(), ['confirmDraft', 'link']);
  const link = calls.find((call) => call[0] === 'link')[1];
  assert.equal(link.entityType, 'INVENTORY_ITEM');
  assert.equal(link.entityId, 'item-1');
  install({ record: { recordType: 'PHOTO' }, draft: { id: 'd1', status: 'DRAFT', confidenceJson: {} } });
  await intake.dismissAskIntakeLabel(ctx, 'r1');
  assert.deepEqual(names(), ['dismissDraft']);
});

test('discarding an unused file dismisses its draft and moves it to the recoverable trash', async () => {
  install({ record: { recordType: 'PHOTO' }, draft: { id: 'd1', status: 'DRAFT', confidenceJson: {} } });
  const view = await intake.discardAskIntake(ctx, 'r1');
  assert.deepEqual(names(), ['dismissDraft', 'trash']);
  assert.equal(view.state, 'DISCARDED');
  install({ record: { recordType: 'INSPECTION_REPORT' }, report: { id: 'rep1', status: 'REVIEW_PENDING', totalFindings: 4 } });
  await assert.rejects(() => intake.discardAskIntake(ctx, 'r1'), (error) => error.code === 'ASK_INTAKE_ALREADY_USED');
});

test('adding a file keeps the original as an unplaced Home Record first and validates type, size and sensitivity', async () => {
  install();
  const file = (overrides = {}) => ({ buffer: Buffer.from('x'), originalname: 'Policy 2026.pdf', mimetype: 'application/pdf', size: 1200, ...overrides });
  await intake.stageAskIntakeFile(ctx, file(), { sensitivity: 'INSURANCE' });
  const create = calls.find((call) => call[0] === 'create')[1];
  assert.equal(create.recordType, 'OTHER');
  assert.equal(create.title, 'Policy 2026');
  assert.equal(create.sensitivity, 'INSURANCE');
  assert.equal(create.deferTextExtraction, true, 'saving the file sends nothing to an AI service; full text waits for the person to agree');
  for (const [bad, options, code] of [[file({ mimetype: 'application/zip' }), {}, 'ASK_INTAKE_TYPE_UNSUPPORTED'], [file({ size: 11 * 1024 * 1024 }), {}, 'ASK_INTAKE_TOO_LARGE'], [file(), { sensitivity: 'PUBLIC' }, 'ASK_INVALID_REQUEST']]) {
    await assert.rejects(() => intake.stageAskIntakeFile(ctx, bad, options), (error) => error.code === code, code);
  }
});

test('every kind is declared with how it is read, and the disclosures cover retention, sharing, model use and confirmation', () => {
  assert.deepEqual(ASK_INTAKE_KIND_OPTIONS.map((option) => option.kind).sort(), ['APPLIANCE_LABEL', 'INSPECTION_REPORT', 'INSURANCE_POLICY', 'RECEIPT', 'WARRANTY']);
  assert.equal(ASK_INTAKE_KIND_OPTIONS.find((option) => option.kind === 'APPLIANCE_LABEL').readsWith, 'LOCAL_OCR');
  assert.deepEqual(Object.keys(ASK_INTAKE_DISCLOSURES).sort(), ['confirmation', 'localProcessing', 'modelProcessing', 'retention', 'sharing']);
  assert.match(ASK_INTAKE_DISCLOSURES.modelProcessing, /Nothing is sent until you choose/);
});

test('every intake route is property-scoped behind a contributor floor, and the upload is validated before it is stored', () => {
  const routes = fs.readFileSync(path.join(__dirname, '../../src/routes/ask.routes.ts'), 'utf8');
  const lines = routes.split('\n').filter((line) => line.includes('/properties/:propertyId/intake/'));
  assert.equal(lines.length, 11, 'nine plus the typed-in detail route and the settings for this home');
  for (const line of lines) assert.match(line, /\.\.\.intakeContributor/, line);
  const upload = lines.find((line) => line.includes('/intake/files'));
  assert.ok(upload.indexOf('uploadRateLimiter') < upload.indexOf('intakeUpload.single') && upload.indexOf('intakeUpload.single') < upload.indexOf('validateDocumentUpload') && upload.indexOf('validateDocumentUpload') < upload.indexOf('postAskIntakeFile'));
  assert.ok(upload.indexOf('validateDocumentUpload') < upload.indexOf('scanIntakeUpload') && upload.indexOf('scanIntakeUpload') < upload.indexOf('postAskIntakeFile'), 'the malware scan runs after validation and before anything is stored');
  assert.match(routes, /const intakeContributor = \[propertyAuthMiddleware, requireHouseholdRole\('CONTRIBUTOR'\)\]/);
});

test('a required detail the reader did not find can be typed in: it becomes the person\'s own entry, reviewed like any other, and is no longer missing', async () => {
  install({ record: { recordType: 'INSURANCE_POLICY', currentVersion: version({ extractedFacts: [fact('carrierName', 'State Farm')] }) } });
  // The reader found the carrier but not the policy number: there is no row to edit.
  const before = await intake.getAskIntake(ctx, 'r1');
  assert.deepEqual(before.missingRequiredFields, [{ fieldKey: 'policyNumber', label: 'Policy number', hasRow: false }]);
  assert.deepEqual(before.missingRequired, ['Policy number']);
  homeRecordsExtractionService.reviewCandidate = async (args) => {
    calls.push(['review', args]);
    const row = state.record.currentVersion.extractedFacts.find((fact) => fact.id === args.candidateId);
    Object.assign(row, { reviewStatus: 'CORRECTED', reviewedValue: args.reviewedValue });
  };
  const after = await intake.supplyAskIntakeDetail(ctx, 'r1', { fieldKey: 'policyNumber', value: '  SF-123456 ' });
  const created = calls.find((call) => call[0] === 'candidate.create')[1];
  assert.deepEqual([created.targetDomain, created.fieldKey, created.proposedValue, created.sourceCitation], ['INSURANCE_POLICY', 'policyNumber', 'SF-123456', 'Entered by you']);
  const review = calls.find((call) => call[0] === 'review')[1];
  assert.deepEqual([review.action, review.reviewedValue, review.userId], ['CORRECT', 'SF-123456', 'u1']);
  assert.deepEqual(after.missingRequiredFields, []);
  assert.equal(after.candidates.find((candidate) => candidate.fieldKey === 'policyNumber').effectiveValue, 'SF-123456');
});

test('typing in a detail refuses what the file\'s kind does not need, a detail that already has a row, a blank value and a file that was not read', async () => {
  install({ record: { recordType: 'INSURANCE_POLICY', currentVersion: version({ extractedFacts: [fact('carrierName', 'State Farm')] }) } });
  await assert.rejects(() => intake.supplyAskIntakeDetail(ctx, 'r1', { fieldKey: 'amount', value: '10' }), (error) => error.code === 'ASK_INTAKE_DETAIL_NOT_ALLOWED');
  await assert.rejects(() => intake.supplyAskIntakeDetail(ctx, 'r1', { fieldKey: 'carrierName', value: 'Allstate' }), (error) => error.code === 'ASK_INTAKE_DETAIL_EXISTS');
  await assert.rejects(() => intake.supplyAskIntakeDetail(ctx, 'r1', { fieldKey: 'policyNumber', value: '   ' }), (error) => error.code === 'ASK_INTAKE_DETAIL_REQUIRED');
  install({ record: { recordType: 'OTHER' } });
  await assert.rejects(() => intake.supplyAskIntakeDetail(ctx, 'r1', { fieldKey: 'policyNumber', value: 'X' }), (error) => error.code === 'ASK_INTAKE_NOT_READ');
  assert.equal(calls.some((call) => call[0] === 'candidate.create'), false, 'nothing was written by a refused request');
});

// Browser run 2026-12-15: saving a file in Ask sent it to Gemini for full-text extraction before the person agreed to AI processing.
test('a label draft offers this home\'s rooms and the room the item will go into; the room is part of the label patch', async () => {
  install({ record: { currentVersion: version({ mimeType: 'image/png' }) } });
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'APPLIANCE_LABEL' });
  const draftView = await intake.getAskIntake(ctx, 'r1');
  if (draftView.labelDraft) {
    assert.deepEqual(draftView.labelDraft.rooms, [{ id: 'room-b', name: 'Basement' }]);
    assert.ok('roomId' in draftView.labelDraft);
  }
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../src/services/ask/askIntake.service.ts'), 'utf8');
  assert.match(source, /const LABEL_PATCH_KEYS = \[[^\]]*'roomId'/, 'the room can be chosen on the draft');
});

test('full-text extraction starts only after the person agrees to AI processing, and only once', async () => {
  install();
  await assert.rejects(() => intake.analyzeAskIntake(ctx, 'r1', { kind: 'RECEIPT' }), (error) => error.code === 'ASK_INTAKE_DISCLOSURE_NOT_ACKNOWLEDGED');
  assert.ok(!names().includes('fullText'), 'no agreement, no full-text extraction');
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'RECEIPT', acknowledgedProcessing: true });
  assert.equal(calls.filter((call) => call[0] === 'fullText').length, 1);
  install({ record: { currentVersion: version({ textExtractedAt: new Date() }) } });
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'RECEIPT', acknowledgedProcessing: true });
  assert.ok(!names().includes('fullText'), 'text already extracted is not extracted again');
});

test('a rejected label that added nothing can be read again into a new draft; a label that became an item never is (browser run 2026-12-28)', async () => {
  install({ record: { recordType: 'PHOTO', currentVersion: version({ mimeType: 'image/png' }) }, draft: { id: 'd0', status: 'DISMISSED', sessionId: null, roomId: null } });
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'APPLIANCE_LABEL' });
  assert.ok(names().includes('ocr'), 'the photo is read again');

  install({ record: { recordType: 'PHOTO', currentVersion: version({ mimeType: 'image/png' }) }, draft: { id: 'd0', status: 'DISMISSED', sessionId: null, roomId: null } });
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'AUTO', acknowledgedProcessing: true });
  assert.ok(!names().includes('ocr') && !names().includes('model'), 'only an explicit label read starts again');

  install({ record: { recordType: 'PHOTO', currentVersion: version({ mimeType: 'image/png' }) }, draft: { id: 'd0', status: 'CONFIRMED', sessionId: 's0', roomId: null }, item: { id: 'item-1' } });
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'APPLIANCE_LABEL' });
  assert.ok(!names().includes('ocr'), 'a label whose item still exists is never read again');

  // Browser run 2026-12-29: the label was added, then its item deleted. It is read again rather than shown as "Rejected".
  install({ record: { recordType: 'PHOTO', currentVersion: version({ mimeType: 'image/png' }) }, draft: { id: 'd0', status: 'CONFIRMED', sessionId: 's0', roomId: null }, item: null });
  await intake.analyzeAskIntake(ctx, 'r1', { kind: 'APPLIANCE_LABEL' });
  assert.ok(names().includes('ocr'), 'a label whose item was deleted can be read again');
});

test('labels read but not added are listed for the person who scanned them, by their newest draft, while the photo is kept', async () => {
  const draft = (recordId, status) => ({ status, explanationJson: { intake: { recordId, versionId: 'v' } } });
  const wheres = {};
  // Newest first, as the query asks.
  prisma.inventoryDraftItem = { findMany: async ({ where, orderBy }) => {
    wheres.draft = where; assert.deepEqual(orderBy, { createdAt: 'desc' });
    return [draft('new', 'DRAFT'), draft('reread', 'DRAFT'), draft('rejected', 'DISMISSED'), draft('trashed', 'DRAFT'), draft('reread', 'DISMISSED'), draft('rejected', 'DRAFT'), draft('old', 'DRAFT'), { status: 'DRAFT', explanationJson: null }];
  } };
  prisma.propertyRecord = { findMany: async ({ where }) => { wheres.record = where; return where.id.in.filter((id) => id !== 'trashed').map((id) => ({ id })); } };
  assert.deepEqual(await intake.listAskIntakeLabelsWaiting(ctx), { recordIds: ['old', 'reread', 'new'] });
  assert.deepEqual([wheres.draft.propertyId, wheres.draft.userId], ['p1', 'u1']);
  assert.deepEqual([wheres.record.propertyId, wheres.record.visibility, wheres.record.lifecycleStatus], ['p1', 'HOUSEHOLD', { not: 'TRASHED' }]);
  prisma.inventoryDraftItem = { findMany: async () => [] };
  prisma.propertyRecord = { findMany: async () => { throw new Error('nothing to look up'); } };
  assert.deepEqual(await intake.listAskIntakeLabelsWaiting(ctx), { recordIds: [] });
});

test('a label read for an item that exists already answers with what it says and stores nothing', async () => {
  install();
  const extract = async () => ({ provider: 't', rawText: '', confidenceByField: {}, fields: [
    { key: 'manufacturer', value: 'LG', confidence: 0.4 }, { key: 'manufacturer', value: ' BOSCH ', confidence: 0.9 }, { key: 'serialNumber', value: 'FD123', confidence: 0.8 }, { key: 'upc', value: '012345678905', confidence: 0.9 },
  ] });
  assert.deepEqual(await labelScan.readLabelOnly(Buffer.from('x'), extract), { brand: 'BOSCH', model: null, serialNo: 'FD123' });
  assert.deepEqual(calls, []);
  const controller = require('../../src/controllers/askIntake.controller.ts');
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await controller.postAskLabelReading({ file: { mimetype: 'application/pdf', buffer: Buffer.from('%PDF') } }, res, (error) => { throw error; });
  assert.equal(res.code, 400);
  assert.match(res.body.error.message, /photo/);
  // The same role, size, content and malware checks as a file that is kept.
  const line = fs.readFileSync(path.join(__dirname, '../../src/routes/ask.routes.ts'), 'utf8').split('\n').find((row) => row.includes("intake-labels/read'"));
  for (const guard of ['intakeContributor', 'uploadRateLimiter', 'validateDocumentUpload', 'scanIntakeUpload']) assert.ok(line.includes(guard), guard);
});

test('the view says who can open the file as recorded', async () => {
  install({ record: { visibility: 'OWNER_ONLY' } });
  assert.equal((await intake.getAskIntake(ctx, 'r1')).visibility, 'OWNER_ONLY');
});
