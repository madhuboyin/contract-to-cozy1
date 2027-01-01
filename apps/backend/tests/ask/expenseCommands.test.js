const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Expenses in Ask (FRD v1.467): list, add, change and delete the expenses a homeowner recorded for a home, from the Ownership Costs answer, through
// the existing OWNERSHIP_COST_COMMAND. The writes are the home-management service's own functions, stubbed here. No database, browser or native module.

const sharpPath = require.resolve('sharp');
require.cache[sharpPath] = { id: sharpPath, filename: sharpPath, loaded: true, exports: () => { throw new Error('sharp is stubbed in tests'); }, children: [], paths: [] };

const { prisma } = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { isAskActionAllowedForHouseholdRole } = require('../../src/services/ask/askAudiencePresentation.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
const evaluate = require('../../src/modules/propertyContext/application/evaluateFeatureContext.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const HomeManagement = require('../../src/services/home-management.service.ts');
const { ownershipCostReadModelService } = require('../../src/services/ownershipCosts/ownershipCostReadModel.service.ts');
const { ownershipExpensesBlock } = require('../../src/services/ask/handlers/savingsOwnership.handler.ts');
const { expenseCommandResult } = require('../../src/services/ask/handlers/expenseCommands.handler.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const x = require('../../src/services/ask/support/expenseCommand.ts');
const realCreate = HomeManagement.createExpense; const realUpdate = HomeManagement.updateExpense; const realDelete = HomeManagement.deleteExpense;
const { HomeEventsAutoGen } = require('../../src/services/homeEvents/homeEvents.autogen.ts');
const { loadOwnershipCostSourceBundle } = require('../../src/services/ownershipCosts/ownershipCostSourceRepository.ts');
const { adaptOwnershipCostSources } = require('../../src/services/ownershipCosts/ownershipCostAdapters.ts');

const OP = 'OWNERSHIP_COST_COMMAND';
const MESSAGE = 'Manage this ownership cost item.';
const row = (over = {}) => ({ id: 'e1', description: 'Water bill', category: 'UTILITY', amount: '84.5', transactionDate: new Date('2026-10-01T12:00:00Z'), projectId: null, updatedAt: new Date('2026-10-02T00:00:00Z'), ...over });

const saved = { access: propertyAccess.resolvePropertyAccess, reconcile: executeOperation.reconcileAskExecutionSideEffects, prisma: { profile: prisma.homeownerProfile, expense: prisma.expense, room: prisma.inventoryRoom, item: prisma.inventoryItem, record: prisma.propertyRecord, link: prisma.propertyRecordLink }, create: HomeManagement.createExpense, update: HomeManagement.updateExpense, del: HomeManagement.deleteExpense, current: ownershipCostReadModelService.getCurrent, evaluate: evaluate.evaluateFeatureContext };
let db; let role; let calls;
function install(over = {}) {
  db = { rows: over.rows ?? [row(), row({ id: 'e2', description: 'Roof repair', category: 'REPAIR_SERVICE', amount: '1200', projectId: 'p1' })], profile: over.noProfile ? null : { id: 'hp-1' } };
  calls = []; role = over.role ?? 'CONTRIBUTOR';
  prisma.homeownerProfile = { findFirst: async () => db.profile };
  prisma.expense = {
    findFirst: async ({ where }) => db.rows.find((r) => r.id === where.id && where.propertyId === 'prop-1' && where.homeownerProfileId === 'hp-1') ?? null,
    findMany: async () => db.rows, count: async () => db.rows.length,
  };
  const records = [{ id: 'rec-1', title: 'Plumber invoice', recordType: 'RECEIPT', sensitivity: 'FINANCIAL', currentVersionId: 'v1', currentVersion: { mimeType: 'image/jpeg' } }, { id: 'rec-2', title: 'Old receipt', recordType: 'RECEIPT', sensitivity: 'FINANCIAL', currentVersionId: 'v2', currentVersion: null }];
  prisma.inventoryRoom = { findMany: async () => [{ id: 'room-1', name: 'Kitchen' }] };
  prisma.inventoryItem = { findMany: async () => [{ id: 'item-1', name: 'Dishwasher' }] };
  prisma.propertyRecord = { findMany: async ({ where }) => records.filter((record) => !where.id || where.id.in.includes(record.id)) };
  db.links = over.links ?? [];
  prisma.propertyRecordLink = { findMany: async ({ where }) => db.links.filter((link) => (where.entityId.in ?? [where.entityId]).includes(link.entityId)) };
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'user-1', propertyId: 'prop-1' });
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
  HomeManagement.createExpense = async (...a) => { calls.push(['create', ...a]); return { id: 'e-new' }; };
  HomeManagement.updateExpense = async (...a) => { calls.push(['update', ...a]); return {}; };
  HomeManagement.deleteExpense = async (...a) => { calls.push(['delete', ...a]); return {}; };
}
test.beforeEach(() => install());
test.afterEach(() => { propertyAccess.resolvePropertyAccess = saved.access; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile; prisma.homeownerProfile = saved.prisma.profile; prisma.expense = saved.prisma.expense; prisma.inventoryRoom = saved.prisma.room; prisma.inventoryItem = saved.prisma.item; prisma.propertyRecord = saved.prisma.record; prisma.propertyRecordLink = saved.prisma.link; Object.assign(HomeManagement, { createExpense: saved.create, updateExpense: saved.update, deleteExpense: saved.del }); ownershipCostReadModelService.getCurrent = saved.current; evaluate.evaluateFeatureContext = saved.evaluate; });

const launch = (actionId, entityId = '', over = {}) => ({ operationId: OP, surface: 'ASK_WORKSPACE', actionId, entityId, entityType: 'OWNERSHIP_COST_ACTION', sourceExecutionId: 'exec-view', ...over });
const invoke = (actionId, entityId, accessRole = role, over = {}) => capabilityInvoke(OP, { userId: 'user-1', propertyId: 'prop-1', message: MESSAGE, launchContext: launch(actionId, entityId, over) }, { propertyAccess: { role: accessRole } });
const ctx = (parameters, accessRole = 'CONTRIBUTOR') => ({ userId: 'user-1', execution: { id: 'exec-w', propertyId: 'prop-1', createdAt: new Date() }, access: { role: accessRole }, parameters, command: getAskDomainCommandByOperation(OP) });
const A = x.EXPENSE_ACTION_IDS;
const writes = () => calls;

test('the form is validated: a real, past day, a positive amount rounded to cents, a closed category', () => {
  const now = new Date('2026-10-28T09:00:00Z');
  assert.deepEqual(x.parseExpenseAnswer({ description: ' Water bill ', category: 'UTILITY', amount: '84.555', transactionDate: { precision: 'EXACT_DATE', value: '2026-10-01' } }, now), { success: true, data: { description: 'Water bill', category: 'UTILITY', amount: 84.56, transactionDate: '2026-10-01' } });
  assert.deepEqual(x.parseExpenseAnswer({ description: 'x', category: 'UTILITY', amount: 5, transactionDate: '2026-12-01' }, now), { success: false, reason: 'FUTURE' });
  for (const bad of [{ category: 'UTILITY', amount: 5, transactionDate: '2026-10-01' }, { description: 'x', category: 'GIFTS', amount: 5, transactionDate: '2026-10-01' }, { description: 'x', category: 'UTILITY', amount: 0, transactionDate: '2026-10-01' }, { description: 'x', category: 'UTILITY', amount: -3, transactionDate: '2026-10-01' }, { description: 'x', category: 'UTILITY', amount: 5, transactionDate: '2026-02-31' }, { description: 'x', category: 'UTILITY', amount: 5, transactionDate: '2026-10-01', extra: 1 }]) {
    assert.equal(x.parseExpenseAnswer(bad, now).success, false, JSON.stringify(bad));
  }
  assert.equal(x.expenseTransactionDate('2026-10-01'), '2026-10-01T12:00:00.000Z');
  assert.deepEqual(x.expenseChanges({ description: 'a', category: 'UTILITY', amount: 10, transactionDate: '2026-10-01' }, { description: 'a', category: 'OTHER', amount: 12.5, transactionDate: '2026-10-01' }).map((c) => [c.label, c.before, c.after]), [['Category', 'Utility bill', 'Other'], ['Amount', '$10.00', '$12.50']]);
  assert.deepEqual(x.expenseChanges({ description: 'a', category: 'UTILITY', amount: 10, transactionDate: '2026-10-01' }, { description: 'a', category: 'UTILITY', amount: 10, transactionDate: '2026-10-01' }), []);
});

test('typing an expense request reaches Ownership Costs, not the inventory, and the actions are declared only', () => {
  for (const message of ['Show my expenses', 'Add an expense', 'Add a new expense', 'Record an expense for my water bill', 'List my recent expenses']) {
    assert.equal(resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation?.operationId, 'OWNERSHIP_COSTS', message);
  }
  assert.equal(resolveAskRoutingCascade('Add a dishwasher', { localRoutingEnabled: true }).operation?.operationId, 'INVENTORY_ITEM_CREATE', 'adding an appliance is unchanged');
});

// ───────────────────────────── the list ─────────────────────────────

test('the list shows the caller\'s expenses with Change and Delete, leaves a project expense without actions, and a viewer gets none', () => {
  const rows = [row(), row({ id: 'e2', projectId: 'p1', description: 'Roof project' })];
  const block = ownershipExpensesBlock({ rows, total: 12 }, true);
  assert.equal(block.id, 'ownership-cost-expenses');
  assert.match(block.description, /newest 2 of 12/);
  const [plain, project] = block.sections[0].items;
  assert.deepEqual(plain.meta, ['Utility bill', '$84.50', '2026-10-01']);
  assert.deepEqual(plain.actions.map((a) => [a.id, a.entityId, a.operationId, a.interactionType]), [[A.EDIT, 'e1', OP, 'MUTATE_RECORD'], [A.DELETE, 'e1', OP, 'MUTATE_RECORD']]);
  assert.deepEqual(project.actions, []);
  assert.ok(project.meta.includes('From a project'));
  assert.deepEqual(block.actions.map((a) => [a.id, a.label, a.message, a.interactionType]), [[A.ADD, 'Add an expense', MESSAGE, 'START_WORKFLOW']]);
  const viewer = ownershipExpensesBlock({ rows, total: 2 }, false);
  assert.deepEqual([viewer.actions, viewer.sections[0].items.flatMap((i) => i.actions)], [[], []]);
  assert.equal(ownershipExpensesBlock({ rows: [], total: 0 }, false), null);
  assert.match(ownershipExpensesBlock({ rows: [], total: 0 }, true).description, /None recorded yet/);
});

// ───────────────────────────── add ─────────────────────────────

test('Add opens the form with the category a correction chose, reviews exactly what will be recorded, and writes nothing yet', async () => {
  const form = await invoke(A.ADD, 'UTILITY');
  assert.equal(form.status, 'NEEDS_CONTEXT');
  assert.equal(form.captureRequests[0].captureKey, x.EXPENSE_CAPTURE_KEY);
  assert.deepEqual(form.captureRequests[0].inputSchema.fields.map((f) => [f.key, f.required]), [['description', true], ['category', true], ['amount', true], ['transactionDate', true], ['merchant', false], ['receiptIds', false], ['roomId', false], ['inventoryItemId', false], ['notes', false]]);
  assert.deepEqual(form.captureRequests[0].currentAnswer, { category: 'UTILITY' });
  assert.equal(form.captureRequests[0].inputSchema.fields[3].inputSchema.allowFuture, false);
  assert.deepEqual((await invoke(A.ADD, '')).captureRequests[0].currentAnswer, {});
  const review = await expenseCommandResult('user-1', 'prop-1', { actionId: A.ADD, entityId: 'UTILITY', sourceExecutionId: 'exec-view' }, { description: 'Water bill', category: 'UTILITY', amount: 84.5, transactionDate: '2026-10-01' });
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.equal(review.confirmation.confirmLabel, 'Record expense');
  assert.deepEqual(review.confirmation.fields.map((f) => [f.label, f.value]), [['For', 'Water bill'], ['Category', 'Utility bill'], ['Amount', '$84.50'], ['Date paid', review.confirmation.fields[3].value]]);
  assert.deepEqual(writes(), []);
  assert.equal((await expenseCommandResult('user-1', 'prop-1', { actionId: A.ADD }, { description: 'x', category: 'UTILITY', amount: 5, transactionDate: '2999-01-01' })).reasonCode, 'EXPENSE_FUTURE_DATE');
  assert.equal((await expenseCommandResult('user-1', 'prop-1', { actionId: A.ADD }, { description: '', category: 'UTILITY', amount: 5, transactionDate: '2026-10-01' })).reasonCode, 'EXPENSE_INPUT_INVALID');
});

test('confirming Add calls the canonical create under the caller\'s profile, with midday UTC, and returns to the totals', async () => {
  const review = await expenseCommandResult('user-1', 'prop-1', { actionId: A.ADD }, { description: 'Water bill', category: 'UTILITY', amount: 84.5, transactionDate: '2026-10-01' });
  const out = await confirmCapabilityInvoke(OP, ctx(review.parameters));
  assert.deepEqual(writes(), [['create', 'hp-1', { propertyId: 'prop-1', description: 'Water bill', category: 'UTILITY', amount: 84.5, transactionDate: '2026-10-01T12:00:00.000Z', merchant: null, notes: null, roomId: null, inventoryItemId: null }, { userId: 'user-1', ids: [] }]]);
  assert.equal(out.result.blocks[0].title, 'Expense recorded');
  assert.equal(out.result.blocks[0].actions[0].operationId, 'OWNERSHIP_COSTS');
  assert.equal(out.artifactType, 'EXPENSE');
  assert.equal(out.artifactId, 'e-new');
});

// ───────────────────────────── change and delete ─────────────────────────────

test('Change opens the form with what is recorded, reviews only what changed, and refuses no change', async () => {
  const form = await invoke(A.EDIT, 'e1');
  assert.deepEqual(form.captureRequests[0].currentAnswer, { description: 'Water bill', category: 'UTILITY', amount: 84.5, transactionDate: '2026-10-01' });
  const review = await expenseCommandResult('user-1', 'prop-1', { actionId: A.EDIT, entityId: 'e1' }, { description: 'Water bill', category: 'UTILITY', amount: 90, transactionDate: '2026-10-01' });
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.deepEqual(review.confirmation.fields.map((f) => [f.label, f.value]), [['Expense', 'Water bill'], ['Amount', '$84.50 → $90.00']]);
  assert.equal((await expenseCommandResult('user-1', 'prop-1', { actionId: A.EDIT, entityId: 'e1' }, { description: 'Water bill', category: 'UTILITY', amount: 84.5, transactionDate: '2026-10-01' })).reasonCode, 'EXPENSE_EDIT_NO_CHANGE');
  assert.deepEqual(writes(), []);
  const out = await confirmCapabilityInvoke(OP, ctx(review.parameters));
  assert.deepEqual(writes(), [['update', 'e1', 'hp-1', { description: 'Water bill', category: 'UTILITY', amount: 90, transactionDate: '2026-10-01T12:00:00.000Z', merchant: null, notes: null, roomId: null, inventoryItemId: null }, { userId: 'user-1', ids: [], shown: [] }]]);
  assert.equal(out.result.blocks[0].title, 'Expense changed');
});

test('Delete is cautioned, confirmed, and the canonical delete runs; a changed or vanished expense is refused', async () => {
  const review = await invoke(A.DELETE, 'e1');
  assert.equal(review.blocks[0].tone, 'CAUTION');
  assert.match(review.confirmation.description, /cannot be undone/);
  assert.deepEqual(writes(), []);
  await confirmCapabilityInvoke(OP, ctx(review.parameters));
  assert.deepEqual(writes(), [['delete', 'e1', 'hp-1']]);
  db.rows[0] = row({ updatedAt: new Date('2026-10-05T00:00:00Z') });
  await assert.rejects(() => confirmCapabilityInvoke(OP, ctx(review.parameters)), (e) => e.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  db.rows = [];
  await assert.rejects(() => confirmCapabilityInvoke(OP, ctx(review.parameters)), (e) => e.code === 'ASK_CONTEXT_VERSION_CONFLICT');
});

test('only the caller\'s own, non-project expenses can be changed; a viewer and an account with no profile cannot change any', async () => {
  assert.equal((await invoke(A.EDIT, 'someone-elses')).reasonCode, 'EXPENSE_NOT_FOUND');
  assert.equal((await invoke(A.DELETE, 'e2')).reasonCode, 'EXPENSE_FROM_PROJECT');
  assert.equal((await invoke(A.EDIT, 'e2')).reasonCode, 'EXPENSE_FROM_PROJECT');
  role = 'VIEWER';
  for (const action of [A.ADD, A.EDIT, A.DELETE]) assert.equal((await invoke(action, 'e1', 'VIEWER')).reasonCode, 'ASK_PERMISSION_REQUIRED', action);
  install({ noProfile: true });
  assert.equal((await invoke(A.ADD, '')).reasonCode, 'EXPENSE_NO_HOMEOWNER_PROFILE');
  assert.deepEqual(writes(), []);
});

test('confirming refuses a viewer, and a database "not found" at write time reads as a changed expense', async () => {
  const review = await invoke(A.DELETE, 'e1');
  await assert.rejects(() => confirmCapabilityInvoke(OP, ctx(review.parameters, 'VIEWER')), (e) => e.code === 'ASK_PERMISSION_REQUIRED');
  HomeManagement.deleteExpense = async () => { throw Object.assign(new Error('Record to delete does not exist.'), { code: 'P2025' }); };
  await assert.rejects(() => confirmCapabilityInvoke(OP, ctx(review.parameters)), (e) => e.code === 'ASK_CONTEXT_VERSION_CONFLICT');
});

test('the actions are declared-only on the command, allowlisted and refused to a viewer; the older ownership actions still work', async () => {
  assert.equal((await capabilityInvoke(OP, { userId: 'user-1', propertyId: 'prop-1', message: MESSAGE, launchContext: launch(A.ADD, '', { surface: 'ASK_REFRESH' }) }, { propertyAccess: { role } })).reasonCode, 'OWNERSHIP_COST_ACTION_REQUIRED');
  assert.equal((await capabilityInvoke(OP, { userId: 'user-1', propertyId: 'prop-1', message: 'add an expense', launchContext: launch(A.ADD) }, { propertyAccess: { role } })).reasonCode, 'OWNERSHIP_COST_ACTION_REQUIRED');
  const add = { id: A.ADD, label: 'Add an expense', interactionType: 'START_WORKFLOW', message: MESSAGE, operationId: OP, style: 'PRIMARY' };
  assert.equal(isAskActionApplicable({ action: add, operationId: 'OWNERSHIP_COSTS', propertyId: 'prop-1', householdRole: 'CONTRIBUTOR', authoritativeSourceAvailable: true }), true);
  for (const id of Object.values(A)) {
    const action = { ...add, id };
    assert.equal(isAskActionAllowedForHouseholdRole(action, 'CONTRIBUTOR'), true, id);
    assert.equal(isAskActionAllowedForHouseholdRole(action, 'VIEWER'), false, id);
  }
  const scenario = await capabilityInvoke(OP, { userId: 'user-1', propertyId: 'prop-1', message: MESSAGE, launchContext: launch('ownership-cost-create-scenario', '') }, { propertyAccess: { role } });
  assert.equal(scenario.reasonCode, 'OWNERSHIP_COST_SCENARIO_INPUT_REQUIRED', 'the existing scenario action is unchanged');
});

// ───────────────────────────── the Ownership Costs answer carries it ─────────────────────────────

const category = (name, over = {}) => ({ category: name, label: name, includedInSelectedLens: true, applicability: 'APPLICABLE', amountCents: null, monthlyAmountCents: null, missingDependencies: [], amountKind: 'MISSING', freshnessStatus: 'CURRENT', sourceDomain: null, evidenceStatus: null, periodEnd: null, ...over });
function installOwnership() {
  evaluate.evaluateFeatureContext = async () => ({ requirements: [], contextVersion: 'ctx-1' });
  ownershipCostReadModelService.getCurrent = async () => ({
    snapshot: { monthlyTotalCents: 50000, annualTotalCents: 600000, coverageStatus: 'CREDIBLE', lastKnownGood: false, calculatedAt: new Date('2026-10-28T00:00:00Z').toISOString() },
    stale: { isStale: false }, evidenceSummary: { confirmedAnnualCents: 600000, estimatedAnnualCents: 0, staleCategoryCount: 0, pendingConfirmationCount: 0 }, coverage: { includedCategoryCount: 1, confirmedCategoryCount: 1, estimatedCategoryCount: 0, missingCategoryCount: 4, notApplicableCategoryCount: 0, confirmedAnnualCents: 600000, estimatedAnnualCents: 0, staleCategoryCount: 0, pendingConfirmationCount: 0 }, rankedAction: null,
    categories: [
      category('PROPERTY_TAX', { amountCents: 600000, monthlyAmountCents: 50000, amountKind: 'CONFIRMED' }),
      category('UTILITIES'), category('HOA'), category('KNOWN_REPAIR'), category('INSURANCE'),
    ],
  });
}
const ask = (message, accessRole = role) => capabilityInvoke('OWNERSHIP_COSTS', { userId: 'user-1', propertyId: 'prop-1', message, launchContext: null }, { propertyAccess: { role: accessRole } });
const block = (result, id) => result.blocks.find((b) => b.id === id);

test('a missing category an expense feeds offers Add an expense with that category chosen; the others do not', async () => {
  installOwnership();
  const result = await ask('How much does my home cost?');
  for (const answerBlock of result.blocks) {
    const parsed = AskPresentationBlockSchema.safeParse(answerBlock);
    assert.ok(parsed.success, `${answerBlock.id} must satisfy the persisted presentation contract: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`);
  }
  const items = Object.fromEntries(block(result, 'ownership-cost-missing').sections[0].items.map((item) => [item.id, item.actions.map((a) => [a.id, a.label, a.entityId])]));
  assert.deepEqual(items.UTILITIES.slice(1), [[A.ADD, 'Add a utility expense', 'UTILITY']]);
  assert.deepEqual(items.HOA, [['hoa-association', 'Add HOA dues', 'prop-1'], ['hoa-none', 'I don’t have an HOA', 'prop-1']], 'dues repeat, so they are not recorded as one expense');
  assert.deepEqual(items.KNOWN_REPAIR.slice(1), [[A.ADD, 'Add a repair expense', 'REPAIR_SERVICE']]);
  assert.equal(items.INSURANCE.length, 1, 'insurance is fed by policy terms, not expenses');
  assert.ok(block(result, 'ownership-cost-expenses'), 'the list is part of the answer');
  assert.equal(result.blocks[0].id, 'ownership-costs-summary');
  assert.equal(block(result, 'ownership-cost-expenses').actions[0].actionId, A.ADD, 'the button names its own action, or the server cannot tell it from a question');
  assert.equal(block(result, 'ownership-cost-expenses').actions[0].entityId, undefined, 'a home-level Add action does not persist an empty entity id');
  assert.doesNotMatch(result.blocks[0].title, /You recorded/);
  role = 'VIEWER';
  const viewer = await ask('How much does my home cost?', 'VIEWER');
  assert.equal(JSON.stringify(viewer.blocks).includes(A.ADD), false, 'a viewer is offered no expense action');
});

test('asking for expenses leads with the recorded-expense workflow and keeps estimates as supporting context', async () => {
  installOwnership();
  const result = await ask('Show my expenses');
  assert.deepEqual(result.blocks.slice(0, 4).map((answerBlock) => answerBlock.id), [
    'ownership-expenses-summary', 'ownership-cost-expenses', 'ownership-costs-summary', 'ownership-cost-categories',
  ]);
  assert.equal(result.blocks[0].title, 'You recorded 2 expenses for this home');
  assert.match(block(result, 'ownership-costs-summary').title, /^Estimated ownership costs/);
  assert.deepEqual(block(result, 'ownership-cost-expenses').actions.map((a) => a.id), [A.ADD]);
  const utilityActions = block(result, 'ownership-cost-missing').sections[0].items.find((item) => item.id === 'UTILITIES').actions;
  assert.deepEqual(utilityActions.map((action) => [action.id, action.style]), [[utilityActions[0].id, 'QUIET'], [A.ADD, 'PRIMARY']]);

  db.rows = [];
  const empty = await ask('Show my expenses');
  assert.equal(empty.blocks[0].title, 'No expenses recorded yet');
  assert.match(empty.blocks[0].body, /Add utility bills, HOA payments, property taxes, repairs/);
  assert.equal(empty.blocks[1].id, 'ownership-cost-expenses');
  assert.deepEqual(empty.blocks[0].actions.map((action) => [action.id, action.interactionType, action.intakeKind]), [['expense-receipt-scan', 'OPEN_FILE_INTAKE', 'RECEIPT']]);
  assert.deepEqual(empty.blocks[1].actions.map((action) => [action.id, action.style]), [[A.ADD, 'PRIMARY']]);
});

// ───────────────────────────── more categories, and what an expense is kept with (FRD v1.690) ─────────────────────────────

const full = { description: 'Fixed the leak', category: 'REPAIR_SERVICE', amount: 240, transactionDate: '2026-10-01', merchant: 'Ace Plumbing', roomId: 'room-1', inventoryItemId: 'item-1', receiptIds: ['rec-1'], notes: 'Two-year guarantee' };

test('every category has a label, the common ones come first, and each says truthfully whether it is in the total', () => {
  const { ExpenseCategory } = require('@prisma/client');
  assert.deepEqual([...x.EXPENSE_CATEGORIES].sort(), Object.values(ExpenseCategory).sort());
  assert.deepEqual(x.EXPENSE_CATEGORIES.slice(0, 3), ['UTILITY', 'INTERNET', 'REPAIR_SERVICE']);
  assert.equal(x.EXPENSE_CATEGORIES.at(-1), 'OTHER');
  for (const name of x.EXPENSE_CATEGORIES) assert.ok(x.EXPENSE_CATEGORY_LABELS[name], name);
  assert.match(x.expenseTotalNote('INSURANCE'), /policy/);
  assert.match(x.expenseTotalNote('WARRANTY'), /not part of/);
  assert.match(x.expenseTotalNote('REPAIR_SERVICE'), /cash outflow/);
  assert.match(x.expenseTotalNote('INTERNET'), /counts toward/);
});

test('who was paid, the receipt, the room, the item and notes are reviewed by name and saved with the expense', async () => {
  const review = await expenseCommandResult('user-1', 'prop-1', { actionId: A.ADD }, full);
  assert.deepEqual(review.confirmation.fields.slice(4).map((f) => [f.label, f.value]), [['Paid to', 'Ace Plumbing'], ['Room', 'Kitchen'], ['Item', 'Dishwasher'], ['Receipts', 'Plumber invoice'], ['Notes', 'Two-year guarantee']]);
  await confirmCapabilityInvoke(OP, ctx(JSON.parse(JSON.stringify(review.parameters))));
  const [, , data, receipts] = writes()[0];
  assert.deepEqual([data.merchant, data.roomId, data.inventoryItemId, data.notes, receipts], ['Ace Plumbing', 'room-1', 'item-1', 'Two-year guarantee', { userId: 'user-1', ids: ['rec-1'] }]);
  for (const gone of [{ roomId: 'elsewhere' }, { inventoryItemId: 'elsewhere' }, { receiptIds: ['elsewhere'] }]) {
    await assert.rejects(() => expenseCommandResult('user-1', 'prop-1', { actionId: A.ADD }, { ...full, ...gone }), (e) => e.code === 'ASK_CAPTURE_VALIDATION_ERROR', JSON.stringify(gone));
  }
});

test('Change shows the receipts already there, says what was added and taken off, and clears what was emptied', async () => {
  install({ rows: [row({ merchant: 'City Water', roomId: 'room-1' })], links: [{ entityId: 'e1', recordId: 'rec-2' }, { entityId: 'e1', recordId: 'owner-only' }] });
  const form = await invoke(A.EDIT, 'e1');
  assert.deepEqual(form.captureRequests[0].currentAnswer.receiptIds, ['rec-2'], 'a receipt this person cannot see is not listed');
  const review = await expenseCommandResult('user-1', 'prop-1', { actionId: A.EDIT, entityId: 'e1' }, { description: 'Water bill', category: 'UTILITY', amount: 84.5, transactionDate: '2026-10-01', receiptIds: ['rec-1'] });
  assert.deepEqual(review.confirmation.fields.slice(1).map((f) => [f.label, f.value]), [['Paid to', 'City Water → None'], ['Room', 'Kitchen → None'], ['Receipts', 'Old receipt → Plumber invoice']]);
  await confirmCapabilityInvoke(OP, ctx(review.parameters));
  assert.deepEqual([writes()[0][3].merchant, writes()[0][3].roomId, writes()[0][4]], [null, null, { userId: 'user-1', ids: ['rec-1'], shown: ['rec-2'] }]);
});

test('the service keeps the place inside the home, links and unlinks only what was shown, and leaves no link behind', async () => {
  const savedTx = prisma.$transaction; const events = [HomeEventsAutoGen.onExpenseCreated, HomeEventsAutoGen.onExpenseUpdated];
  const ops = []; let told;
  HomeEventsAutoGen.onExpenseCreated = async (args) => { told = args; }; HomeEventsAutoGen.onExpenseUpdated = async () => {};
  const inHome = (id) => ({ findFirst: async ({ where }) => (where.id === id && where.propertyId === 'prop-1' ? { id } : null) });
  prisma.inventoryRoom = inHome('room-1'); prisma.inventoryItem = inHome('item-1');
  const stored = (data) => ({ id: 'e1', propertyId: 'prop-1', homeownerProfileId: 'hp-1', amount: 240, category: 'REPAIR_SERVICE', description: 'd', transactionDate: new Date(), roomId: 'room-1', inventoryItemId: 'item-1', ...data });
  prisma.expense = { findFirst: async () => ({ propertyId: 'prop-1' }), create: async ({ data }) => { ops.push(['create', data.room?.connect.id]); return stored(); }, update: async ({ data }) => { ops.push(['update', data.roomId]); return stored(); }, delete: async () => stored() };
  prisma.propertyRecordLink = { upsert: async ({ create }) => ops.push(['link', create.recordId, create.versionId, create.purpose]), deleteMany: async ({ where }) => ops.push(['unlink', where.recordId?.in ?? 'all']) };
  prisma.$transaction = async (run) => run(prisma);
  try {
    const data = { propertyId: 'prop-1', description: 'd', category: 'REPAIR_SERVICE', amount: 240, transactionDate: new Date(), roomId: 'room-1', inventoryItemId: 'item-1' };
    await realCreate('hp-1', data, { userId: 'user-1', ids: ['rec-1'] });
    assert.deepEqual(ops.splice(0), [['create', 'room-1'], ['link', 'rec-1', 'v1', 'RECEIPT']]);
    assert.deepEqual([told.roomId, told.inventoryItemId], ['room-1', 'item-1'], 'the timeline entry carries the room and item');
    await assert.rejects(() => realCreate('hp-1', { ...data, roomId: 'next-door' }), (e) => e.code === 'EXPENSE_PLACE_UNAVAILABLE');
    await assert.rejects(() => realUpdate('e1', 'hp-1', { inventoryItemId: 'next-door' }), (e) => e.code === 'EXPENSE_PLACE_UNAVAILABLE');
    assert.deepEqual(ops.splice(0), [], 'nothing was written');
    await realUpdate('e1', 'hp-1', { amount: 5 }, { userId: 'user-1', ids: ['rec-1'], shown: ['rec-2'] });
    assert.deepEqual(ops.splice(0), [['update', undefined], ['unlink', ['rec-2']], ['link', 'rec-1', 'v1', 'RECEIPT']]);
    await realUpdate('e1', 'hp-1', { propertyId: 'prop-2', amount: 5 });
    assert.deepEqual(ops.splice(0), [['update', null], ['unlink', 'all']], 'a room and receipts stay with their own home');
    await realDelete('e1', 'hp-1');
    assert.deepEqual(ops.splice(0), [['unlink', 'all']]);
  } finally { prisma.$transaction = savedTx; [HomeEventsAutoGen.onExpenseCreated, HomeEventsAutoGen.onExpenseUpdated] = events; }
});

test('the list says who was paid and where it belongs, and a receipt opens from it once', () => {
  const receipts = [{ id: 'rec-1', title: 'Plumber invoice' }];
  const list = ownershipExpensesBlock({ rows: [row({ merchant: 'Ace', notes: 'Paid by card', room: { name: 'Kitchen' }, inventoryItem: { name: 'Dishwasher' }, receipts }), row({ id: 'e3', receipts })], total: 2 }, true);
  assert.ok(AskPresentationBlockSchema.safeParse(list).success);
  assert.deepEqual(list.sections[0].items[0].meta.slice(3), ['Paid to Ace', 'Dishwasher', 'Kitchen', 'Receipt attached']);
  assert.equal(list.sections[0].items[0].description, 'Paid by card');
  assert.deepEqual(list.sections[1].items.map((item) => [item.id, item.entityType, item.meta]), [['rec-1', 'PROPERTY_RECORD', ['For Water bill']]]);
});

test('the new categories reach the total once: a repeating service and an insurance policy are not added to', async () => {
  const empty = { findMany: async () => [], findUnique: async () => null, findFirst: async () => null, count: async () => 0 };
  const now = new Date(); const spent = (category) => ({ id: category, category, amount: 100, description: category, transactionDate: now, projectId: null, updatedAt: now });
  const mowing = { id: 't', status: 'PENDING', isRecurring: true, category: 'Home service', frequency: 'MONTHLY', actualCost: null, estimatedCost: 40, lastCompletedDate: null, nextDueDate: now, updatedAt: now };
  const totals = async (tasks) => {
    const tables = { expense: { findMany: async () => ['INTERNET', 'LANDSCAPING', 'PEST_CONTROL', 'INSURANCE', 'WARRANTY', 'SUBSCRIPTION', 'HOME_IMPROVEMENT'].map(spent) }, propertyMaintenanceTask: { findMany: async () => tasks } };
    const bundle = await loadOwnershipCostSourceBundle('prop-1', now, new Proxy(tables, { get: (target, name) => target[name] ?? empty }));
    return adaptOwnershipCostSources(bundle, now).filter((cost) => cost.annualizedAmountCents).map((cost) => [cost.category, cost.annualizedAmountCents / 100]);
  };
  assert.deepEqual(await totals([]), [['CAPITAL_PROJECT', 100], ['RECURRING_HOME_SERVICE', 100], ['RECURRING_HOME_SERVICE', 100], ['UTILITIES', 100]]);
  assert.deepEqual(await totals([mowing]), [['CAPITAL_PROJECT', 100], ['RECURRING_HOME_SERVICE', 480], ['UTILITIES', 100]]);
});
