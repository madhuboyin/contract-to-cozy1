const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const {
  ASK_OPERATION_DEFINITIONS,
  COMPOSABLE_READ_OPERATION_IDS,
  validateAskOperationDefinitions,
} = require('../../src/services/ask/askOperationRegistry.ts');
const { decomposeForComposition, MAX_COMPOSED_COMPONENTS } = require('../../src/services/ask/composition/decompose.ts');
const { isWriteCapableOperation } = require('../../src/services/ask/support/writeCapability.ts');

// BICC-UND-011 is a registry invariant, not a family allowlist: adding a future
// write must not silently make it eligible for compound execution.
test('no registered write-capable operation is eligible for composition', () => {
  const writeIds = Object.keys(ASK_OPERATION_DEFINITIONS).filter(isWriteCapableOperation);
  assert.ok(writeIds.length > 0, 'the assertion must cover the registered write catalogue');
  for (const operationId of writeIds) {
    assert.equal(ASK_OPERATION_DEFINITIONS[operationId].composableRead, false, operationId);
    assert.equal(COMPOSABLE_READ_OPERATION_IDS.has(operationId), false, operationId);
  }
  assert.deepEqual(
    validateAskOperationDefinitions().filter((issue) => /compos|write-capable/i.test(issue)),
    [],
  );
});

test('compound reads use the bounded composition contract while a mixed write never composes', () => {
  const reads = decomposeForComposition('how old is my roof and what would a new one cost');
  assert.equal(reads.kind, 'COMPOSE');
  assert.ok(reads.clauses.length >= 2);
  assert.ok(reads.clauses.length <= MAX_COMPOSED_COMPONENTS);

  const mixed = decomposeForComposition('how old is my roof and add a water heater to my inventory');
  assert.notEqual(mixed.kind, 'COMPOSE');
});
