const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { prisma } = require('../../src/lib/prisma.ts');
const access = require('../../src/services/propertyAccess.service.ts');
const { HomeBuyerTaskService } = require('../../src/services/HomeBuyerTask.service.ts');
const { BuyerAcquisitionService } = require('../../src/services/buyerAcquisition.service.ts');
const { BuyerClosingDayService } = require('../../src/services/buyerClosingDay.service.ts');
const { BuyerWalkthroughService } = require('../../src/services/buyerWalkthrough.service.ts');

// Someone else's change, saved after the confirmation is sent and before the plan lock is taken, must count (FRD 1.707). No database: `onLock` plays that change.
const CHECKS = ['identificationReady', 'requiredDocumentsReady', 'fundsReadinessReviewed', 'blockersReviewed', 'questionsResolved', 'signingCompleted', 'copiesReceived', 'possessionConfirmed'];
const ITEMS = ['keysStatus', 'remotesStatus', 'accessCodesStatus', 'mailboxAccessStatus', 'warrantiesManualsStatus'];
let state; let writes; let onLock;
const row = (key) => ({ findUnique: async () => (state[key] ? structuredClone(state[key]) : null), update: async ({ data }) => { writes.push(key); return { ...state[key], ...data }; } });
const stub = {
  buyerClosingDayWorkspace: row('closing'), buyerTitleEscrowWorkspace: row('title'), buyerWalkthroughWorkspace: row('walkthrough'),
  buyerJourneyContact: { findFirst: async () => state.contact }, propertyRecord: { findMany: async () => state.records },
  homeBuyerChecklist: { findUnique: async () => ({ status: 'ACTIVE' }) },
  homeEvent: { upsert: async () => { writes.push('event'); return { id: 'e1' }; } }, homeEventEvidence: { upsert: async () => ({}) },
};
const saved = [];
const swap = (target, key, value) => { saved.push([target, key, target[key]]); Object.defineProperty(target, key, { value, configurable: true, writable: true }); };

test.beforeEach(() => {
  writes = []; onLock = () => {};
  state = {
    closing: { id: 'w1', professionalClosingConfirmedAt: null, signedClosingDocumentId: 'd1', ...Object.fromEntries(CHECKS.map((k) => [k, true])), ...Object.fromEntries(ITEMS.map((k) => [k, 'CONFIRMED'])) },
    title: { closingAppointmentAt: new Date(), closingAppointmentFormat: 'IN_PERSON', responsibleContactId: 'c1' }, contact: { id: 'c1' }, records: [{ id: 'd1', title: 'Signed', recordType: 'CLOSING_DOCUMENT' }],
    walkthrough: { id: 'k1', checklistId: 'b1', completedAt: null, observations: [{ id: 'o1', status: 'ACCEPTABLE' }], issues: [] },
  };
  for (const [key, value] of Object.entries(stub)) swap(prisma, key, value);
  swap(prisma, '$transaction', async (run) => run({ ...stub, $queryRaw: async () => { onLock(); return [{ status: 'ACTIVE' }]; } }));
  swap(access, 'resolvePropertyAccess', async () => ({ role: 'OWNER' }));
  swap(HomeBuyerTaskService, 'getOrCreateChecklist', async () => ({ id: 'b1', stage: 'DUE_DILIGENCE' }));
  swap(BuyerAcquisitionService, 'applyConfirmedClose', async () => { writes.push('close'); });
  for (const service of [BuyerClosingDayService, BuyerWalkthroughService]) { swap(service, 'get', async () => ({})); swap(service, 'reconcile', async () => {}); }
  // Linking the papers is the last write; everything before it has been checked by then.
  stub.propertyRecord.findFirst = async () => ({ id: 'd1', currentVersionId: null }); stub.propertyRecordLink = { upsert: async () => ({}) };
});
test.afterEach(() => { for (const [target, key, value] of saved.splice(0).reverse()) Object.defineProperty(target, key, { value, configurable: true, writable: true }); });
const close = () => BuyerClosingDayService.confirmProfessionalClose('u1', 'p1', { professionalClosingComplete: true, closedAt: '2026-12-30T12:00:00.000Z', confirmationNotes: null });

test('with nothing changed, the close is recorded', async () => { await close(); assert.deepEqual(writes, ['closing', 'close', 'event']); });
for (const [name, change, code] of [
  ['a checklist item is unticked', () => { state.closing.requiredDocumentsReady = false; }, 'CLOSING_DAY_INCOMPLETE'],
  ['an item goes back to not confirmed', () => { state.closing.keysStatus = 'UNKNOWN'; }, 'CLOSING_DAY_INCOMPLETE'],
  ['the signed papers go to trash', () => { state.records = []; }, 'CLOSING_DAY_SIGNED_RECORD_REQUIRED'],
  ['the appointment is cleared', () => { state.title.closingAppointmentAt = null; }, 'CLOSING_DAY_APPOINTMENT_INCOMPLETE'],
  ['the contact is removed', () => { state.contact = null; }, 'CLOSING_DAY_APPOINTMENT_INCOMPLETE'],
]) test(`the close is refused when ${name} during the confirmation`, async () => {
  onLock = change;
  await assert.rejects(close, { code });
  assert.deepEqual(writes, []);
});
test('a close someone else has just recorded is left as it is', async () => {
  onLock = () => { state.closing.professionalClosingConfirmedAt = new Date(); };
  await close(); assert.deepEqual(writes, []);
});
test('the walkthrough completes, unless an issue is recorded during the confirmation', async () => {
  await BuyerWalkthroughService.complete('u1', 'p1'); assert.deepEqual(writes, ['walkthrough']);
  writes = [];
  onLock = () => { state.walkthrough.issues = [{ id: 'i1', status: 'OPEN', sourceObservationId: null }]; };
  await assert.rejects(() => BuyerWalkthroughService.complete('u1', 'p1'), { code: 'BUYER_WALKTHROUGH_ISSUE_ROUTING_REQUIRED' });
  assert.deepEqual(writes, []);
});
