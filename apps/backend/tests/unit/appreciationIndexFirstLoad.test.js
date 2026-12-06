require('ts-node/register');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const guard = require('../../src/utils/ssrfGuard');
guard.assertSafeUrl = async () => undefined;
const { AppreciationIndexService, FHFA_FIRST_LOAD_WAIT_MS } = require('../../src/services/appreciationIndex.service');

const CSV = ['hpi_type,hpi_flavor,frequency,level,place_name,place_id,yr,period,index_nsa']
  .concat(Array.from({ length: 60 }, (_, i) => `traditional,all-transactions,monthly,USA,United States,USA,${2020 + Math.floor(i / 12)},${(i % 12) + 1},${100 + i}`))
  .join('\n');

test('a slow first FHFA download fails that call quickly, shares one load, and the next call is served from the cache', async () => {
  let fetches = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  global.fetch = async () => { fetches += 1; await gate; return { ok: true, text: async () => CSV }; };
  const service = new AppreciationIndexService();
  const ask = () => service.getAnnualizedAppreciation({ city: 'Nowhere', state: 'ZZ', zipCode: '00000', years: 3 });

  const started = Date.now();
  const [a, b] = await Promise.allSettled([ask(), ask()]);
  assert.equal(a.status, 'rejected');
  assert.equal(b.status, 'rejected');
  assert.ok(Date.now() - started < FHFA_FIRST_LOAD_WAIT_MS + 1500, 'the wait is bounded');
  assert.equal(fetches, 1, 'concurrent callers share one download');

  release();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const third = await ask();
  assert.ok(Number.isFinite(third.annualizedRate));
  assert.equal(fetches, 1, 'the finished download was cached');
});
