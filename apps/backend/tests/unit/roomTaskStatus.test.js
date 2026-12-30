const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const { roomTaskStatus } = require('../../src/services/roomTaskStatus.service.ts');
const { maintenanceOpenTimingGroups } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { propertyAuthMiddleware } = require('../../src/middleware/propertyAuth.middleware.ts');
const { authenticate } = require('../../src/middleware/auth.middleware.ts');
const router = require('../../src/routes/roomInsights.routes.ts').default;

const now = new Date('2026-12-29T15:00:00.000Z');
const day = (n) => new Date(now.getTime() + n * 86_400_000);
const task = (id, due, over = {}) => ({ id, title: `Task ${id}`, nextDueDate: due, roomId: null, inventoryItem: { roomId: 'kitchen' }, ...over });

test('a task counts in the room of its item, or in the room it names; one with neither is the whole home\'s', () => {
  const { rooms, wholeHome } = roomTaskStatus([task('a', day(-3)), task('b', day(5), { roomId: 'garage' }), task('c', day(-1), { inventoryItem: null }), task('d', day(-1), { inventoryItem: { roomId: null } })], now, 'UTC');
  assert.deepEqual(rooms.map((r) => [r.roomId, r.overdue, r.dueSoon, r.tasks.map((t) => t.id)]), [['kitchen', 1, 0, ['a']], ['garage', 0, 1, ['b']]]);
  assert.deepEqual([wholeHome.overdue, wholeHome.tasks.map((t) => t.id)], [2, ['c', 'd']]);
  assert.equal('roomId' in wholeHome, false);
  assert.equal(roomTaskStatus([task('a', day(-3))], now, 'UTC').wholeHome, null, 'nothing unassigned is not a count of zero');
});

test('counts match the sections of the maintenance answer, at the boundaries too', () => {
  const dues = [day(-400), new Date(now.getTime() - 1), now, day(30), new Date(day(30).getTime() + 1), day(200), null];
  const tasks = dues.map((due, i) => task(String(i), due));
  const { rooms: [room] } = roomTaskStatus(tasks, now, 'UTC');
  const sections = Object.fromEntries(maintenanceOpenTimingGroups(tasks, now, day(30)).map((g) => [g.id, g.records.length]));
  assert.deepEqual([room.overdue, room.dueSoon, room.later, room.noDate], [sections.overdue, sections['due-soon'], sections.later, sections['no-due-date']]);
});

test('lists what needs a look soonest first, in plain words, and only counts what is later', () => {
  const { rooms: [room] } = roomTaskStatus([task('later', day(90)), task('none', null), task('soon', new Date('2027-01-05T00:00:00.000Z')), task('late', new Date('2026-12-01T00:00:00.000Z'), { title: 'HVAC_FURNACE' })], now, 'America/Chicago');
  assert.deepEqual(room.tasks.map((t) => [t.id, t.state, t.timing]), [['late', 'OVERDUE', 'Was due Dec 1, 2026'], ['soon', 'DUE_SOON', 'Due Jan 5, 2027'], ['none', 'NO_DATE', 'No due date']]);
  assert.doesNotMatch(room.tasks[0].title, /_/);
  assert.equal(room.later, 1);
});

test('the route checks sign-in, then access to the home', () => {
  const layer = router.stack.find((l) => l.route?.path === '/properties/:propertyId/inventory/room-task-status');
  assert.deepEqual(layer.route.stack.slice(0, 2).map((s) => s.handle), [authenticate, propertyAuthMiddleware]);
});
