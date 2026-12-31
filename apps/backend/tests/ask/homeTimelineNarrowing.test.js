// "Understand your home" review 2026-12-31: a year or a kind in a timeline question narrows it, older history can be reached, and an earlier answer can be read again.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { homeTimelineItemsNow } = require('../../src/services/ask/handlers/homeTimeline.handler.ts');
const { timelineNarrowing } = require('../../src/services/ask/support/timelineNarrowing.ts');
const { EVIDENCE_ATTACH_MESSAGE } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { HomeEventsService } = require('../../src/services/homeEvents.service.ts');

const saved = { prisma: prismaModule.prisma, list: HomeEventsService.prototype.listHomeEvents };
let store; let calls;
const event = (id, year, over = {}) => ({ id, title: `Event ${id}`, summary: null, type: 'REPAIR', subtype: null, importance: 'NORMAL', visibility: 'HOUSEHOLD', createdById: 'u2', occurredAt: new Date(`${year}-06-15T12:00:00.000Z`), datePrecision: 'EXACT_DATE', dateRangeStart: null, dateRangeEnd: null, verificationStatus: 'UNVERIFIED', meta: null, ...over });
test.beforeEach(() => {
  calls = [];
  store = [event('a', 2024), event('b', 2024, { type: 'PURCHASE' }), event('c', 2021), event('d', 2019, { datePrecision: 'UNKNOWN' }), event('span', 2017, { datePrecision: 'RANGE', dateRangeStart: new Date('2017-06-01T00:00:00Z'), dateRangeEnd: new Date('2019-02-01T00:00:00Z') })];
  prismaModule.prisma = { property: { findUnique: async () => ({ timezone: 'America/New_York', state: 'NJ' }) } };
  HomeEventsService.prototype.listHomeEvents = async (_propertyId, query) => {
    calls.push(query);
    return { events: store.filter((row) => (!query.type || row.type === query.type) && (!query.from || row.occurredAt >= new Date(query.from)) && (!query.to || row.occurredAt <= new Date(query.to))).slice(0, query.limit) };
  };
});
test.afterEach(() => { prismaModule.prisma = saved.prisma; HomeEventsService.prototype.listHomeEvents = saved.list; });
const ask = (message) => capabilityInvoke('HOME_TIMELINE_EVENTS', { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role: 'CONTRIBUTOR' } });
const ids = (result) => (result.blocks.find((block) => block.type === 'TIMELINE')?.items ?? []).map((item) => item.id);

test('the years and the one kind a question names', () => {
  const read = (message) => { const n = timelineNarrowing(message); return n && [n.fromYear, n.toYear, n.type]; };
  assert.deepEqual(read('Show my home timeline for 2015'), [2015, 2015, null]);
  assert.deepEqual(read('What repairs were done since 2020?'), [2020, null, 'REPAIR']);
  assert.deepEqual(read('Show my home history before 2010'), [null, 2009, null]);
  assert.deepEqual(read('Show my home history from 2015 to 2018'), [2015, 2018, null]);
  assert.deepEqual(read('Show repairs and purchases on my home timeline'), null);
  assert.deepEqual(read('Show me the timeline entry “2019 roof repair”'), null, 'a quoted title is a name');
  assert.deepEqual(read('Show my home timeline'), null);
});

test('only what was asked for is shown, and the title says so', async () => {
  const result = await ask('Show the repairs on my home timeline since 2020');
  assert.deepEqual(ids(result), ['a', 'c']);
  assert.equal(result.blocks[0].title, '2 repairs since 2020 on the home timeline');
  assert.deepEqual(ids(await ask('Show my home timeline for 2018')), ['span'], 'a range is in every year it covers');
  const none = await ask('Show my home timeline for 1999');
  assert.equal(none.reasonCode, 'HOME_TIMELINE_NONE_MATCH');
  assert.equal(none.blocks[0].title, 'No events recorded in 1999');
  for (const block of [...result.blocks, ...none.blocks]) AskPresentationBlockSchema.parse(block);
  assert.equal(calls.length, 3, 'one read each while everything fits');
});

test('history older than one answer holds is read by asking for its year', async () => {
  store = [...Array.from({ length: 230 }, (_, index) => event(`new${index}`, 2024)), event('old', 2015)];
  const whole = await ask('Show my home timeline');
  assert.equal(ids(whole).includes('old'), false);
  assert.match(whole.blocks.find((block) => block.id === 'home-timeline-limit').body, /for 2015/);
  assert.deepEqual(ids(await ask('Show my home timeline for 2015')), ['old']);
});

test('an earlier answer’s events are read as they are now, with the same privacy rule', async () => {
  store[0].verificationStatus = 'HOMEOWNER_CONFIRMED';
  store.push(event('private', 2023, { visibility: 'PRIVATE', createdById: 'u2' }));
  const items = await homeTimelineItemsNow('u1', 'p1', 'VIEWER', null);
  assert.equal(items.find((item) => item.id === 'a').status, 'Homeowner Confirmed');
  assert.equal(items.some((item) => item.id === 'private'), false);
  assert.equal(items.some((item) => item.detail.canReviewVerification || item.detail.canAttachEvidence || item.actions?.length), false, 'a viewer can change nothing');
  assert.deepEqual((await homeTimelineItemsNow('u1', 'p1', 'OWNER', { fromYear: 2021, toYear: 2021 })).map((item) => item.id), ['c']);
});

test('the app attaches a file with the words the server knows', () => {
  assert.ok(fs.readFileSync(path.join(__dirname, '../../../mobile/src/ask/EventFile.tsx'), 'utf8').includes(`'${EVIDENCE_ATTACH_MESSAGE}'`));
});
