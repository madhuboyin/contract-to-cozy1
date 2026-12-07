const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

test('the fair-housing refusal lists what it will not do, what it can help with and that sources are shown, as bullets, with the same words in the body', () => {
  const { fairHousingResult } = require('../../src/services/ask/support/fairHousing.ts');
  for (const kind of ['PROTECTED_CLASS', 'WHO_LIVES_THERE', 'SUITABILITY_FOR_GROUP', 'DESIRABILITY']) {
    const block = fairHousingResult(kind).blocks[0];
    assert.ok(block.bullets.length >= 3, kind);
    assert.deepEqual(block.bullets.slice(-2).map((b) => b.label), ['What I can help with', 'Sources'], kind);
    assert.match(block.body, /I can help with things you choose and that can be checked/, kind);
  }
});
