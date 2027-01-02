const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// ASK_COZY_INLINE_WORKSPACE_FRD v1.46: buyer-closing capability-card slice (first cut: the deadlines list's blocking
// tasks). Same fake-prisma harness as the other capability-card slice tests; the fake prisma throws on any model it
// was not given.

const prismaModule = require('../../src/lib/prisma.ts');
const { BUYER_TASK_ITEM_ACTIONS, buyerTaskItemActions, buyerDeadlineTaskRow } = require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { capabilityCardLaunch } = require('../../src/services/ask/askCapabilityCardLaunch.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { HomeBuyerTaskService } = require('../../src/services/HomeBuyerTask.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');

const originals = { prisma: prismaModule.prisma, getTasks: HomeBuyerTaskService.getTasks, resolveAccess: propertyAccess.resolvePropertyAccess };
let tasks;

const task = (id, overrides) => ({ id, title: `Task ${id}`, description: null, status: 'PENDING', applicability: 'APPLICABLE', priority: 'NOW', dueAt: null, userEditedAt: null, ...overrides });

function install() {
  tasks = [task('task-appraisal', { title: 'Order the appraisal' }), task('task-insurance', { title: 'Bind homeowners insurance' })];
  prismaModule.prisma = new Proxy({}, {
    get(_target, model) {
      if (model === 'then') return undefined;
      if (model === 'inspectionFinding') return { findMany: async () => [{ id: 'pipes', homeSystem: 'PLUMBING', subsystem: 'Drain', severity: 'MAJOR', buyerDisposition: 'PENDING_REVIEW', buyerDispositionAt: null }] };
      if (model === 'buyerClosingDayWorkspace') return { findUnique: async ({ select }) => ({
        requiredDocumentsReady: false, updatedAt: new Date(0), ...(select.requiredDocuments ? { requiredDocuments: ['Owner-only example'] } : {}),
      }) };
      if (model === 'property') return { findUnique: async () => ({ timezone: 'UTC' }) };
      if (model === 'householdMember') return { findMany: async () => ['one', 'two'].map(userId => ({ userId, user: { firstName: 'Alex', lastName: userId, email: userId + '@example.org' } })) };
      if (model === 'askExecution') return { findMany: async () => [] };
      throw new Error(`Unexpected prisma.${String(model)} access`);
    },
  });
  HomeBuyerTaskService.getTasks = async () => tasks;
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'CONTRIBUTOR', userId: 'u1', propertyId: 'p1' });
}

function restore() {
  prismaModule.prisma = originals.prisma;
  HomeBuyerTaskService.getTasks = originals.getTasks;
  propertyAccess.resolvePropertyAccess = originals.resolveAccess;
}

test.beforeEach(install);
test.afterEach(restore);

const propose = (entityId, message = BUYER_TASK_ITEM_ACTIONS[0].message) => capabilityInvoke('BUYER_TASK_COMPLETE', {
  userId: 'u1', propertyId: 'p1', message,
  launchContext: { surface: 'ASK_WORKSPACE', entityType: 'BUYER_TASK', entityId, operationId: 'BUYER_TASK_COMPLETE', sourceExecutionId: 'exec-deadlines' },
});

test('Mark complete proposes completing exactly the launched task, carrying the source list for refresh', async () => {
  for (const id of ['task-appraisal', 'task-insurance']) {
    const result = await propose(id);
    assert.equal(result.status, 'NEEDS_CONFIRMATION', id);
    assert.equal(result.parameters.buyerTaskId, id);
    assert.equal(result.parameters.sourceExecutionId, 'exec-deadlines');
  }
});

test('a launched task that is no longer open is refused, never swapped for another open task', async () => {
  tasks = [task('task-appraisal', { status: 'COMPLETED' }), task('task-insurance')];
  // Before FRD v1.46 the one remaining open task would have been proposed instead.
  const result = await propose('task-appraisal');
  assert.equal(result.status, 'NOT_APPLICABLE');
  assert.equal(result.reasonCode, 'BUYER_TASK_NO_LONGER_OPEN');
  assert.equal(result.parameters, undefined);
  // Even when the message names another open task, the launched id wins.
  assert.equal((await propose('task-appraisal', 'Mark the Task task-insurance buyer plan task complete')).reasonCode, 'BUYER_TASK_NO_LONGER_OPEN');
});

