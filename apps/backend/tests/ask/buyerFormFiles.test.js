const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// Home Buyer second review, step 3 (2027-01-01): a file on each buyer form is kept by its Home Records id, through the call the website makes, only once confirmed.
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
const { prisma } = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { BuyerContractService } = require('../../src/services/buyerContract.service.ts');
const { BuyerPurchaseLoanEstimateService } = require('../../src/services/buyerPurchaseLoanEstimate.service.ts');
const { BuyerInsuranceService } = require('../../src/services/buyerInsurance.service.ts');
const { BuyerWalkthroughService } = require('../../src/services/buyerWalkthrough.service.ts');
const { BuyerTitleEscrowService } = require('../../src/services/buyerTitleEscrow.service.ts');
const { BuyerClosingDisclosureService } = require('../../src/services/buyerClosingDisclosure.service.ts');
const { cdCommandResult } = require('../../src/services/ask/handlers/buyerClosingDisclosureCommands.handler.ts');
const { BuyerClosingDayService } = require('../../src/services/buyerClosingDay.service.ts');
const { contractCommandResult } = require('../../src/services/ask/handlers/buyerContractCommands.handler.ts');
const { leCommandResult } = require('../../src/services/ask/handlers/buyerLoanEstimateCommands.handler.ts');
const { insuranceCommandResult } = require('../../src/services/ask/handlers/buyerInsuranceCommands.handler.ts');
const { walkthroughCommandResult } = require('../../src/services/ask/handlers/buyerWalkthroughCommands.handler.ts');
const { setupCommandResult } = require('../../src/services/ask/handlers/buyerPlanSetupCommands.handler.ts');

const FILE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';
const record = (id, title) => ({ id, title, recordType: 'OTHER', sensitivity: 'STANDARD', currentVersionId: 'v', currentVersion: { mimeType: 'application/pdf' } });
const records = [record(FILE, 'scan.pdf'), record(OTHER, 'other.pdf')];
const calls = [];
const log = (name) => async (...args) => { calls.push([name, ...args.slice(2)]); return {}; };
test.before(() => {
  prisma.propertyRecord.findMany = async ({ where }) => {
    assert.equal(where.visibility, 'HOUSEHOLD'); assert.deepEqual(where.currentVersion, { is: { scanStatus: 'CLEAN' } });
    return where.id ? records.filter((r) => where.id.in.includes(r.id)) : records;
  };
  BuyerContractService.get = async () => ({ propertyAddress: '1 A St', workspace: { revisions: [{ id: 'd1', status: 'DRAFT', revisionNumber: 1, updatedAt: 'x', buyerNames: [], sellerNames: [], includedItems: [], excludedItems: [], agreedRepairs: [], contingencies: [], sourceDocumentId: OTHER }] } });
  BuyerContractService.updateDraft = log('contract');
  BuyerPurchaseLoanEstimateService.list = async () => ({ purchasePath: 'FINANCED', selection: null, offers: [] });
  BuyerPurchaseLoanEstimateService.createOffer = log('offer');
  BuyerInsuranceService.get = async () => ({ workspace: { updatedAt: 'x', selectedQuoteId: 'q1', boundPolicyId: null, lenderProofStatus: 'PENDING', closingProofStatus: 'PENDING', requirements: [], quotes: [{ id: 'q1', carrierName: 'Acme', status: 'SELECTED', annualPremiumCents: 100, validUntil: null, updatedAt: 'x' }] } });
  for (const name of ['createQuote', 'update', 'bind']) BuyerInsuranceService[name] = log(name);
  BuyerWalkthroughService.get = async () => ({ workspace: { completedAt: null, updatedAt: 'x', observations: [{ id: 'o1', area: 'Hall', category: 'OTHER', status: 'ISSUE', notes: null, evidenceDocumentId: OTHER, updatedAt: 'x' }], issues: [{ id: 'i1', title: 'Crack', category: 'OTHER', status: 'OPEN', blocking: false, sourceObservationId: 'o9', routedToRole: null, updatedAt: 'x' }] } });
  BuyerClosingDisclosureService.get = async () => ({ selectedLoanEstimate: {}, workspace: { id: 'w', updatedAt: 'x', questions: [], revisions: [{ id: 'cd1', status: 'DRAFT', revisionNumber: 1, updatedAt: 'x', sourceDocumentId: OTHER }] } });
  BuyerClosingDisclosureService.updateDraft = log('disclosure');
  for (const name of ['createObservation', 'createIssue']) BuyerWalkthroughService[name] = log(name);
  for (const name of ['updateObservation', 'updateIssue']) BuyerWalkthroughService[name] = log(name);
  BuyerTitleEscrowService.get = async () => ({ contact: null, workspace: { titleCommitmentDocumentId: OTHER }, documents: [{ id: OTHER, name: 'old title.pdf' }] });
  BuyerTitleEscrowService.update = log('title');
  BuyerClosingDayService.get = async () => ({ signedDocument: null });
  BuyerClosingDayService.update = log('signed');
});

