const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { readOnce, UNAVAILABLE_MEMORY_MS } = require('../../src/services/environment/readOnce.ts');
const { withTurnHomeFeed, sharedTurnHomeFeed } = require('../../src/services/turnHomeFeed.ts');
const { withinBudget } = require('../../src/services/ask/support/withinBudget.ts');

const failed = (value) => value.status === 'unavailable';
const later = (value, ms = 5) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

test('a failed outside source is asked again only after its memory ends', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  let calls = 0;
  const read = () => readOnce('t1', async () => { calls += 1; return { status: 'unavailable', reason: 'fetch_error' }; }, failed);
  assert.equal((await read()).reason, 'fetch_error');
  assert.equal((await read()).reason, 'fetch_error');
  assert.equal(calls, 1);
  t.mock.timers.tick(UNAVAILABLE_MEMORY_MS + 1);
  await read();
  assert.equal(calls, 2);
});

test('a success is left to the source\'s own cache, and a thrown lookup is not remembered', async () => {
  let calls = 0;
  const ok = () => readOnce('t2', async () => { calls += 1; return { status: 'ok' }; }, failed);
  await ok(); await ok();
  assert.equal(calls, 2);
  await assert.rejects(readOnce('t3', async () => { throw new Error('x'); }, failed));
  assert.deepEqual(await readOnce('t3', async () => ({ status: 'ok' }), failed), { status: 'ok' });
});

test('lookups that overlap share one request', async () => {
  let calls = 0;
  const read = () => readOnce('t4', () => { calls += 1; return later({ status: 'ok' }); }, failed);
  await Promise.all([read(), read(), read()]);
  assert.equal(calls, 1);
});

test('one Home feed is built per turn, and none is carried to the next', async () => {
  let builds = 0;
  const read = (propertyId = 'p', userId = 'u') => sharedTurnHomeFeed(propertyId, userId, () => later({ build: ++builds }));
  await withTurnHomeFeed(async () => { await Promise.all([read(), read()]); await read(); });
  assert.equal(builds, 1);
  await withTurnHomeFeed(() => read());
  assert.equal(builds, 2);
  await withTurnHomeFeed(() => Promise.all([read('p'), read('q'), read('p', 'other')]));
  assert.equal(builds, 5);
  await read(); await read();
  assert.equal(builds, 7, 'outside a turn every call loads its own');
});

test('optional work is used when ready and dropped when late, even if it then fails', async () => {
  assert.equal(await withinBudget(50, Promise.resolve('cards')), 'cards');
  assert.equal(await withinBudget(5, later('cards', 40)), null);
  assert.equal(await withinBudget(5, later(null, 20).then(() => { throw new Error('late failure'); })), null);
  await assert.rejects(withinBudget(50, Promise.reject(new Error('early failure'))));
  await later(null, 40);
});