test('free-text completion without a launched task still matches by title', async () => {
  const result = await capabilityInvoke('BUYER_TASK_COMPLETE', { userId: 'u1', propertyId: 'p1', message: 'Mark the Bind homeowners insurance buyer plan task complete' });
  assert.equal(result.parameters.buyerTaskId, 'task-insurance');
});

test('blocking-task rows carry identity and Mark complete for contributors, link to no desktop page; viewers get no action', () => {
  const row = buyerDeadlineTaskRow({ id: 'task-appraisal', title: 'Order the appraisal', description: null, priority: 'NOW', status: 'PENDING', dueAt: null }, buyerTaskItemActions('CONTRIBUTOR'));
  assert.equal(row.entityType, 'BUYER_TASK');
  assert.equal(row.href, null);
  assert.deepEqual(row.actions.map((action) => [action.id, action.operationId]), [['buyer-task-complete', 'BUYER_TASK_COMPLETE'], ['buyer-task-update', 'BUYER_TASK_UPDATE']]);
  assert.deepEqual(buyerTaskItemActions('VIEWER'), []);
});

test('Mark complete survives the answer-trust whitelist for BUYER_DEADLINES', () => {
  const [action] = buyerTaskItemActions('OWNER');
  assert.equal(isAskActionApplicable({ action, operationId: 'BUYER_DEADLINES', propertyId: 'p1', householdRole: 'OWNER', authoritativeSourceAvailable: true }), true);
});

test('the buyer-closing card launches inline into the deadlines list, and its message routes there', () => {
  const launch = capabilityCardLaunch('buyer-closing').inlineLaunch;
  assert.equal(launch.operationId, 'BUYER_DEADLINES');
  assert.equal(resolveAskRoutingCascade(launch.message, { localRoutingEnabled: true }).operation.operationId, 'BUYER_DEADLINES');
});

// Buyer Plan batch of the handler sweep (docs/product/ASK_COZY_ALL_TOOLS_PARITY_IMPLEMENTATION.md): Ask never links to a desktop page
// (owner decision, 2026-10-10), so the buyer answers carry no Buyer Plan, Documents or Inspection Hub link. The real handlers run with the
// closing-home presentation stubbed.
const presentationOriginal = HomeBuyerTaskService.getClosingHomePresentation;
test.afterEach(() => { HomeBuyerTaskService.getClosingHomePresentation = presentationOriginal; });

const overview = (overrides = {}) => ({
  journey: { stage: 'DUE_DILIGENCE', progress: { total: 10, completed: 4, percent: 40 } },
  nextAction: { id: 'task-appraisal', title: 'Order the appraisal', checklistSection: 'APPRAISAL', status: 'PENDING', priority: 'NOW', dueAt: null, phase: 'DUE_DILIGENCE', description: null },
  blockers: [{ id: 'task-insurance', title: 'Bind homeowners insurance', status: 'PENDING', priority: 'NOW', dueAt: null, phase: 'DUE_DILIGENCE', description: null }],
  milestones: [],
  evidence: {
    documentsNeedingReviewCount: 2, documentCount: 5, verifiedDocumentCount: 3, openMaterialFindingCount: 1, inspectionReportCount: 1,
    inspectionState: 'CONFIRMED', documents: [], findings: [],
  },
  routes: { documents: '/dashboard/properties/p1/documents', inspection: '/dashboard/properties/p1/inspection-hub' },
  ...overrides,
});

test('the buyer status, document and inspection answers carry no desktop link', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'ACTIVE', overview: overview() });
  for (const operationId of ['BUYER_PLAN_STATUS', 'BUYER_DOCUMENT_READINESS', 'BUYER_INSPECTION_REVIEW']) {
    const result = await capabilityInvoke(operationId, { userId: 'u1', propertyId: 'p1', message: 'Where am I in my purchase?' });
    assert.ok(result.blocks.length > 0, operationId);
    const text = JSON.stringify(result);
    assert.equal(text.includes('/dashboard/'), false, operationId);
    // An action is an Ask command (a declared operation, no href); the inspection answer offers the inspection plan update (FRD v1.353).
    for (const block of result.blocks) {
      for (const action of block.actions ?? []) {
        assert.equal(action.href, undefined, `${operationId} ${block.id}`);
        // The document answer also opens the documents themselves, in Ask (FRD 1.706).
        const allowed = operationId === 'BUYER_DOCUMENT_READINESS' ? ['BUYER_PLAN_SETUP_COMMAND', 'DOCUMENT_LOOKUP'] : ['BUYER_PLAN_SETUP_COMMAND'];
        assert.ok(allowed.includes(action.operationId), `${operationId} ${block.id} ${action.operationId}`);
      }
    }
  }
});

