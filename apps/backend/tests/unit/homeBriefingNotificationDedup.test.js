// Browser run 2026-12-28 (NT-01): one owner had 1,266 unread notifications, almost all HOME_BRIEFING_DELIVERED (20-128 a day). The deduplication key
// carried the item count, so each run that added a change to an open briefing window sent another notification. One window is now one notification.
const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const prismaModule = require('../../src/lib/prisma.ts');
const prisma = prismaModule.default ?? prismaModule.prisma ?? prismaModule;
const { NotificationService } = require('../../src/services/notification.service.ts');
const { notifyHomeBriefingDelivery } = require('../../src/homeBriefing/homeBriefing.service.ts');

function harness() {
  const rows = new Map();
  const created = [];
  const saved = { onboarding: prisma.propertyOnboarding, notification: prisma.notification, create: NotificationService.create };
  prisma.propertyOnboarding = { findUnique: async () => ({ ownershipState: 'OWNED' }) };
  prisma.notification = {
    findUnique: async ({ where }) => rows.get(where.deduplicationKey) ?? null,
    update: async ({ where, data }) => { for (const row of rows.values()) if (row.id === where.id) Object.assign(row, data); return null; },
  };
  NotificationService.create = async (input) => { created.push(input); rows.set(input.deduplicationKey, { id: `n${created.length}`, ...input, isRead: false }); return {}; };
  return { rows, created, restore: () => { prisma.propertyOnboarding = saved.onboarding; prisma.notification = saved.notification; NotificationService.create = saved.create; } };
}
const delivery = (itemCount) => ({ id: 'd1', itemCount, items: Array.from({ length: itemCount }, () => ({ materiality: 'NOTABLE' })) });
const input = (itemCount) => ({ delivery: delivery(itemCount), deliveryKey: 'home-briefing:p1:u1:WEEKLY:2026-12-21', propertyId: 'p1', userId: 'u1', cadence: 'WEEKLY', channels: ['IN_APP'] });

test('a briefing window that gains changes keeps one notification, its count updated and unread again', async () => {
  const h = harness();
  try {
    await notifyHomeBriefingDelivery(input(2));
    h.rows.get('home-briefing:p1:u1:WEEKLY:2026-12-21').isRead = true;
    await notifyHomeBriefingDelivery(input(3));
    await notifyHomeBriefingDelivery(input(5));
    assert.equal(h.created.length, 1, 'only the first run creates a notification');
    assert.equal(h.created[0].deduplicationKey, 'home-briefing:p1:u1:WEEKLY:2026-12-21', 'the key is the window, not the count');
    const row = h.rows.get('home-briefing:p1:u1:WEEKLY:2026-12-21');
    assert.equal(row.title, '5 meaningful home changes');
    assert.equal(row.isRead, false);
    assert.equal(row.metadata.itemCount, 5);
  } finally { h.restore(); }
});

test('a run with the same count changes nothing; an empty briefing sends nothing', async () => {
  const h = harness();
  try {
    await notifyHomeBriefingDelivery(input(0));
    assert.equal(h.created.length, 0);
    await notifyHomeBriefingDelivery(input(2));
    h.rows.get('home-briefing:p1:u1:WEEKLY:2026-12-21').isRead = true;
    h.rows.get('home-briefing:p1:u1:WEEKLY:2026-12-21').metadata = { itemCount: 2 };
    await notifyHomeBriefingDelivery(input(2));
    assert.equal(h.created.length, 1);
    assert.equal(h.rows.get('home-briefing:p1:u1:WEEKLY:2026-12-21').isRead, true, 'a repeat run does not mark it unread');
  } finally { h.restore(); }
});

test('home details filled in count once, and answering more of them does not notify again', async () => {
  const h = harness();
  const withDetails = (n) => ({ ...input(n + 1), delivery: { id: 'd1', itemCount: n + 1, items: [{ materiality: 'MEANINGFUL', topic: 'HOME_ACTION' }, ...Array.from({ length: n }, () => ({ materiality: 'MEANINGFUL', topic: 'PROPERTY_FACT' }))] } });
  try {
    await notifyHomeBriefingDelivery(withDetails(20));
    assert.equal(h.created[0].title, '2 meaningful home changes');
    const row = h.rows.get('home-briefing:p1:u1:WEEKLY:2026-12-21');
    row.isRead = true;
    await notifyHomeBriefingDelivery(withDetails(45));
    assert.equal(row.isRead, true);
  } finally { h.restore(); }
});
