// FRD 1.693: Plan and monitor, step 1 (PM-01 to PM-05, PM-18). No database, network or browser.
const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-placeholder-key';

const { prisma } = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { getAskOperationDefinition } = require('../../src/services/ask/askOperationRegistry.ts');
const { diyProjectsFromView } = require('../../src/services/ask/handlers/diyProjectCenter.handler.ts');
const { diyTemplateBrowseFromItems } = require('../../src/services/ask/handlers/diyProjectStart.handler.ts');
const { projectTrackerCreateResult } = require('../../src/services/ask/handlers/projectTracker.handler.ts');
const { PROJECT_TRACKER_CREATE_DIY_ACTION } = require('../../src/services/ask/support/projectTrackerConstants.ts');
const hoa = require('../../src/services/ask/handlers/hoaComplianceCommands.handler.ts');
const { hoaComplianceService } = require('../../src/services/hoaCompliance.service.ts');
const { parseHoaFormAnswer } = require('../../src/services/ask/support/hoaComplianceCommand.ts');
const { submitAskCapture } = require('../../src/services/ask/execution/askCapture.ts');
const { homeRecordsService } = require('../../src/services/homeRecords.service.ts');
const intake = require('../../src/services/ask/askIntake.service.ts');
const { getAskIntakeConfigHandler } = require('../../src/controllers/askIntake.controller.ts');

const { validateAskSemanticAnswerRelevance } = require('../../src/services/ask/askSemanticAnswerValidator.ts');
/** An answer that reads as being about something else is withheld, whatever it says. */
const relevant = (operationId, question, result) => { const verdict = validateAskSemanticAnswerRelevance({ operationId, question, result }); assert.equal(verdict.outcome, 'PASS', `${question}: ${JSON.stringify(verdict.reasonCodes)} ${verdict.competingOperationId}`); };

const none = { findMany: async () => [], count: async () => 0, findFirst: async () => null, findUnique: async () => null, groupBy: async () => [] };
let role; let saved;
test.beforeEach(() => {
  role = 'OWNER';
  saved = { resolve: propertyAccess.resolvePropertyAccess, association: hoaComplianceService.getAssociation, create: homeRecordsService.create, models: {} };
  for (const model of ['incident', 'claim', 'askExecution', 'askSession', 'askCaptureReceipt', 'property', 'projectRecord', 'propertyRecord']) { saved.models[model] = prisma[model]; prisma[model] = { ...none }; }
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
});
test.afterEach(() => {
  propertyAccess.resolvePropertyAccess = saved.resolve; hoaComplianceService.getAssociation = saved.association; homeRecordsService.create = saved.create;
  for (const [model, value] of Object.entries(saved.models)) prisma[model] = value;
});

const shown = (operationId, question, result, sourceId) => validateAskAnswerTrust({
  question, operationId, propertyId: 'p1',
  result: { ...result, parameters: { answerTrustEvidence: { schemaVersion: '1.0', sources: [{ sourceId, operationId, status: 'COMPLETE', scope: 'FULL', freshness: 'CURRENT', observedAt: new Date().toISOString() }] } } },
}).result;
const actionsOf = (result) => result.blocks.flatMap((block) => (block.actions ?? []).map((action) => action.label));

test('emergency follow-up with nothing recorded still shows its way to record the damage, and a viewer is not offered it', async () => {
  const ask = () => capabilityInvoke('INCIDENT_CONTINUATION', { userId: 'u1', propertyId: 'p1', message: 'Follow up on a home emergency' }, { propertyAccess: { role, userId: 'u1', propertyId: 'p1' } });
  const result = shown('INCIDENT_CONTINUATION', 'Follow up on a home emergency', await ask(), 'incident-claim.continuation');
  for (const question of ['Follow up on a home emergency', 'The emergency is over; help me document the incident']) relevant('INCIDENT_CONTINUATION', question, result);
  const empty = result.blocks.find((block) => block.type === 'EMPTY_STATE');
  assert.equal(empty.title, 'Record what happened');
  assert.match(empty.body, /starts a draft claim for your own records; nothing is sent to your insurer/);
  assert.deepEqual(empty.actions.map((action) => [action.label, action.operationId]), [['Record damage or a loss', 'CLAIM_FILE']]);
  role = 'VIEWER';
  assert.deepEqual(actionsOf(await ask()), []);
});