test('a purchase with no active Buyer Plan says so and offers no link or "start it" step', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'CANDIDATE', overview: null });
  const result = await capabilityInvoke('BUYER_PLAN_STATUS', { userId: 'u1', propertyId: 'p1', message: 'Where am I in my purchase?' });
  assert.equal(result.reasonCode, 'BUYER_PLAN_NOT_ACTIVE');
  assert.deepEqual(result.blocks[0].actions, []);
  assert.match(result.blocks[0].body, /not currently available in Ask/);
  assert.equal(JSON.stringify(result).includes('/dashboard'), false);
});

test('a task that cannot be matched, and a task proposal, link to no desktop page', async () => {
  const unmatched = await capabilityInvoke('BUYER_TASK_COMPLETE', { userId: 'u1', propertyId: 'p1', message: 'Mark the thing complete' });
  assert.equal(unmatched.status, 'NEEDS_ENTITY');
  assert.deepEqual(unmatched.blocks[0].actions, []);
  assert.equal(/open the plan|Open Buyer Plan/.test(JSON.stringify(unmatched)), false);
  const proposal = await propose('task-appraisal');
  assert.equal(proposal.status, 'NEEDS_CONFIRMATION');
  assert.equal(JSON.stringify(proposal.blocks).includes('/dashboard/'), false);
});

test('status respects setup, deadlines use full totals and empty documents never claim verification', async () => {
  const data = overview({
    personalization: { setupStatus: 'NEEDS_INPUT', questionsRemaining: 2 },
    blockers: Array.from({ length: 23 }, (_, i) => task('t' + i)),
    milestones: Array.from({ length: 8 }, (_, i) => ({ id: 'm' + i, label: 'Event', status: 'PENDING' })),
    milestonesByLane: [], unmappedMilestones: [], blockersByLane: [],
    evidence: { documentCount: 0, documentsNeedingReviewCount: 0, verifiedDocumentCount: 0 },
  });
  HomeBuyerTaskService.getClosingHomePresentation = async (_, __, projection) => {
    assert.equal(projection, 'ASK');
    return { presentationMode: 'BUYER_CLOSING', overview: data };
  };
  const invoke = operation => capabilityInvoke(operation, { userId: 'u1', propertyId: 'p1', message: 'What is due before closing?' });
  const status = await invoke('BUYER_PLAN_STATUS');
  assert.match(status.blocks[0].title, /fit your home/);
  assert.doesNotMatch(status.blocks[0].title, /appraisal/);
  const docs = await invoke('BUYER_DOCUMENT_READINESS');
  assert.match(docs.blocks[0].title, /No closing documents/);
  assert.equal(docs.status, 'READY_WITH_LIMITATIONS');
  tasks = data.blockers.map(row => ({ ...row, phase: 'DUE_DILIGENCE', status: 'BLOCKED', planStatus: 'ACTIVE' }));
  const deadlines = await invoke('BUYER_DEADLINES');
  assert.match(deadlines.blocks[0].body, /8 milestones and 23 tasks needing attention/);
  const group = deadlines.blocks.find(block => block.type === 'GROUPED_LIST');
  assert.equal(group.sections.find(section => section.id === 'blockers').items.length, 20);
  assert.match(group.description, /20/);
});

