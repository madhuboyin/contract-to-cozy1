// A suggested flood-zone answer: only from this address, only when the map is clear, and never in the way of the form.
const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');
const { floodAtAddress, floodNote, readFloodZones } = require('../../src/services/environment/addressFloodZone.service.ts');

const realFetch = global.fetch;
let calls;
const ok = (body) => ({ ok: true, json: async () => body });
const match = (zip = '08536') => ({ coordinates: { x: -74.5, y: 40.3 }, addressComponents: { zip } });
const serve = ({ matches = [match()], zones = [], fema } = {}) => {
  calls = [];
  global.fetch = async (url) => {
    calls.push(new URL(url));
    return url.includes('census.gov') ? ok({ result: { addressMatches: matches } }) : ok(fema ?? { features: zones.map((attributes) => ({ attributes })) });
  };
};
const home = (address, over = {}) => ({ address, city: 'Plainsboro', state: 'NJ', zipCode: '08536', ...over });
const AE = { FLD_ZONE: 'AE', SFHA_TF: 'T' }; const X = { FLD_ZONE: 'X', SFHA_TF: 'F' };
test.afterEach(() => { global.fetch = realFetch; });

test('all, part or none of the area in a high-risk zone; anything unmapped says nothing', () => {
  assert.deepEqual(readFloodZones([AE]), { finding: 'HIGH_RISK', zone: 'AE' });
  assert.deepEqual(readFloodZones([AE, { FLD_ZONE: 'VE', SFHA_TF: 'T' }]), { finding: 'HIGH_RISK', zone: null });
  assert.equal(readFloodZones([AE, X]).finding, 'EDGE');
  assert.equal(readFloodZones([X, X]).finding, 'NOT_HIGH_RISK');
  for (const zones of [[], [{ FLD_ZONE: 'D', SFHA_TF: 'F' }], [X, { FLD_ZONE: 'AREA NOT INCLUDED', SFHA_TF: 'F' }]]) assert.equal(readFloodZones(zones), null);
});

test('the address is located first, the area around it is checked, and the answer is remembered', async () => {
  serve({ zones: [AE] });
  assert.equal((await floodAtAddress(home('1 Remembered St'))).finding, 'HIGH_RISK');
  assert.deepEqual(calls.map((url) => url.hostname), ['geocoding.geo.census.gov', 'msc.fema.gov']);
  assert.equal(calls[1].searchParams.get('geometry'), '-74.5,40.3');
  assert.equal(calls[1].searchParams.get('distance'), '60');
  assert.doesNotMatch(calls[1].href, /Remembered/, 'FEMA is sent a point, not the address');
  await floodAtAddress(home('1 remembered st'));
  assert.equal(calls.length, 2);
});

test('no single match in this ZIP code means no suggestion, and FEMA is not asked', async () => {
  for (const [index, matches] of [[], [match(), match()], [match('08540')]].entries()) {
    serve({ matches, zones: [AE] });
    assert.equal(await floodAtAddress(home(`${index} Unclear St`)), null);
    assert.equal(calls.length, 1);
  }
  serve();
  assert.equal(await floodAtAddress(home('')), null);
  assert.equal(await floodAtAddress(null), null);
  assert.equal(calls.length, 0);
});

test('a failure is not remembered, and a slow answer does not hold the form up but is kept', async () => {
  serve({ fema: { error: { code: 500 } } });
  assert.equal(await floodAtAddress(home('2 Down St')), null);
  serve({ zones: [X] });
  assert.equal((await floodAtAddress(home('2 Down St'))).finding, 'NOT_HIGH_RISK');

  let arrive; const quick = global.fetch;
  global.fetch = async (url) => { await new Promise((resolve) => { arrive = resolve; }); global.fetch = quick; return quick(url); };
  assert.equal(await floodAtAddress(home('3 Slow St'), 5), null);
  arrive();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const asked = calls.length;
  assert.equal((await floodAtAddress(home('3 Slow St'))).finding, 'NOT_HIGH_RISK');
  assert.equal(calls.length, asked);
});

test('the note suggests, and never calls a home safe', () => {
  assert.match(floodNote({ finding: 'HIGH_RISK', zone: 'AE' }), /\(AE\), so this is likely Yes/);
  assert.doesNotMatch(floodNote({ finding: 'EDGE', zone: 'AE' }), /likely/);
  assert.match(floodNote({ finding: 'NOT_HIGH_RISK', zone: 'X' }), /likely No\. Floods can still happen/);
  assert.equal(floodNote(null), null);
});
