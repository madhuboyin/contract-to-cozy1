const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Home Buyer second review, step 1 (2027-01-01): what a new owner can still ask about the purchase, and the tasks closing left behind.
const prismaModule = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { HomeBuyerTaskService } = require('../../src/services/HomeBuyerTask.service.ts');
const { evaluateAskAudienceApplicability, getAskAudiencePolicy } = require('../../src/services/ask/askAudiencePolicy.ts');
const { operatingModeForOwnershipState } = require('../../src/services/skills/context/propertyJourneyContext.contract.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { underContractOperation } = require('../../src/services/ask/support/underContractQuestion.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
require('../../src/services/ask/askOrchestrator.service.ts');

const STAGES = ['UNDER_CONTRACT', 'RECENT_OWNER', 'ESTABLISHED_OWNER', 'PREPARING_TRANSFER'];
const answered = (operationId, ownershipState, purpose = 'EXECUTION') => evaluateAskAudienceApplicability({
  policy: getAskAudiencePolicy(operationId), accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode: operatingModeForOwnershipState(ownershipState), ownershipState, purpose,
}).allowed;

test('the same buyer question at every stage of a home', () => {
  const matrix = [
    // question, [operation, answered?] for each of STAGES
    ["What's left before moving?", ['BUYER_MOVE_STATUS', true], ['BUYER_MOVE_STATUS', true], ['BUYER_MOVE_STATUS', false], ['BUYER_MOVE_STATUS', false]],
    ['What will my first 90 days cost?', ['BUYER_COST_READINESS', true], ['BUYER_COST_READINESS', true], ['BUYER_COST_READINESS', false], ['BUYER_COST_READINESS', false]],
    ['Show my remaining purchase tasks', ['BUYER_PLAN_STATUS', true], ['BUYER_PLAN_STATUS', true], ['BUYER_PLAN_STATUS', false], ['BUYER_PLAN_STATUS', false]],
    ['What should I check during the walkthrough?', ['BUYER_WALKTHROUGH_READINESS', true], ['BUYER_WALKTHROUGH_READINESS', false], ['BUYER_WALKTHROUGH_READINESS', false], ['BUYER_WALKTHROUGH_READINESS', false]],
    ['Which home costs less?', ...STAGES.map(() => ['CANDIDATE_HOMES_REVIEW', true])],
    ['What should I do next?', ['BUYER_PLAN_STATUS', true], ...STAGES.slice(1).map(() => ['HOME_ACTIONS', true])],
    ["What's overdue?", ['BUYER_DEADLINES', true], ...STAGES.slice(1).map(() => ['MAINTENANCE_STATUS', true])],
  ];
  for (const [message, ...expected] of matrix) {
    STAGES.forEach((stage, i) => {
      const operation = resolveAskRoutingCascade(message, { localRoutingEnabled: true, underContract: stage === 'UNDER_CONTRACT' && Boolean(underContractOperation(message)) }).operation.operationId;
      if (message !== 'Show my remaining purchase tasks') assert.equal(operation, expected[i][0], `${message} · ${stage}`);
      assert.equal(answered(expected[i][0], stage), expected[i][1], `${message} · ${stage}`);
    });
  }
});

test('only the work a plan carries past closing stays open to a new owner; everything else about closing does not', () => {
  const open = ['BUYER_PLAN_STATUS', 'BUYER_DEADLINES', 'BUYER_TASK_COMPLETE', 'BUYER_TASK_UPDATE', 'BUYER_MOVE_STATUS', 'BUYER_COST_READINESS'];
  for (const id of open) { assert.equal(answered(id, 'RECENT_OWNER'), true, id); assert.equal(answered(id, 'RECENT_OWNER', 'DISCOVERY'), true, id); assert.equal(answered(id, 'ESTABLISHED_OWNER'), false, id); }
  for (const id of ['BUYER_TASK_CREATE', 'BUYER_CONTRACT_TIMELINE', 'BUYER_DISCLOSURE_FUNDS_READINESS', 'BUYER_CLOSING_DAY_READINESS', 'BUYER_LIFECYCLE_UPDATE', 'BUYER_FINDING_DISPOSITION']) assert.equal(answered(id, 'RECENT_OWNER'), false, id);
});

const task = (id, over = {}) => ({ id, title: `Task ${id}`, description: null, status: 'PENDING', applicability: 'APPLICABLE', priority: 'NOW', phase: 'FIRST_30_DAYS', planStatus: 'ACTIVE', dueAt: null, userEditedAt: null, ...over });
let tasks; let role; let days; let writes;
const input = (message, over = {}) => ({ userId: 'u1', propertyId: 'p1', message, sessionId: 's', ...over });
const ask = (operationId, message, over) => capabilityInvoke(operationId, input(message, over));
const rows = (answer) => answer.blocks.find(b => b.type === 'GROUPED_LIST').sections;

const realPrisma = prismaModule.prisma;
test.after(() => { prismaModule.prisma = realPrisma; });
test.beforeEach(() => {
  role = 'OWNER'; days = 20; writes = [];
  tasks = [task('survey', { phase: 'CLOSING_PREP', title: 'Order the survey' }), task('locks', { title: 'Change the locks' })];
  propertyAccess.resolvePropertyAccess = async () => ({ role });
  HomeBuyerTaskService.getTasks = async () => tasks;
  HomeBuyerTaskService.updateTask = async (_u, _p, id, data) => { writes.push([id, data]); return { ...tasks.find(t => t.id === id), ...data }; };
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'RECENT_OWNER', overview: null, recentOwner: { journey: { stage: 'FIRST_30_DAYS', ownershipStartedAt: '2026-12-01T00:00:00Z', daysSinceOwnershipStart: days, progress: { resolved: 1, total: 2, percent: 50, active: 1 } } } });
  prismaModule.prisma = new Proxy({}, { get: (_t, model) => (model === 'then' ? undefined : {
    findFirst: async () => (model === 'homeBuyerTask' ? tasks.find(t => t.id === 'survey') : null), findUnique: async () => ({ timezone: 'America/New_York' }), findMany: async () => [], update: async () => ({}),
  }) });
});