test('task updates bind the launched id, reject stale ids and never guess between household members', async () => {
  const run = (entityId, message) => capabilityInvoke('BUYER_TASK_UPDATE', { userId: 'u1', propertyId: 'p1', message,
    launchContext: { entityType: 'BUYER_TASK', entityId, sourceExecutionId: 'source' } });
  const result = await run('task-insurance', 'Reschedule this Buyer Plan task to 2027-02-10');
  assert.equal(result.status, 'NEEDS_CONFIRMATION');
  assert.equal(result.parameters.buyerTaskId, 'task-insurance');
  assert.equal(result.parameters.buyerTaskDueAt, '2027-02-10');
  assert.equal(result.parameters.sourceExecutionId, 'source');
  assert.equal((await run('task-insurance', 'Assign this Buyer Plan task to Alex')).status, 'NEEDS_CLARIFICATION');
  assert.equal((await run('task-insurance', 'Assign this Buyer Plan task to two@example.org')).parameters.buyerTaskAssigneeUserId, 'two');
  tasks.pop();
  assert.equal((await run('task-insurance', 'Unassign this Buyer Plan task')).status, 'NOT_APPLICABLE');
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'VIEWER' });
  assert.equal((await run('task-appraisal', 'Unassign this Buyer Plan task')).status, 'BLOCKED');
});

test('a Buyer Plan launch reads just the named task in this property and never falls back to the next task', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'BUYER_CLOSING', overview: overview() });
  const original = HomeBuyerTaskService.getTask;
  HomeBuyerTaskService.getTask = async (userId, propertyId, id) => {
    assert.equal(propertyId, 'p1');
    assert.equal(userId, 'u1');
    if (id !== 'insurance') throw Object.assign(new Error('missing'), { status: 404 });
    return task(id, { title: 'Bind insurance', whyMatters: 'The lender needs proof of coverage.' });
  };
  const run = entityId => capabilityInvoke('BUYER_PLAN_STATUS', { userId: 'u1', propertyId: 'p1', message: 'Why does this task matter before closing?',
    launchContext: { entityType: 'BUYER_TASK', entityId, operationId: 'BUYER_PLAN_STATUS' } });
  try {
    const result = await run('insurance');
    assert.equal(result.blocks[0].title, 'Bind insurance');
    assert.match(result.blocks[0].body, /proof of coverage/);
    assert.equal((await run('unknown')).status, 'NOT_APPLICABLE');
  } finally {
    HomeBuyerTaskService.getTask = original;
  }
});

test('uploaded documents do not certify closing readiness and requirement labels stay owner-only', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'BUYER_CLOSING', overview: overview({
    evidence: { documentCount: 1, documentsNeedingReviewCount: 0, verifiedDocumentCount: 1 },
  }) });
  for (const role of ['CONTRIBUTOR', 'VIEWER', 'OWNER']) {
    propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
    const answer = await capabilityInvoke('BUYER_DOCUMENT_READINESS', { userId: 'u1', propertyId: 'p1', message: 'Which documents are missing?' });
    assert.equal(answer.status, 'READY_WITH_LIMITATIONS');
    assert.equal(JSON.stringify(answer).includes('Owner-only example'), role === 'OWNER');
  }
});

test('a named finding cannot fall back to an unrelated sole record', async () => {
  const run = (message, entityId) => capabilityInvoke('BUYER_FINDING_DISPOSITION', {
    userId: 'u1', propertyId: 'p1', message,
    launchContext: entityId ? { entityType: 'BUYER_INSPECTION_FINDING', entityId } : undefined,
  });
  assert.equal((await run('Negotiate the roof finding')).status, 'NEEDS_ENTITY');
  assert.equal((await run('Negotiate this finding', 'other')).status, 'NEEDS_ENTITY');
  assert.equal((await run('Negotiate this finding', 'pipes')).status, 'NEEDS_CONFIRMATION');
});

test('a paused purchase offers no edits from free text', async () => {
  tasks = tasks.map(row => ({ ...row, planStatus: 'PAUSED' }));
  for (const operation of ['BUYER_TASK_UPDATE', 'BUYER_TASK_COMPLETE']) {
    const result = await capabilityInvoke(operation, { userId: 'u1', propertyId: 'p1', message: 'Order the appraisal' });
    assert.equal(result.reasonCode, 'BUYER_PLAN_LOCKED');
    assert.ok(!result.confirmation);
  }
});

