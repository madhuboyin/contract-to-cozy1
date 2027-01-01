const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('ts-node/register/transpile-only');

// "See records" under a cost shows the records that cost is added up from (FRD v1.692), so the two come to the same amount.
const { costRecordsCategory, costRecordRows } = require('../../src/services/ask/support/ownershipCostRecords.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { matchesOwnershipCostsAnswerContract } = require('../../src/services/ask/askOwnershipCostsIntent.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { OwnershipCostReadModelService, ownershipCostReadModelService } = require('../../src/services/ownershipCosts/ownershipCostReadModel.service.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { prisma } = require('../../src/lib/prisma.ts');

const app = fs.readFileSync(path.join(__dirname, '../../../mobile/src/ask/answerLayout.ts'), 'utf8');

test('each cost the app offers records for is asked in words the server knows, and reaches that cost', () => {
  const asked = [...app.matchAll(/([A-Z_]+): '(Show the records behind [^']+)'/g)].map(([, category, message]) => [category, message]);
  assert.deepEqual(asked.map(([category]) => category).sort(), ['HOA', 'KNOWN_REPAIR', 'PROPERTY_TAX', 'RECURRING_HOME_SERVICE', 'ROUTINE_MAINTENANCE', 'UTILITIES']);
  for (const [category, message] of asked) {
    assert.equal(costRecordsCategory(message), category, message);
    assert.equal(resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation?.operationId, 'OWNERSHIP_COSTS', message);
  }
  for (const other of ['Show my HOA records', 'Show my expenses', 'Show the records behind my roof cost', 'Show my property tax documents']) assert.equal(costRecordsCategory(other), null, other);
});

const expense = (id, over = {}) => ({ id, homeownerProfileId: 'me', description: 'Electric bill', category: 'UTILITY', amount: 120.5, transactionDate: new Date('2026-10-01T12:00:00Z'), projectId: null, merchant: 'City Power', ...over });
const line = (category, sourceEntityType, sourceEntityId, annualizedAmountCents, over = {}) => ({ category, applicability: 'APPLICABLE', annualizedAmountCents, sourceObservation: { sourceEntityType, sourceEntityId }, ...over });
const saved = { current: ownershipCostReadModelService.getCurrent, parts: ownershipCostReadModelService.getContributions, access: propertyAccess.resolvePropertyAccess, profile: prisma.homeownerProfile, expense: prisma.expense, task: prisma.propertyMaintenanceTask };
test.after(() => { ownershipCostReadModelService.getCurrent = saved.current; ownershipCostReadModelService.getContributions = saved.parts; propertyAccess.resolvePropertyAccess = saved.access; prisma.homeownerProfile = saved.profile; prisma.expense = saved.expense; prisma.propertyMaintenanceTask = saved.task; });

async function ask(message, { lines, expenses = [], tasks = [], role = 'OWNER' }) {
  const reader = new OwnershipCostReadModelService({ authorize: async () => true, refresh: async () => ({ snapshotId: 's1' }), loadSnapshot: async (_p, id) => { assert.equal(id, 's1'); return { lines }; } });
  ownershipCostReadModelService.getCurrent = async () => ({ snapshot: { id: 's1', lastKnownGood: false } });
  ownershipCostReadModelService.getContributions = (...args) => reader.getContributions(...args);
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
  prisma.homeownerProfile = { findFirst: async () => ({ id: 'me' }) };
  const only = (rows) => ({ findMany: async ({ where }) => { assert.equal(where.propertyId, 'p1'); return rows.filter((row) => where.id.in.includes(row.id)); } });
  prisma.expense = only(expenses); prisma.propertyMaintenanceTask = only(tasks);
  const result = await capabilityInvoke('OWNERSHIP_COSTS', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role, userId: 'u1', propertyId: 'p1' } });
  for (const block of result.blocks) AskPresentationBlockSchema.parse(block);
  assert.ok(result.status === 'UNAVAILABLE' || matchesOwnershipCostsAnswerContract(result));
  return result;
}

test('utilities: only the utility expenses in the total, with their sum, and no unrelated expense', async () => {
  const lines = [line('UTILITIES', 'Expense', 'e1', 12050), line('UTILITIES', 'Expense', 'e2', 20000), line('KNOWN_REPAIR', 'Expense', 'e3', 90000), line('UTILITIES', 'Expense', 'e4', null), line('UTILITIES', 'Expense', 'e5', 99, { applicability: 'NOT_APPLICABLE' })];
  const result = await ask('Show the records behind my utilities cost', { lines, expenses: [expense('e1'), expense('e2', { description: 'Internet', category: 'INTERNET', amount: 200, merchant: null }), expense('e3', { description: 'Roof leak' }), expense('e4'), expense('e5')] });
  const [summary, list] = result.blocks;
  assert.equal(summary.title, 'What makes up your utilities cost');
  assert.match(summary.body, /^2 records add up to \$321 a year, about \$27 a month/);
  assert.deepEqual(list.sections[0].items.map((item) => item.id), ['e2', 'e1'], 'the largest first');
  assert.deepEqual(list.sections[0].items[1].meta, ['Utility bill', '$120.50', '2026-10-01', 'Paid to City Power']);
  assert.deepEqual(list.sections[0].items[0].actions.map((action) => action.label), ['Change', 'Delete']);
  assert.deepEqual(summary.actions.map((action) => action.message), ['Show my expenses']);
  // What the trust check lets through is what is shown: every block and button.
  const evidence = { schemaVersion: '1.0', sources: [{ sourceId: 'ownership.costs', operationId: 'OWNERSHIP_COSTS', status: 'COMPLETE', scope: 'FULL', freshness: 'CURRENT', observedAt: '2026-12-31T00:00:00.000Z' }] };
  const { result: shown } = validateAskAnswerTrust({ question: 'Show the records behind my utilities cost', operationId: 'OWNERSHIP_COSTS', result: { ...result, parameters: { answerTrustEvidence: evidence } }, propertyId: 'p1' });
  assert.deepEqual(shown.blocks.map((block) => block.id), ['ownership-cost-records-summary', 'ownership-cost-records']);
  assert.equal(shown.blocks[0].actions.length, 1);
  assert.equal(shown.blocks[1].sections[0].items[0].actions.length, 2);
});