test('the other two answers whose parts were removed are allowed them', () => {
  assert.ok(getAskOperationDefinition('INSPECTION_NEGOTIATION_PACKAGE').allowedBlockTypes.includes('EMPTY_STATE'));
  assert.ok(getAskOperationDefinition('HOME_WORK_ITEM_COMMAND').allowedBlockTypes.includes('GROUPED_LIST'));
});

test('a project of one’s own can be started from every DIY answer, and its tracked projects are listed there', () => {
  const check = (result) => shown('DIY_PROJECTS', 'Show my DIY projects', result, 'diy.projects');
  for (const toStart of [true, false]) {
    assert.ok(actionsOf(check(diyProjectsFromView({ items: [], nextCursor: null }, 'p1', true, 0, toStart))).includes('Start my own project'));
    assert.ok(!actionsOf(check(diyProjectsFromView({ items: [], nextCursor: null }, 'p1', false, 0, toStart))).includes('Start my own project'));
  }
  const own = check(diyProjectsFromView({ items: [], nextCursor: null }, 'p1', true, 0, false, [{ id: 'proj-1', name: 'Garden shed', status: 'PLANNING' }]));
  assert.equal(own.blocks[0].title, '1 active DIY project');
  for (const toStart of [true, false]) for (const tracked of [[], [{ id: 'proj-1', name: 'Garden shed', status: 'PLANNING' }]]) relevant('DIY_PROJECTS', 'Show my DIY projects', diyProjectsFromView({ items: [], nextCursor: null }, 'p1', true, 0, toStart, tracked));
  const list = own.blocks.find((block) => block.type === 'GROUPED_LIST');
  assert.deepEqual(list.sections.map((section) => [section.title, section.items[0].title, section.items[0].status, section.items[0].actions[0].operationId]), [['Your own projects', 'Garden shed', 'Planning', 'PROJECT_TRACKER_PROJECTS']]);
  const browse = (canStart) => shown('DIY_TEMPLATE_BROWSE', 'Show the DIY projects I can start.', diyTemplateBrowseFromItems({ items: [], hasMore: false }, 'p1', canStart), 'diy.template-browse');
  assert.deepEqual(actionsOf(browse(true)), ['Start my own project', 'See seasonal home care']);
  assert.deepEqual(actionsOf(browse(false)), ['See seasonal home care']);
});

test('“Start my own project” opens the project form with the household doing the work', async () => {
  const launch = (message) => capabilityInvoke('PROJECT_TRACKER_CREATE', { userId: 'u1', propertyId: 'p1', message, launchContext: { surface: 'ASK', operationId: 'PROJECT_TRACKER_CREATE', actionId: PROJECT_TRACKER_CREATE_DIY_ACTION.id } });
  assert.equal((await launch(PROJECT_TRACKER_CREATE_DIY_ACTION.message)).captureRequests[0].currentAnswer.fulfillmentMode, 'DIY');
  assert.equal((await launch('Start a tracked home project.')).captureRequests[0].currentAnswer.fulfillmentMode, 'PROVIDER');
  assert.equal((await launch('Start something')).status, 'NOT_APPLICABLE');
});

test('the project review reads as it will be saved: dates, cents and plain words', async () => {
  const form = { name: 'Deck', projectType: 'DECK_PATIO', fulfillmentMode: 'DIY', contractorName: null, contractAmountDollars: 1250.5, startDate: '2026-12-31', expectedEndDate: '2027-02-01',
    permitApplicability: 'UNKNOWN', hoaApplicability: 'NOT_REQUIRED', hoaApplicabilityBasis: 'No HOA', initialMilestoneName: 'Order lumber', initialMilestoneDate: null, contractDocumentIds: [] };
  const rows = async (over = {}) => Object.fromEntries((await projectTrackerCreateResult('u1', 'p1', { ...form, ...over }, null)).confirmation.fields.map((field) => [field.label, field.value]));
  assert.deepEqual(await rows(), {
    Type: 'Deck / Patio', 'Who’s doing the work': 'You or your household', 'Estimated budget': '$1,250.50', 'Start date': 'Dec 31, 2026', 'Expected finish': 'Feb 1, 2027',
    'First milestone': 'Order lumber', Permit: 'Not sure yet', 'HOA approval': 'Not required',
  });
  const hired = await rows({ fulfillmentMode: 'PROVIDER', contractorName: 'Acme', contractAmountDollars: 18000 });
  assert.equal(hired['Who’s doing the work'], 'Acme');
  assert.equal(hired['Contract amount'], '$18,000');
});