test('ordinary upcoming tasks are paged and never disclose owner notes', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'BUYER_CLOSING', overview: overview({
    blockers: [], blockersByLane: [], milestonesByLane: [], unmappedMilestones: [],
  }) });
  tasks = Array.from({ length: 21 }, (_, i) => task('t' + i, { phase: 'DUE_DILIGENCE', planStatus: 'ACTIVE',
    description: 'secret-123', dueAt: new Date(Date.now() + 86400000 + i * 60000) }));
  const run = message => capabilityInvoke('BUYER_DEADLINES', { userId: 'u1', propertyId: 'p1', message });
  const first = await run('What is due before closing?');
  assert.ok(!JSON.stringify(first).includes('secret-123'));
  const list = first.blocks.find(block => block.type === 'GROUPED_LIST');
  assert.equal(list.sections[0].items.length, 20);
  const next = await run(list.filters.find(filter => filter.label === 'Show more').message);
  assert.equal(next.blocks.find(block => block.type === 'GROUPED_LIST').sections[0].items[0].id, 't20');
  tasks = [];
  assert.ok((await run('What is due before closing?')).blocks.some(block => block.filters?.some(filter => filter.id === 'all')));
});

test('closing announcements route to readiness and keep the review step', () => {
  for (const message of ['We closed today', 'I closed on my purchase yesterday']) {
    assert.equal(resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation.operationId, 'BUYER_CLOSING_DAY_READINESS');
  }
});

test('buyer task projection keeps costs, notes and booking details owner-only', () => {
  const item = task('t', { description: 'secret', booking: { note: 'secret' }, estimatedCostCents: 12345, notes: 'secret' });
  const shared = HomeBuyerTaskService.visibleTask(item, false);
  assert.ok(!JSON.stringify(shared).includes('secret'));
  assert.equal(shared.estimatedCostCents, null);
  assert.equal(shared.hasEstimate, true);
  assert.equal(HomeBuyerTaskService.visibleTask(item, true).estimatedCostCents, 12345);
});

test('costs exclude work scheduled after day 90 and preserve the later breakdown', async () => {
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER', userId: 'u1', propertyId: 'p1' });
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'BUYER_CLOSING', overview: overview({
    journey: { targetCloseDate: '2027-01-01T00:00:00Z' },
  }) });
  tasks = [task('move', { taskType: 'MOVE', estimatedCostCents: 25000 }), task('late', { dueAt: new Date('2027-05-01'), estimatedCostCents: 40000 })];
  const answer = await capabilityInvoke('BUYER_COST_READINESS', { userId: 'u1', propertyId: 'p1', message: 'Show purchase costs' });
  assert.match(answer.blocks[0].title, /\$250 /);
  assert.equal(answer.blocks[1].sections.find(section => section.title === 'Later').items[0].id, 'late');
});

test('task writes recheck the plan after a previously valid review', async () => {
  let state = 'ACTIVE';
  let writes = 0;
  prismaModule.prisma = {
    property: { findUnique: async () => ({ id: 'p1', homeBuyerChecklist: { id: 'plan' } }) },
    homeBuyerTask: {
      findFirst: async () => ({ ...task('reviewed'), checklist: { status: state } }),
      update: async () => { writes++; },
    },
  };
  const preview = await HomeBuyerTaskService.getTask('u1', 'p1', 'reviewed');
  assert.equal(preview.editable, true);
  for (state of ['PAUSED', 'CANCELLED', 'HANDED_OFF', 'ARCHIVED']) {
    await assert.rejects(HomeBuyerTaskService.updateTask('u1', 'p1', 'reviewed', { status: 'COMPLETED' }), /read-only/);
    const current = await HomeBuyerTaskService.getTask('u1', 'p1', 'reviewed');
    assert.equal(current.editable, false);
  }
  assert.equal(writes, 0);
});

test('post-close status, moving and costs use the actual ownership window', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'RECENT_OWNER', overview: null,
    recentOwner: { journey: { stage: 'MOVE_IN', ownershipStartedAt: '2026-01-01T00:00:00Z', progress: { percent: 20 } } } });
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'OWNER' });
  tasks = [task('move', { phase: 'MOVE_IN', taskType: 'MOVE', estimatedCostCents: 15000, planStatus: 'ACTIVE' }),
    task('later', { phase: 'DAYS_31_TO_90', dueAt: new Date('2026-05-01'), estimatedCostCents: 90000 })];
  for (const id of ['BUYER_PLAN_STATUS', 'BUYER_MOVE_STATUS', 'BUYER_COST_READINESS']) {
    const answer = await capabilityInvoke(id, { userId: 'u1', propertyId: 'p1', message: 'Show me my progress' });
    assert.equal(answer.status, 'ANSWERED');
    assert.ok(JSON.stringify(answer).includes('Task move'));
    if (id === 'BUYER_COST_READINESS') assert.ok(answer.blocks[0].title.includes('$150 '));
  }
});

