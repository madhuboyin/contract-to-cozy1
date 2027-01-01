// Reduce costs follow-ups (FRD v1.689): costs read from repeating tasks, a way to add each missing one, and what Explore says about them.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');

const { prisma } = require('../../src/lib/prisma.ts');
const { loadOwnershipCostSourceBundle, HOME_SERVICE_TASK_CATEGORY } = require('../../src/services/ownershipCosts/ownershipCostSourceRepository.ts');
const { adaptOwnershipCostSources } = require('../../src/services/ownershipCosts/ownershipCostAdapters.ts');
const { maintenanceTaskCreateResult } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { loadHomeRecordCounts } = require('../../src/services/ask/askDiscoveryIndicators.ts');
const { refinanceScenarioComparison } = require('../../src/services/ask/handlers/refinance.handler.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');

const empty = { findMany: async () => [], findUnique: async () => null, findFirst: async () => null, count: async () => 0 };
const task = (over) => ({ id: 't', status: 'PENDING', isRecurring: true, category: null, frequency: 'MONTHLY', actualCost: null, estimatedCost: 40, lastCompletedDate: null, nextDueDate: new Date(), updatedAt: new Date(), ...over });

test('a repeating cost is counted as often as it is paid, and a home service as a service', async () => {
  const yearly = async (over) => {
    const now = new Date();
    const bundle = await loadOwnershipCostSourceBundle('p1', now, new Proxy({ propertyMaintenanceTask: { findMany: async () => [task(over)] } }, { get: (target, name) => target[name] ?? empty }));
    const [cost] = adaptOwnershipCostSources(bundle, now);
    return [cost.category, cost.annualizedAmountCents];
  };
  assert.deepEqual(await yearly({ frequency: 'WEEKLY' }), ['ROUTINE_MAINTENANCE', 40 * 52 * 100], 'not once a year');
  assert.deepEqual(await yearly({ frequency: 'DAILY', estimatedCost: 1 }), ['ROUTINE_MAINTENANCE', 7 * 52 * 100]);
  assert.deepEqual(await yearly({ category: HOME_SERVICE_TASK_CATEGORY }), ['RECURRING_HOME_SERVICE', 40 * 12 * 100]);
  assert.equal((await yearly({ category: HOME_SERVICE_TASK_CATEGORY, isRecurring: false }))[0], 'KNOWN_REPAIR', 'a one-off is not a service');
});

test('a home service opens the task form as repeating and is still one at the review', async () => {
  const saved = { access: propertyAccess.resolvePropertyAccess, property: prisma.property, tasks: prisma.propertyMaintenanceTask, items: prisma.inventoryItem };
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'CONTRIBUTOR' });
  Object.assign(prisma, { property: { findUnique: async () => ({ timezone: 'UTC' }) }, propertyMaintenanceTask: { ...empty, aggregate: async () => ({ _count: { _all: 0 }, _max: { updatedAt: null } }) }, inventoryItem: empty });
  try {
    const form = await maintenanceTaskCreateResult('u1', 'p1', 'Add a home service I pay for', undefined, null, { homeService: true, prefill: { priority: 'MEDIUM', isRecurring: true, frequency: 'MONTHLY' } });
    assert.equal(form.status, 'NEEDS_CONTEXT');
    assert.equal(form.blocks[0].title, 'Add a home service');
    assert.deepEqual([form.captureRequests[0].currentAnswer.isRecurring, form.captureRequests[0].currentAnswer.frequency, form.parameters.maintenanceHomeService], [true, 'MONTHLY', true]);
    const review = (answer) => maintenanceTaskCreateResult('u1', 'p1', 'Add a home service I pay for', { title: 'Lawn care', priority: 'MEDIUM', estimatedCostUsd: 60, ...answer }, null, { homeService: true });
    assert.equal((await review({ isRecurring: true, frequency: 'MONTHLY' })).parameters.maintenanceHomeService, true);
    assert.equal((await review({ isRecurring: false })).parameters.maintenanceHomeService, undefined);
  } finally { propertyAccess.resolvePropertyAccess = saved.access; Object.assign(prisma, { property: saved.property, propertyMaintenanceTask: saved.tasks, inventoryItem: saved.items }); }
});

test('Explore counts only running costs as missing, and leaves out what it cannot read', async () => {
  const names = ['inventoryRoom', 'inventoryItem', 'materialSpec', 'propertyMaintenanceTask', 'propertyHabit', 'homePlant', 'warranty', 'insurancePolicy', 'claim', 'homeTwinScenario', 'property', 'ownershipCostSnapshot', 'expense', 'propertyTaxAssessmentRecord'];
  const saved = Object.fromEntries(names.map((name) => [name, prisma[name]]));
  try {
    for (const name of names) prisma[name] = empty;
    prisma.ownershipCostSnapshot = { findFirst: async () => ({ missingCategories: ['HOA', 'UTILITIES', 'PMI', 'CAPITAL_PROJECT'] }) };
    prisma.expense = { count: async ({ where }) => (where.homeownerProfile.userId === 'u1' ? 3 : 0) };
    const counts = await loadHomeRecordCounts('p1', 'u1');
    assert.deepEqual([counts.costsMissing, counts.expenses, counts.taxAssessment], [2, 3, 'NOT_MATCHED']);
    prisma.ownershipCostSnapshot = empty;
    prisma.propertyTaxAssessmentRecord = { count: async () => { throw new Error('down'); } };
    const later = await loadHomeRecordCounts('p1', 'u1');
    assert.deepEqual([later.costsMissing, later.taxAssessment], [undefined, undefined]);
  } finally { Object.assign(prisma, saved); }
});

test('the new loan’s higher payment is marked as a caution and its lower total as good', () => {
  const [, loan] = refinanceScenarioComparison({ currentRatePct: 7 }, { monthlySavings: -300, lifetimeSavings: 9000, closingCostUsd: 6000, breakEvenMonths: null, newMonthlyPayment: 2900, currentMonthlyPayment: 2600, totalInterestNewLoan: 1, totalInterestRemainingCurrent: 2 }, 5, '15-year').options;
  const tone = (label) => loan.attributes.find((attribute) => attribute.label === label).tone;
  assert.deepEqual([tone('Monthly principal and interest'), tone('Overall, after closing costs'), tone('Closing costs')], ['CAUTION', 'POSITIVE', 'DEFAULT']);
});
