require('ts-node/register');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const guard = require('../../src/utils/ssrfGuard');
guard.assertSafeUrl = async () => undefined;
const { AppreciationIndexService, prewarmFhfaDataset } = require('../../src/services/appreciationIndex.service');

const CSV = ['hpi_type,hpi_flavor,frequency,level,place_name,place_id,yr,period,index_nsa']
  .concat(Array.from({ length: 6000 }, (_, i) => `traditional,all-transactions,monthly,USA,United States,USA,${1990 + Math.floor(i / 12)},${(i % 12) + 1},${100 + i}`))
  .join('\n');

test('the pre-warm loads the data at start, so the first question downloads nothing, and the parse lets other work run', async () => {
  let fetches = 0;
  global.fetch = async () => { fetches += 1; return { ok: true, text: async () => CSV }; };
  let ticks = 0;
  const ticker = setInterval(() => { ticks += 1; }, 1);
  prewarmFhfaDataset();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  clearInterval(ticker);
  assert.equal(fetches, 1);
  assert.ok(ticks > 3, 'timers ran while the file was parsed');

  const result = await new AppreciationIndexService().getAnnualizedAppreciation({ city: 'Nowhere', state: 'ZZ', zipCode: '00000', years: 5 });
  assert.ok(Number.isFinite(result.annualizedRate));
  assert.equal(fetches, 1, 'the question did not download anything');
});
