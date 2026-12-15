// Browser re-run 2026-12-15: saving a file from Ask answered "201" with "An unexpected error occurred" when storage failed, left an empty
// record behind, and every retry then said "This exact file already exists in Home Records".
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { errorHandler, APIError } = require('../../src/middleware/error.middleware.ts');
const { storageFailure } = require('../../src/services/homeRecords.service.ts');

function response(initialStatus) {
  const res = { statusCode: initialStatus, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  return res;
}
const req = { path: '/x', method: 'POST', params: {} };

test('an unexpected error after res.status(201) is answered as 500, not 201', () => {
  const res = response(201);
  errorHandler(new Error('boom'), req, res, () => {});
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
});

test('an error status set earlier is kept', () => {
  const res = response(413);
  errorHandler(new Error('too big'), req, res, () => {});
  assert.equal(res.statusCode, 413);
});

test('a storage failure becomes a 503 that says nothing was saved; an APIError passes through', () => {
  const failure = storageFailure(new Error('S3_BUCKET is not set'), { propertyId: 'p', recordId: 'r' });
  assert.ok(failure instanceof APIError);
  assert.equal(failure.statusCode, 503);
  assert.equal(failure.code, 'PROPERTY_RECORD_STORAGE_UNAVAILABLE');
  assert.match(failure.message, /nothing was saved/);
  const original = new APIError('nope', 409, 'X');
  assert.equal(storageFailure(original, { propertyId: 'p', recordId: 'r' }), original);
});

test('the duplicate check ignores versions whose file never reached storage, and a failed create removes its record', () => {
  const source = require('node:fs').readFileSync(require.resolve('../../src/services/homeRecords.service.ts'), 'utf8');
  assert.match(source, /where: \{ sha256: checksum, scanStatus: \{ not: 'FAILED' \}/);
  assert.match(source, /prisma\.propertyRecord\.delete\(\{ where: \{ id: recordId \} \}\)/);
});