test('closing details are private without hiding shared readiness', () => {
  const { serializeClosingWorkspace } = require('../../src/services/buyerClosingDay.service.ts');
  const workspace = { createdAt: new Date(), updatedAt: new Date(), requiredDocuments: ['private file'],
    confirmationNotes: 'private note', preparationNotes: 'private details', requiredDocumentsReady: true };
  for (const role of ['VIEWER', 'CONTRIBUTOR', 'OWNER']) {
    const view = serializeClosingWorkspace(workspace, role);
    assert.equal(view.requiredDocumentsReady, true);
    assert.equal(JSON.stringify(view).includes('private'), role === 'OWNER');
  }
});

test('a pause between review and the final write rejects the transition', async () => {
  const { BuyerAcquisitionService } = require('../../src/services/buyerAcquisition.service.ts');
  const { lockBuyerPlan } = require('../../src/services/buyerPlanWriteAccess.ts');
  await assert.rejects(lockBuyerPlan({ $queryRaw: async () => [{ status: 'PAUSED' }] }, 'p1'), /purchase changed/);
  const tx = { homeBuyerChecklist: { updateMany: async ({ where }) => {
    assert.equal(where.status, 'ACTIVE');
    return { count: 0 };
  } } };
  await assert.rejects(BuyerAcquisitionService.applyConfirmedClose(tx, 'p1', 'plan', new Date(), new Date()), /no longer/);
});

test('deadline search and urgency apply before the first 20 results', async () => {
  HomeBuyerTaskService.getClosingHomePresentation = async () => ({ presentationMode: 'BUYER_CLOSING', overview: overview({
    blockers: [], blockersByLane: [], milestonesByLane: [], unmappedMilestones: [],
  }) });
  tasks = Array.from({ length: 45 }, (_, i) => task('item-' + i, { phase: 'DUE_DILIGENCE',
    dueAt: new Date(Date.now() + 86400000 + i * 60000), planStatus: 'ACTIVE' }));
  const result = await capabilityInvoke('BUYER_DEADLINES', { userId: 'u1', propertyId: 'p1',
    message: 'Show all deadlines · urgency Next 7 days · search item-44' });
  const group = result.blocks.find(b => b.type === 'GROUPED_LIST');
  assert.equal(group.sections[0].count, 1);
  assert.equal(group.sections[0].items[0].id, 'item-44');
});

test('a conflicting system cannot select a matching subsystem and findings can be paged', async () => {
  const run = message => capabilityInvoke('BUYER_FINDING_DISPOSITION', { userId: 'u1', propertyId: 'p1', message });
  assert.equal((await run('Negotiate the roof drain')).status, 'NEEDS_ENTITY');
  prismaModule.prisma = { inspectionFinding: { findMany: async () => Array.from({ length: 25 }, (_, i) => ({
    id: 'issue-' + i, homeSystem: 'ROOF', severity: 'MAJOR', buyerDisposition: 'PENDING_REVIEW' })) } };
  const first = await run('Negotiate the roof');
  const second = await run(first.blocks[0].filters[0].message);
  assert.equal(second.blocks[0].sections[0].items[0].id, 'issue-20');
  assert.equal(second.blocks[0].sections[0].items[0].actions[0].label, 'Review Negotiation');
});

test('large task selections remain bounded across pages', async () => {
  tasks = Array.from({ length: 105 }, (_, i) => task('move-' + i, { taskType: 'MOVE', planStatus: 'ACTIVE' }));
  const run = message => capabilityInvoke('BUYER_TASK_UPDATE', { userId: 'u1', propertyId: 'p1', message });
  const first = await run('Reschedule this task to Friday');
  const second = await run(first.blocks[0].filters[0].message);
  assert.equal(first.blocks[0].sections[0].count, 105);
  assert.equal(second.blocks[0].sections[0].items[0].id, 'move-20');
  assert.equal(second.blocks[0].sections[0].items[0].actions[0].message, 'Reschedule this task to Friday');
});