test('repairs take both expenses and one-off tasks; a project’s expense cannot be changed here', async () => {
  const lines = [line('KNOWN_REPAIR', 'Expense', 'e1', 50000), line('KNOWN_REPAIR', 'PropertyMaintenanceTask', 't1', 30000)];
  const { blocks } = await ask('Show the records behind my repairs cost', { lines, expenses: [expense('e1', { description: 'Pipe repair', category: 'REPAIR_SERVICE', projectId: 'x' })],
    tasks: [{ id: 't1', title: 'Fix gate', isRecurring: false, frequency: null, actualCost: null, estimatedCost: 300, lastCompletedDate: null, nextDueDate: new Date('2026-12-01T00:00:00Z') }] });
  const [project, task] = blocks[1].sections[0].items;
  assert.deepEqual(project.actions, []);
  assert.deepEqual([task.entityType, task.meta], ['MAINTENANCE_TASK', ['$300.00 a year', 'Estimated', '2026-12-01']]);
});

test('upkeep says what one time costs and what that is in a year', async () => {
  const { blocks } = await ask('Show the records behind my routine maintenance cost', { lines: [line('ROUTINE_MAINTENANCE', 'PropertyMaintenanceTask', 't1', 48000)],
    tasks: [{ id: 't1', title: 'Gutters', isRecurring: true, frequency: 'MONTHLY', actualCost: 40, estimatedCost: null, lastCompletedDate: null, nextDueDate: null }] });
  assert.deepEqual(blocks[1].sections[0].items[0].meta, ['$40.00 every month', '$480.00 a year']);
  assert.match(blocks[0].body, /^1 record adds up to \$480 a year/);
});

test('another person’s expense is counted, never described; a viewer changes nothing', async () => {
  const lines = [line('UTILITIES', 'Expense', 'e1', 12050), line('UTILITIES', 'Expense', 'e2', 20000)];
  const result = await ask('Show the records behind my utilities cost', { lines, role: 'VIEWER', expenses: [expense('e1'), expense('e2', { homeownerProfileId: 'other', description: 'Private thing', merchant: 'Secret Co' })] });
  assert.match(result.blocks[0].body, /2 records add up to \$321.*1 expense recorded by others in your household adds \$200, without the details/);
  assert.doesNotMatch(JSON.stringify(result), /Private thing|Secret Co/);
  assert.deepEqual(result.blocks[1].sections[0].items.map((item) => [item.id, item.actions.length]), [['e1', 0]]);
});

test('nothing recorded, a deleted record, and a total that cannot be read each say so', async () => {
  const none = await ask('Show the records behind my HOA cost', { lines: [] });
  assert.match(none.blocks[0].title, /No amounts are recorded for your HOA cost/);
  assert.equal(none.blocks.length, 1);
  const gone = await ask('Show the records behind my utilities cost', { lines: [line('UTILITIES', 'Expense', 'e9', 5000)] });
  assert.match(gone.blocks[0].body, /\$50 comes from records that are no longer here/);
  assert.equal(gone.status, 'READY_WITH_LIMITATIONS');
  const real = ownershipCostReadModelService.getCurrent;
  ownershipCostReadModelService.getCurrent = async () => { throw new Error('x'); };
  const broken = await capabilityInvoke('OWNERSHIP_COSTS', { userId: 'u1', propertyId: 'p1', message: 'Show the records behind my HOA cost' }, { propertyAccess: { role: 'OWNER', userId: 'u1', propertyId: 'p1' } });
  ownershipCostReadModelService.getCurrent = real;
  assert.equal(broken.status, 'UNAVAILABLE');
});

test('a tax bill and HOA dues are named', () => {
  const { rows } = costRecordRows([{ entityType: 'PropertyTaxBillRecord', entityId: 'b', annualCents: 600000 }, { entityType: 'HoaAssociation', entityId: 'h', annualCents: 120000 }], { expenses: [], tasks: [], bills: [{ id: 'b', taxYear: 2026 }], hoa: { id: 'h', name: 'Oak Hill' } });
  assert.deepEqual(rows.map((row) => row.title), ['Property tax bill for 2026', 'Oak Hill dues']);
});
