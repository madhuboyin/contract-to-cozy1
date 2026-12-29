// The mobile app tests its decoder against real-shaped Ask responses (apps/mobile/src/__tests__/fixtures).
// This keeps those fixtures honest: each must pass the backend's own response schema, so a server change
// that alters what clients receive fails here instead of silently leaving the mobile tests stale.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { AskExecutionResponseSchema } = require('../../src/productFramework/ask/ask.contract');

const fixtures = require(path.join(__dirname, '../../../mobile/src/__tests__/fixtures/askResponses.json'));

for (const [name, fixture] of Object.entries(fixtures)) {
  test(`mobile Ask fixture "${name}" is a valid server response`, () => {
    const result = AskExecutionResponseSchema.safeParse(fixture);
    assert.ok(result.success, result.success ? '' : JSON.stringify(result.error.issues.slice(0, 5)));
  });
}