const HOA = { name: 'Maple HOA', managementCompany: '', contactName: '', contactEmail: '', contactPhone: '', duesAmount: '250', duesFrequency: '', nextDueDate: '', notes: 'Gate code' };
test('HOA dues without a frequency come back on the form, with the problem on its field and every answer kept', async () => {
  hoaComplianceService.getAssociation = async () => null;
  const launch = { kind: 'ASSOCIATION', entityId: 'p1', sourceExecutionId: null };
  const opened = await hoa.hoaCommandResult('u1', 'p1', launch);
  const frequency = opened.captureRequests[0].editor.fields.find((field) => field.key === 'duesFrequency');
  assert.deepEqual(frequency.requiredWith, { field: 'duesAmount', message: 'Choose how often these dues are paid.' });
  const again = await hoa.hoaCommandResult('u1', 'p1', launch, HOA);
  assert.equal(again.status, 'NEEDS_CONTEXT');
  assert.deepEqual(again.captureRequests[0].editor.errors, { duesFrequency: 'Choose how often these dues are paid.' });
  assert.equal(again.captureRequests[0].currentAnswer.notes, 'Gate code');
  assert.equal(again.captureRequests[0].currentAnswer.duesAmount, '250.00');
});

test('sending that form no longer fails with “Check the form and try again.”', async () => {
  hoaComplianceService.getAssociation = async () => null;
  prisma.askExecution = { ...none, findFirst: async () => ({ id: 'e1', userId: 'u1', sessionId: 's1', propertyId: 'p1', operationId: 'HOA_COMPLIANCE_COMMAND', message: 'm', resultJson: { captureRequests: [] }, launchContextJson: {}, contextVersion: 'v',
    parametersJson: { hoaCommandLaunch: { kind: 'ASSOCIATION', entityId: 'p1', sourceExecutionId: null } } }) };
  const opened = await hoa.hoaCommandResult('u1', 'p1', { kind: 'ASSOCIATION', entityId: 'p1', sourceExecutionId: null });
  const { captureKey, requirementId, expectedContextVersion } = opened.captureRequests[0];
  // Saving the reply needs a database, so what matters here is that the form itself was not refused.
  const failure = await submitAskCapture('u1', 'e1', { captureKey, requirementId, expectedContextVersion, idempotencyKey: 'i1', answer: HOA }).then(() => null, (error) => error);
  assert.notEqual(failure?.code, 'ASK_CAPTURE_VALIDATION_ERROR');
  assert.doesNotMatch(String(failure?.message ?? ''), /Check the form/);
});

test('the other HOA forms name what to fix', () => {
  assert.equal(parseHoaFormAnswer('VIOLATION', { summary: '' }).message, 'Say what the notice is about, in up to 200 characters.');
  assert.equal(parseHoaFormAnswer('APPROVAL_ADD', { workType: 'FENCE', submittedDate: 'soon' }).message, 'Enter the submitted date as a full date.');
});

test('only an owner can limit a file to owners, and the choice is what is saved', async () => {
  const kept = [];
  homeRecordsService.create = async (input) => { kept.push(input.visibility); throw Object.assign(new Error('saved'), { code: 'SAVED' }); };
  const file = { buffer: Buffer.from('x'), originalname: 'Deed.pdf', mimetype: 'application/pdf', size: 10 };
  const add = (as, visibility) => intake.stageAskIntakeFile({ propertyId: 'p1', userId: 'u1', role: as }, file, { visibility }).catch((error) => error.code);
  assert.equal(await add('OWNER', 'OWNER_ONLY'), 'SAVED');
  assert.equal(await add('OWNER', undefined), 'SAVED');
  assert.equal(await add('CONTRIBUTOR', 'OWNER_ONLY'), 'ASK_INVALID_REQUEST');
  assert.equal(await add('OWNER', 'RECIPIENT_SELECTED'), 'ASK_INVALID_REQUEST');
  assert.deepEqual(kept, ['OWNER_ONLY', 'HOUSEHOLD']);
  const config = (householdRole) => { let sent; getAskIntakeConfigHandler({ householdRole }, { status: () => ({ json: (body) => { sent = body.data; } }) }); return sent; };
  assert.deepEqual(config('OWNER').visibilities, ['HOUSEHOLD', 'OWNER_ONLY']);
  assert.deepEqual(config('CONTRIBUTOR').visibilities, ['HOUSEHOLD']);
  assert.equal(config(undefined).visibilities, undefined);
  assert.doesNotMatch(config('OWNER').disclosures.sharing, /sensitivity/);
});
