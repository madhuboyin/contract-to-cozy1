const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// The closing-day checklist inside Ask, and the close it leads to (Home Buyer third review, step 1, 2027-01-01; FRD 1.705).
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
let role = 'OWNER';
propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
const { prisma } = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
const { enterAskExecutionContext } = require('../../src/services/ask/askExecutionContext.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { BuyerClosingDayUpdateSchema, BuyerTitleEscrowWorkspaceUpdateSchema } = require('../../src/productFramework/buyerAcquisition.contract.ts');
const { BuyerClosingDayService } = require('../../src/services/buyerClosingDay.service.ts');
const { BuyerTitleEscrowService } = require('../../src/services/buyerTitleEscrow.service.ts');
const { BuyerAcquisitionService } = require('../../src/services/buyerAcquisition.service.ts');
const { setupCommandResult } = require('../../src/services/ask/handlers/buyerPlanSetupCommands.handler.ts');
const realConfirm = BuyerClosingDayService.confirmProfessionalClose;

const FILE = '11111111-1111-4111-8111-111111111111';
let day; let calls;
test.beforeEach(() => {
  role = 'OWNER'; calls = [];
  day = { canEditPrivateFields: true, workspace: null, signedDocument: null, appointment: null };
  BuyerClosingDayService.get = async () => day;
  BuyerClosingDayService.update = async (u, p, input) => { calls.push(['day', BuyerClosingDayUpdateSchema.parse(input)]); return day; };
  BuyerTitleEscrowService.update = async (u, p, input) => { calls.push(['title', BuyerTitleEscrowWorkspaceUpdateSchema.parse(input)]); return {}; };
  prisma.propertyRecord.findMany = async () => [{ id: FILE, title: 'signed.pdf', recordType: 'OTHER', sensitivity: 'STANDARD', currentVersionId: 'v', currentVersion: { mimeType: 'application/pdf' } }];
});
const open = (kind, answer) => setupCommandResult('u1', 'p1', { kind, sourceExecutionId: null }, answer);
const confirm = (parameters) => confirmCapabilityInvoke('BUYER_PLAN_SETUP_COMMAND', { userId: 'u1', execution: { id: 'e1', propertyId: 'p1', createdAt: new Date() }, access: { role }, parameters, command: getAskDomainCommandByOperation('BUYER_PLAN_SETUP_COMMAND') });
const save = async (kind, answer) => { const review = await open(kind, answer); assert.equal(review.status, 'NEEDS_CONFIRMATION', review.reasonCode); assert.deepEqual(calls, [], 'nothing before the confirmation'); await confirm(review.parameters); return review; };

test('before closing: ticks, a question and the owner’s list are saved as the website saves them', async () => {
  day.workspace = { identificationReady: true, questions: ['Who brings the cheque?'], requiredDocuments: [], preparationNotes: null };
  const form = (await open('CLOSING_BEFORE')).captureRequests[0];
  assert.deepEqual(form.currentAnswer.ready, ['identificationReady']);
  assert.equal(form.presentation, 'FORM');
  const review = await save('CLOSING_BEFORE', { ready: ['requiredDocumentsReady'], newQuestion: 'When do we get keys?', requiredDocuments: 'Passport\n\n Binder ' });
  assert.deepEqual(calls, [['day', { identificationReady: false, requiredDocumentsReady: true, questions: ['Who brings the cheque?', 'When do we get keys?'], requiredDocuments: ['Passport', 'Binder'] }]]);
  assert.deepEqual(review.confirmation.fields[0], { label: 'Identification is ready', value: 'Not done' });
});

test('each form is one both clients can read, and its choices survive', async () => {
  const { AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract.ts');
  for (const kind of ['CLOSING_BEFORE', 'CLOSING_AT', 'CLOSING_APPOINTMENT']) {
    const form = (await open(kind)).captureRequests[0];
    assert.deepEqual(AskCaptureRequestSchema.parse(form).inputSchema.fields.map((f) => [f.key, f.inputSchema.type]), form.inputSchema.fields.map((f) => [f.key, f.inputSchema.type]), kind);
  }
});

test('the documents to bring and the notes stay the owner’s', async () => {
  role = 'CONTRIBUTOR'; day.canEditPrivateFields = false;
  assert.deepEqual((await open('CLOSING_BEFORE')).captureRequests[0].inputSchema.fields.map((f) => f.key), ['ready', 'newQuestion']);
  assert.equal((await open('CLOSING_BEFORE', { ready: [], preparationNotes: 'x' })).reasonCode, 'BUYER_SETUP_OWNER_ONLY');
  await save('CLOSING_BEFORE', { ready: ['blockersReviewed'] });
  assert.deepEqual(calls, [['day', { blockersReviewed: true }]]);
  role = 'VIEWER';
  assert.equal((await open('CLOSING_BEFORE')).reasonCode, 'ASK_PERMISSION_REQUIRED');
});

test('at closing: what was done and received, and the signed papers, in one save', async () => {
  const review = await save('CLOSING_AT', { done: ['signingCompleted', 'copiesReceived', 'possessionConfirmed'], keysStatus: 'CONFIRMED', remotesStatus: 'NOT_APPLICABLE', accessCodesStatus: 'UNKNOWN', file: [FILE] });
  assert.deepEqual(calls, [['day', { signingCompleted: true, copiesReceived: true, possessionConfirmed: true, keysStatus: 'CONFIRMED', remotesStatus: 'NOT_APPLICABLE', signedClosingDocumentId: FILE }]]);
  assert.deepEqual(review.confirmation.fields.at(-1), { label: 'Signed closing papers', value: 'signed.pdf' });
  assert.match(review.confirmation.description, /does not check it.*separate step/);
});

test('the appointment is the time at the home, and reopening shows the same one', async () => {
  enterAskExecutionContext({ propertyTimezone: 'America/New_York' });
  const review = await save('CLOSING_APPOINTMENT', { day: { precision: 'EXACT_DATE', value: '2027-03-12' }, time: '14:30', format: 'IN_PERSON', location: 'Acme Title' });
  assert.deepEqual(calls, [['title', { closingAppointmentAt: '2027-03-12T19:30:00.000Z', closingAppointmentFormat: 'IN_PERSON', closingLocation: 'Acme Title' }]]);
  assert.match(review.confirmation.fields[0].value, /Mar 12, 2027.*2:30\sPM/);
  day.appointment = { scheduledAt: '2027-03-12T19:30:00.000Z', format: 'IN_PERSON', location: 'Acme Title' };
  const again = (await open('CLOSING_APPOINTMENT')).captureRequests[0].currentAnswer;
  assert.deepEqual(again, { day: { precision: 'EXACT_DATE', value: '2027-03-12' }, time: '14:30', format: 'IN_PERSON', location: 'Acme Title' });
  assert.equal((await open('CLOSING_APPOINTMENT', again)).reasonCode, 'BUYER_SETUP_UNCHANGED');
});

test('bad answers, no change, a change elsewhere and a recorded closing are all refused', async () => {
  for (const [kind, bad] of [['CLOSING_BEFORE', { ready: ['signingCompleted'] }], ['CLOSING_AT', { done: [], keysStatus: 'LOST' }], ['CLOSING_APPOINTMENT', { day: '2027-02-31', time: '10:00', format: 'REMOTE' }], ['CLOSING_APPOINTMENT', { day: '2027-03-01', time: '2:30', format: 'REMOTE' }]]) {
    assert.equal((await open(kind, bad)).reasonCode, 'BUYER_SETUP_INPUT_INVALID', JSON.stringify(bad));
  }
  assert.equal((await open('CLOSING_BEFORE', {})).reasonCode, 'BUYER_SETUP_UNCHANGED');
  const review = await open('CLOSING_BEFORE', { ready: ['questionsResolved'] });
  day = { ...day, workspace: { identificationReady: true } };
  await assert.rejects(() => confirm(review.parameters), (e) => e.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  day = { ...day, workspace: { professionalClosingConfirmedAt: '2027-01-01T00:00:00.000Z' } };
  for (const kind of ['CLOSING_BEFORE', 'CLOSING_AT', 'CLOSING_APPOINTMENT']) assert.equal((await open(kind)).reasonCode, 'BUYER_SETUP_CLOSED');
  assert.deepEqual(calls, []);
});

test('a purchase still in due diligence can be recorded as closed; one already owned cannot', async () => {
  const { HomeBuyerTaskService } = require('../../src/services/HomeBuyerTask.service.ts');
  const inventory = require('../../src/services/propertyDocuments/propertyDocumentInventory.service.ts');
  const records = require('../../src/services/homeRecords.service.ts');
  const workspace = { id: 'w1', professionalClosingConfirmedAt: null, signedClosingDocumentId: FILE, attendees: [], requiredDocuments: [],
    ...Object.fromEntries(['identificationReady', 'requiredDocumentsReady', 'fundsReadinessReviewed', 'blockersReviewed', 'questionsResolved', 'signingCompleted', 'copiesReceived', 'possessionConfirmed'].map((k) => [k, true])),
    ...Object.fromEntries(['keysStatus', 'remotesStatus', 'accessCodesStatus', 'mailboxAccessStatus', 'warrantiesManualsStatus'].map((k) => [k, 'CONFIRMED'])) };
  let stage = 'DUE_DILIGENCE'; const claims = [];
  HomeBuyerTaskService.getOrCreateChecklist = async () => ({ id: 'c1', stage });
  prisma.homeBuyerChecklist.findUnique = async () => ({ status: 'ACTIVE' });
  prisma.buyerClosingDayWorkspace.findUnique = async () => workspace;
  prisma.buyerTitleEscrowWorkspace.findUnique = async () => ({ responsibleContactId: 'k1', closingAppointmentAt: new Date(), closingAppointmentFormat: 'IN_PERSON' });
  prisma.buyerJourneyContact.findFirst = async () => ({ id: 'k1' });
  inventory.resolvePropertyDocuments = async () => [{ id: FILE }];
  records.linkRecordToEntityInTransaction = async () => {};
  BuyerAcquisitionService.ensureClosingRepairHandoff = async () => {};
  const any = new Proxy({}, { get: (_, method) => async () => (method === 'count' ? 0 : method === 'findMany' ? [] : { ...workspace, id: 'x' }) });
  const tx = new Proxy({ $queryRaw: async () => [{ status: 'ACTIVE' }],
    // What the close rests on is read under the lock (FRD 1.707).
    buyerTitleEscrowWorkspace: prisma.buyerTitleEscrowWorkspace, buyerJourneyContact: prisma.buyerJourneyContact,
    homeBuyerChecklist: { updateMany: async (q) => { claims.push(q); return { count: q.where.stage.in.includes(stage) ? 1 : 0 }; }, findUniqueOrThrow: async () => ({ id: 'c1', planStartDate: new Date(), targetCloseDate: null, moveInDate: null, ownershipStartedAt: new Date() }) } },
  { get: (own, model) => own[model] ?? any });
  prisma.$transaction = async (work) => work(tx);
  const close = () => realConfirm.call(BuyerClosingDayService, 'u1', 'p1', { professionalClosingComplete: true, closedAt: '2026-12-30T12:00:00.000Z' });
  await close();
  assert.equal(claims.length, 1);
  assert.equal(claims[0].data.stage, 'CLOSED');
  assert.equal(claims[0].data.ownershipStartedAt.toISOString(), '2026-12-30T12:00:00.000Z');
  assert.deepEqual([claims[0].where.status, claims[0].where.ownershipStartedAt], ['ACTIVE', null], 'a paused, cancelled or owned home is still refused');
  stage = 'HANDED_OFF';
  await assert.rejects(close, (e) => e.code === 'BUYER_CLOSE_TRANSITION_UNAVAILABLE');
  assert.equal(claims.length, 2, 'refused by the claim itself, which undoes the rest');
});
