const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const { prisma } = require('../../src/lib/prisma.ts');
const { PropertyMaintenanceTaskService } = require('../../src/services/PropertyMaintenanceTask.service.ts');
const { getHomeWeek } = require('../../src/services/homeWeek.service.ts');
const { buildMaintenanceStatusResult } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { resolveAskOperation } = require('../../src/services/ask/askOperationRegistry.ts');
const { propertyAuthMiddleware } = require('../../src/middleware/propertyAuth.middleware.ts');
const { authenticate } = require('../../src/middleware/auth.middleware.ts');
const router = require('../../src/routes/roomInsights.routes.ts').default;

const now = new Date('2026-12-30T15:00:00.000Z');
const at = (text) => new Date(`${text}T00:00:00.000Z`);
const task = (id, over) => ({
  id, title: id, description: null, category: null, assetType: null, serviceCategory: null, season: null, status: 'PENDING', priority: 'MEDIUM', source: 'USER_CREATED', nextDueDate: null, lastCompletedDate: null,
  updatedAt: now, actualCost: null, estimatedCost: null, isRecurring: false, frequency: null, inventoryItem: null, room: null, ...over,
});
const tasks = [
  task('Late', { nextDueDate: at('2026-12-01') }), task('Smoke alarms', { nextDueDate: at('2027-01-05') }), task('Filter', { nextDueDate: at('2027-01-02') }), task('Later', { nextDueDate: at('2027-01-20') }), task('No date'),
  task('Gutters', { status: 'COMPLETED', lastCompletedDate: at('2026-12-28'), nextDueDate: at('2027-01-03') }), task('Old', { status: 'COMPLETED', lastCompletedDate: at('2026-12-01') }), task('Dropped', { status: 'CANCELLED', nextDueDate: at('2027-01-02') }),
];
const warranty = (providerName, end) => ({ id: providerName, propertyId: 'p1', providerName, category: 'APPLIANCE', coverageDetails: null, startDate: at('2025-01-01'), expiryDate: at(end), updatedAt: now });

/** Replaces the reads for one test. Any write would hit the real client and fail. */
function withReads(t, over = {}) {
  const reads = {
    'property.findUnique': { timezone: 'America/Chicago' }, 'warranty.findMany': [], tasks: [],
    'homeBriefingPreference.findUnique': null, 'homeBriefingDelivery.findMany': [], ...over,
  };
  const swap = (target, method, value) => {
    const original = target[method];
    target[method] = async () => { if (value instanceof Error) throw value; return value; };
    t.after(() => { target[method] = original; });
  };
  for (const [name, value] of Object.entries(reads)) {
    if (name === 'tasks') { swap(PropertyMaintenanceTaskService, 'getTasksForProperty', value); continue; }
    const [model, method] = name.split('.');
    swap(prisma[model], method, value);
  }
}

test('what is due, what ends and what got done, soonest first; overdue is left to the card above', async (t) => {
  withReads(t, { tasks, 'warranty.findMany': [warranty('Shield', '2027-02-11'), warranty('Bosch', '2028-01-01'), warranty('Ended', '2026-01-01')] });
  const week = await getHomeWeek('u1', 'p1', now);
  assert.deepEqual(week.unread, []);
  assert.deepEqual(week.lines.map((l) => [l.kind, l.title, l.detail]), [
    ['DUE', '2 tasks due in the next 7 days', 'Filter, Smoke alarms'],
    ['WARRANTY', '1 warranty ends soon', 'Shield, Feb 11, 2027'],
    ['DONE', '1 task done in the last 7 days', 'Gutters'],
  ]);
});

test('each line opens the answer that lists the same number', async (t) => {
  withReads(t, { tasks, 'warranty.findMany': [warranty('Shield', '2027-02-11')] });
  const { lines } = await getHomeWeek('u1', 'p1', now);
  for (const line of lines) assert.equal(resolveAskOperation(line.ask.message).operationId, line.ask.operationId, line.ask.message);
  for (const line of lines.filter((l) => l.ask.operationId === 'MAINTENANCE_STATUS')) {
    const answer = buildMaintenanceStatusResult({ message: line.ask.message, priorViewState: null, viewIntent: 'FILTER', pageRequest: null, tasks, totalTaskCount: tasks.length, timeZone: 'America/Chicago', purchaseDate: null, canManage: true, now });
    const rows = answer.blocks.filter((b) => b.type === 'GROUPED_LIST').flatMap((b) => b.sections).reduce((sum, s) => sum + s.count, 0);
    assert.equal(rows, Number(line.title.split(' ')[0]), line.ask.message);
  }
});

test('nothing to report is no lines; a part that fails is named, and the rest stays', async (t) => {
  withReads(t);
  assert.deepEqual(await getHomeWeek('u1', 'p1', now), { lines: [], unread: [] });
  withReads(t, { tasks, 'warranty.findMany': new Error('down'), 'homeBriefingDelivery.findMany': new Error('down') });
  const week = await getHomeWeek('u1', 'p1', now);
  assert.deepEqual([week.lines.map((l) => l.kind), [...week.unread].sort()], [['DUE', 'DONE'], ['warranties', 'your home briefing']]);
});

test('unread briefing updates are one line, unless the briefing is turned off', async (t) => {
  const item = { id: 'b1', title: 'A', summary: 'B', seenAt: null, actedAt: null, dismissedAt: null, notUsefulAt: null, sourceLineage: {}, propertyChangeId: 'c1',
    propertyChange: { id: 'c1', propertyId: 'p1', sourceType: 'USER', sourceEntityId: 'x', changeType: 'SOURCE_LIFECYCLE_CHANGED', canonicalReferences: [], canonicalAction: null, canonicalEvent: null, detectedAt: now } };
  withReads(t, { 'homeBriefingDelivery.findMany': [{ id: 'd1', items: [item, { ...item, id: 'b2', propertyChangeId: 'c2', seenAt: now, propertyChange: { ...item.propertyChange, id: 'c2', sourceEntityId: 'y' } }] }] });
  assert.deepEqual((await getHomeWeek('u1', 'p1', now)).lines.map((l) => l.title), ['1 update in your briefing']);
  const same = (n) => ({ ...item, id: `s${n}`, propertyChangeId: `s${n}`, propertyChange: { ...item.propertyChange, id: `s${n}`, sourceEntityId: `s${n}` } });
  withReads(t, { 'homeBriefingDelivery.findMany': [{ id: 'd1', items: [same(1), same(2), same(3), { ...same(4), title: 'Snow' }] }] });
  assert.deepEqual((await getHomeWeek('u1', 'p1', now)).lines.map((l) => l.title), ['2 updates in your briefing'], 'the briefing lists the same words once');
  withReads(t, { 'homeBriefingPreference.findUnique': { enabled: false }, 'homeBriefingDelivery.findMany': [{ id: 'd1', items: [item] }] });
  assert.deepEqual((await getHomeWeek('u1', 'p1', now)).lines, []);
});

test('the route checks sign-in, then access to the home', () => {
  const layer = router.stack.find((l) => l.route?.path === '/properties/:propertyId/home-week');
  assert.deepEqual(layer.route.stack.slice(0, 2).map((s) => s.handle), [authenticate, propertyAuthMiddleware]);
});
