require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePickupAnswer, readPickup, pickupRows, pickupCapture, homeDay } = require('../../src/services/ask/support/pickupSchedule.ts');
const { communityFromSections } = require('../../src/services/ask/handlers/communityUpdates.handler.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { AskPresentationBlockSchema, AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { waiting } = require('../../src/services/ask/suggestedActions/activePlanCandidates.ts');

const saved = { trashDay: 'TUE', recycling: 'EVERY_OTHER', recyclingDay: 'FRI', recyclingFrom: '2027-01-08' };
const none = (status = 'UNSUPPORTED') => ({ status, items: [], sourceNames: [], partial: false });

test('the form becomes a schedule, and what is missing is named', () => {
  assert.deepEqual(parsePickupAnswer({ trashDay: 'TUE', recycling: 'EVERY_OTHER', recyclingFrom: { precision: 'EXACT_DATE', value: '2027-01-08' } }), { schedule: saved });
  assert.deepEqual(parsePickupAnswer({ trashDay: 'MON', recycling: 'NONE' }).schedule, { trashDay: 'MON', recycling: 'NONE', recyclingDay: null, recyclingFrom: null });
  assert.match(parsePickupAnswer({ recycling: 'NONE' }).error, /trash day/);
  assert.match(parsePickupAnswer({ trashDay: 'MON', recycling: 'WEEKLY' }).error, /recycling day/);
  assert.match(parsePickupAnswer({ trashDay: 'MON', recycling: 'EVERY_OTHER', recyclingFrom: '2027-02-31' }).error, /date/);
  assert.deepEqual(readPickup(saved), saved);
  assert.equal(readPickup(null), null);
  assert.equal(readPickup({ trashDay: null, recycling: 'NONE' }), null, 'nothing picked up is no schedule');
});

test('the next pickup is counted from the date given, before it and after it', () => {
  const next = (today) => pickupRows(saved, today).map((row) => [row.label, row.next, row.nextLabel]);
  assert.deepEqual(next('2027-01-04'), [['Trash', '2027-01-05', 'Tomorrow'], ['Recycling', '2027-01-08', 'Fri, Jan 8']]);
  assert.deepEqual(next('2027-01-08')[0], ['Recycling', '2027-01-08', 'Today']);
  assert.deepEqual(next('2027-01-09'), [['Trash', '2027-01-12', 'Tue, Jan 12'], ['Recycling', '2027-01-22', 'Fri, Jan 22']]);
  assert.equal(next('2026-12-20').find(([label]) => label === 'Recycling')[1], '2026-12-25', 'two weeks before the date given is a pickup too');
  assert.equal(homeDay('America/New_York', new Date('2027-01-05T02:00:00Z')), '2027-01-04');
});

test('the saved form opens with what was saved', () => {
  const capture = AskCaptureRequestSchema.parse(pickupCapture(saved));
  assert.deepEqual(capture.currentAnswer, { trashDay: 'TUE', recycling: 'EVERY_OTHER', recyclingFrom: { precision: 'EXACT_DATE', value: '2027-01-08' } });
  assert.deepEqual(parsePickupAnswer(capture.currentAnswer), { schedule: saved });
});

test('the trash answer leads with the next pickup, and offers to set the days to whoever may', () => {
  const answer = (pickup, trash = none()) => communityFromSections('TRASH', 'Metuchen', 'NJ', { events: null, alerts: null, trash }, null, pickup);
  const mine = answer({ schedule: saved, today: '2027-01-04', canSet: true, propertyId: 'p1' });
  assert.equal(mine.reasonCode, 'COMMUNITY_READY');
  assert.equal(mine.blocks[0].title, 'Next pickup: trash, Tomorrow');
  assert.equal(mine.blocks[0].actions[0].label, 'Change my pickup days');
  assert.deepEqual(mine.blocks[1].sections[0].items.map((item) => [item.title, item.description, item.meta[0]]), [['Trash', 'Every Tuesday', 'Next: Tomorrow'], ['Recycling', 'Every other Friday', 'Next: Fri, Jan 8']]);
  assert.doesNotMatch(JSON.stringify(mine), /no trash and recycling feed/i);
  const unset = answer({ schedule: null, today: '2027-01-04', canSet: true, propertyId: 'p1' });
  assert.match(unset.blocks[0].title, /no trash and recycling feed for Metuchen/);
  assert.doesNotMatch(JSON.stringify(unset), /nothing is happening/);
  assert.deepEqual([unset.blocks[0].actions[0].label, unset.blocks[0].actions[0].style, unset.blocks[0].actions[0].entityType], ['Set up my pickup days', 'PRIMARY', 'PICKUP_SCHEDULE']);
  assert.ok(!answer({ schedule: null, today: '2027-01-04', canSet: false, propertyId: 'p1' }).blocks[0].actions.some((action) => action.id === 'community-pickup-set'));
  for (const result of [mine, unset]) {
    result.blocks.forEach((block) => AskPresentationBlockSchema.parse(block));
    const kept = (householdRole) => validateAskAnswerTrust({ question: 'When is trash pickup?', operationId: 'COMMUNITY_UPDATES', propertyId: 'p1',
      result: { ...result, parameters: { audiencePresentation: { householdRole }, answerTrustEvidence: { schemaVersion: '1.0', sources: [{ sourceId: 'community.updates', operationId: 'COMMUNITY_UPDATES', status: 'COMPLETE', scope: 'FULL', freshness: 'CURRENT', observedAt: '2027-01-04T00:00:00.000Z' }] } } } }).result.blocks[0].actions.some((action) => action.id === 'community-pickup-set');
    assert.deepEqual(['OWNER', 'CONTRIBUTOR', 'VIEWER'].map(kept), [true, true, false], 'the button survives the answer check for whoever may use it');
  }
});

test('events can be narrowed by date where they are listed', () => {
  const events = { ...none('READY'), items: [{ source: 'x', externalId: '1', title: 'Fair', category: 'COMMUNITY', startTime: '2027-01-09T19:00:00.000Z', externalUrl: 'https://x.test', venueName: 'Green' }] };
  const list = communityFromSections('EVENTS', 'Metuchen', 'NJ', { events, alerts: null, trash: null }, 'this weekend').blocks.find((block) => block.type === 'GROUPED_LIST');
  assert.deepEqual(list.filters.map((filter) => [filter.label, filter.active]), [['Any date', false], ['This weekend', true], ['Next week', false]]);
  AskPresentationBlockSchema.parse(list);
});

test('a guide waiting on something else is not offered as a next step', () => {
  assert.equal(waiting({ steps: [{ status: 'COMPLETED' }, { status: 'BLOCKED' }, { status: 'PENDING' }] }), true);
  assert.equal(waiting({ steps: [{ status: 'SKIPPED' }, { status: 'PENDING' }, { status: 'BLOCKED' }] }), false);
  assert.equal(waiting({}), false);
});