test('tasks left from before closing are shown apart, and say what they hold up', async () => {
  for (const id of ['BUYER_PLAN_STATUS', 'BUYER_DEADLINES']) {
    const answer = await ask(id, 'Show my remaining purchase tasks');
    assert.match(answer.blocks[0].body, /Next up: Change the locks\. 1 task is still open.*1 task from before closing was never finished.*can’t move into your regular home care on day 90/, id);
    assert.doesNotMatch(answer.blocks[0].body, /Purchase tools/);
    assert.deepEqual(rows(answer).map(s => [s.title, s.items.map(i => i.id)]), [['Open tasks', ['locks']], ['Left from before closing', ['survey']]]);
    assert.deepEqual(rows(answer).map(s => s.items[0].actions.map(a => a.id)), [['buyer-task-complete', 'buyer-task-update'], ['buyer-task-complete', 'buyer-task-update', 'buyer-task-not-needed']]);
    const checked = validateAskAnswerTrust({ operationId: id, result: { ...answer, parameters: { ...answer.parameters, answerTrustEvidence: { schemaVersion: '1.0', sources: [completedAskAuthoritativeSourceEvidence(id, new Date().toISOString())] } } }, question: 'Show my remaining purchase tasks', propertyId: 'p1' });
    assert.ok(JSON.stringify(checked.result ?? checked).includes('buyer-task-not-needed'), `${id} keeps the button`);
  }
  days = 90;
  assert.match((await ask('BUYER_PLAN_STATUS', 'Show my remaining purchase tasks')).blocks[0].body, /your 90 days are up/);
  role = 'VIEWER';
  assert.ok(rows(await ask('BUYER_PLAN_STATUS', 'Show my remaining purchase tasks')).every(s => s.items[0].actions.length === 0));
});

test('with nothing left behind it says what happens by itself', async () => {
  tasks = [task('locks')];
  assert.match((await ask('BUYER_PLAN_STATUS', 'x')).blocks[0].body, /On day 90, anything still open moves into your regular home care/);
  tasks = [];
  const done = await ask('BUYER_PLAN_STATUS', 'x');
  assert.match(done.blocks[0].body, /Nothing is left to do.*by itself/);
  assert.equal(done.blocks.length, 1);
});

test('a leftover can be marked not needed, after a yes, and the save says so', async () => {
  const review = await ask('BUYER_TASK_UPDATE', 'Mark this Buyer Plan task as not needed', { launchContext: { entityType: 'BUYER_TASK', entityId: 'survey' } });
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.equal(review.confirmation.confirmLabel, 'Mark not needed');
  assert.equal(writes.length, 0);
  const { result } = await confirmCapabilityInvoke('BUYER_TASK_UPDATE', { execution: { id: 'e1', propertyId: 'p1' }, userId: 'u1', parameters: review.parameters, access: { role: 'OWNER' }, command: {} });
  assert.deepEqual(writes, [['survey', { status: 'NOT_NEEDED' }]]);
  assert.ok(result.blocks[0].details.some(d => d.value === 'Not needed'));
  // Named in words; and a date in the sentence still means a date.
  assert.equal((await ask('BUYER_TASK_UPDATE', 'Mark the survey closing task not needed')).parameters.buyerTaskId, 'survey');
  assert.equal((await ask('BUYER_TASK_UPDATE', 'Reschedule the survey closing task to 2027-02-01')).parameters.buyerTaskAction, 'RESCHEDULE');
});

test('a home that never had a purchase plan is not told to start one', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'HOMEOWNER', overview: null });
  for (const id of ['BUYER_PLAN_STATUS', 'BUYER_MOVE_STATUS', 'BUYER_COST_READINESS', 'BUYER_DEADLINES']) assert.match((await ask(id, 'x')).blocks[0].body, /already yours/, id);
});