const fileFields = (result) => result.captureRequests[0].inputSchema.fields.filter((f) => f.inputSchema.type === 'DOCUMENT_MULTI_SELECT');
const confirm = (operationId, parameters) => confirmCapabilityInvoke(operationId, { userId: 'u1', execution: { id: 'e1', propertyId: 'p1', createdAt: new Date() }, access: { role: 'OWNER' }, parameters, command: getAskDomainCommandByOperation(operationId) });
const launch = (kind, entityId = null) => ({ kind, entityId, sourceExecutionId: null });
const cases = [
  ['the signed contract', 'BUYER_CONTRACT_COMMAND', contractCommandResult, launch('DRAFT_EDIT'), { file: [FILE] }, [['contract', 'd1', { sourceDocumentId: FILE }]], /already attached/],
  ['a Loan Estimate', 'BUYER_LOAN_ESTIMATE_COMMAND', leCommandResult, launch('OFFER_ADD'), { lenderName: 'Bank', file: [FILE] }, [['offer', { lenderName: 'Bank', sourceType: 'MANUAL', sourceDocumentId: FILE }]], /Optional/],
  ['the Closing Disclosure', 'BUYER_CLOSING_DISCLOSURE_COMMAND', cdCommandResult, launch('DRAFT_EDIT'), { loanAmount: 300000, file: [FILE] }, [['disclosure', 'cd1', { loanAmountCents: 30000000, sourceDocumentId: FILE }]], /already attached/],
  ['an insurance quote', 'BUYER_INSURANCE_COMMAND', insuranceCommandResult, launch('QUOTE_ADD'), { carrierName: 'Acme', file: [FILE] }, [['createQuote', { carrierName: 'Acme', sourceDocumentId: FILE }]], /Optional/],
  ['proof of insurance', 'BUYER_INSURANCE_COMMAND', insuranceCommandResult, launch('PROOF'), { file: [FILE] }, [['update', { binderDocumentId: FILE }]], /Optional/],
  ['the binder with a binding', 'BUYER_INSURANCE_COMMAND', insuranceCommandResult, launch('BIND'), { policyNumber: 'P1', effectiveDate: '2027-01-01', expiresDate: '2028-01-01', file: [FILE] },
    [['update', { binderDocumentId: FILE }], ['bind', { quoteId: 'q1', policyNumber: 'P1', effectiveAt: '2027-01-01T12:00:00.000Z', expiresAt: '2028-01-01T12:00:00.000Z' }]], /Optional/],
  ['a photo of an observation', 'BUYER_WALKTHROUGH_COMMAND', walkthroughCommandResult, launch('OBSERVATION_ADD'), { area: 'Hall', category: 'OTHER', status: 'ISSUE', file: [FILE] }, [['createObservation', { area: 'Hall', category: 'OTHER', status: 'ISSUE', evidenceDocumentId: FILE }]], /Optional/],
  ['a newer photo of an observation', 'BUYER_WALKTHROUGH_COMMAND', walkthroughCommandResult, launch('OBSERVATION_REVIEW', 'o1'), { status: 'ISSUE', file: [FILE] }, [['updateObservation', 'o1', { status: 'ISSUE', evidenceDocumentId: FILE }]], /already attached/],
  ['a photo of an issue', 'BUYER_WALKTHROUGH_COMMAND', walkthroughCommandResult, launch('ISSUE_ADD', 'o1'), { category: 'OTHER', title: 'Crack', blocking: 'NO', file: [FILE] }, [['createIssue', { sourceObservationId: 'o1', category: 'OTHER', title: 'Crack', blocking: false, evidenceDocumentId: FILE }]], /Optional/],
  ['a photo of the repair', 'BUYER_WALKTHROUGH_COMMAND', walkthroughCommandResult, launch('ISSUE_UPDATE', 'i1'), { status: 'RESOLVED', file: [FILE] }, [['updateIssue', 'i1', { status: 'RESOLVED', evidenceDocumentId: FILE }]], /Optional/],
  ['the survey', 'BUYER_PLAN_SETUP_COMMAND', setupCommandResult, launch('TITLE_FILES'), { survey: [FILE] }, [['title', { surveyDocumentId: FILE }]], /Now: old title\.pdf/],
  ['the signed papers', 'BUYER_PLAN_SETUP_COMMAND', setupCommandResult, launch('SIGNED_PAPERS'), { file: [FILE] }, [['signed', { signedClosingDocumentId: FILE }]], /Optional/],
];
for (const [name, operation, result, where, answer, saved, help] of cases) {
  test(`${name}: offered, named in the review, saved only once confirmed`, async () => {
    calls.length = 0;
    const form = await result('u1', 'p1', where);
    assert.equal(form.status, 'NEEDS_CONTEXT', JSON.stringify(form.blocks));
    const [field] = fileFields(form);
    assert.match(field.helpText, help);
    assert.deepEqual(field.inputSchema.options.map((o) => o.label), ['scan.pdf', 'other.pdf']);
    assert.equal(field.inputSchema.uploadTarget, 'HOME_RECORDS');
    assert.match(field.inputSchema.uploadRecord.notice, /everyone in your household/);
    const groups = form.captureRequests[0].inputSchema.groups;
    if (groups) assert.ok(groups.some((g) => g.fieldKeys.includes('file')), 'the field belongs to a step');
    const review = await result('u1', 'p1', where, answer);
    assert.equal(review.status, 'NEEDS_CONFIRMATION', JSON.stringify(review.blocks));
    assert.ok(review.confirmation.fields.some((f) => /scan\.pdf$/.test(f.value)), JSON.stringify(review.confirmation.fields));
    assert.equal(calls.length, 0);
    const done = await confirm(operation, review.parameters);
    assert.equal(done.result.status, 'COMPLETED');
    assert.deepEqual(calls, saved);
    // Gone, private or not checked yet: refused, and nothing is saved.
    const key = Object.keys(answer).find((k) => Array.isArray(answer[k]));
    await assert.rejects(result('u1', 'p1', where, { ...answer, [key]: [GONE] }), (error) => error.code === 'ASK_CAPTURE_VALIDATION_ERROR');
  });
}

test('the same file again is nothing to change, and a form with no file still asks for one', async () => {
  const same = await setupCommandResult('u1', 'p1', launch('TITLE_FILES'), { titleReport: [OTHER] });
  assert.equal(same.reasonCode, 'BUYER_SETUP_UNCHANGED');
  for (const kind of ['TITLE_FILES', 'SIGNED_PAPERS']) assert.equal((await setupCommandResult('u1', 'p1', launch(kind), {})).reasonCode, 'BUYER_SETUP_INPUT_INVALID');
});

test('when Home Records cannot be listed a file can still be added', async () => {
  const list = prisma.propertyRecord.findMany;
  prisma.propertyRecord.findMany = async () => { throw new Error('down'); };
  try { assert.deepEqual(fileFields(await setupCommandResult('u1', 'p1', launch('SIGNED_PAPERS')))[0].inputSchema.options, []); } finally { prisma.propertyRecord.findMany = list; }
});
