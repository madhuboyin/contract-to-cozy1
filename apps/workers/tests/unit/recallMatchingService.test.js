// apps/workers/tests/unit/recallMatchingService.test.js
//
// W3 (recall): model numbers are precise identifiers — the previous
// scorer used naive substring containment (includesEither) for model
// comparison, so a short recall model like "5024" would false-match an
// unrelated asset model like "125024" at 95% confidence. Combined with
// the "verified item + confidencePct >= 90 -> auto APPLICABLE, no
// homeowner confirmation needed" rule downstream (recalls.service.ts),
// this could assert a false recall match as fact. Fixed with
// exactModelMatch() (exact equality after normalization) for model
// comparison; manufacturer matching keeps its looser substring check.
//
// W4 item 1 (DI refactor): dependencies are injected directly instead of
// via require.cache.

const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const { exactModelMatch, normModel } = require('../../src/recalls/normalize.ts');
const { runRecallMatchingScan, WITHDRAWN_NOTE } = require('../../src/recalls/recallMatching.service.ts');

test('exactModelMatch requires exact equality, not substring containment', () => {
  assert.equal(exactModelMatch(normModel('5024'), normModel('125024')), false);
  assert.equal(exactModelMatch(normModel('WDT-780'), normModel('wdt780')), true);
  assert.equal(exactModelMatch(normModel(''), normModel('5024')), false);
  assert.equal(exactModelMatch(normModel('5024'), normModel('5024')), true);
});

function fakeDeps({ recalls, inventory, existing = [] }) {
  const createCalls = [];
  const updates = [];
  const tasks = [];
  const deps = {
    prisma: {
      recallRecord: { findMany: async () => recalls },
      inventoryItem: { findMany: async () => inventory },
      propertyMaintenanceTask: { updateMany: async (args) => { tasks.push(args); return { count: 1 }; } },
      recallMatch: {
        findMany: async () => existing,
        updateMany: async (args) => { updates.push(args); return { count: 1 }; },
        create: async (args) => {
          createCalls.push(args.data);
          return { id: `match-${createCalls.length}` };
        },
      },
    },
  };
  return { deps, getCreateCalls: () => createCalls, updates, tasks };
}

function recall(products) {
  return { id: 'recall-1', status: 'ACTIVE', products };
}

function inventoryItem(overrides = {}) {
  return {
    id: 'item-1',
    propertyId: 'property-1',
    manufacturer: 'Acme',
    modelNumber: '5024',
    isVerified: true,
    ...overrides,
  };
}

test('exact manufacturer + exact model on a verified item is a high-confidence OPEN match', async () => {
  const { deps, getCreateCalls } = fakeDeps({
    recalls: [recall([{ manufacturer: 'Acme', model: '5024' }])],
    inventory: [inventoryItem()],
  });

  const result = await runRecallMatchingScan(deps);

  assert.equal(result.createdOpen, 1);
  assert.equal(getCreateCalls()[0].confidencePct, 95);
  assert.equal(getCreateCalls()[0].status, 'OPEN');
});

test('regression guard: a short recall model no longer false-matches as a substring of an unrelated longer asset model', async () => {
  const { deps, getCreateCalls } = fakeDeps({
    recalls: [recall([{ manufacturer: 'Acme', model: '5024' }])],
    inventory: [inventoryItem({ modelNumber: '125024' })], // "5024" is a substring of "125024" but is a different model
  });

  const result = await runRecallMatchingScan(deps);

  assert.equal(result.createdOpen, 0);
  // mfg still matches, so it correctly falls to the lower-confidence,
  // confirmation-required bucket instead of being silently dropped.
  assert.equal(result.createdNeedsConfirm, 1);
  assert.equal(getCreateCalls()[0].confidencePct, 80);
  assert.equal(getCreateCalls()[0].status, 'NEEDS_CONFIRMATION');
});

test('manufacturer-only match (model differs) still requires confirmation, unaffected by the fix', async () => {
  const { deps, getCreateCalls } = fakeDeps({
    recalls: [recall([{ manufacturer: 'Acme', model: '9999' }])],
    inventory: [inventoryItem({ modelNumber: '5024' })],
  });

  const result = await runRecallMatchingScan(deps);

  assert.equal(result.createdOpen, 0);
  assert.equal(result.createdNeedsConfirm, 1);
  assert.equal(getCreateCalls()[0].confidencePct, 80);
});

test('an unverified item never gets an OPEN match even at 95% confidence', async () => {
  const { deps, getCreateCalls } = fakeDeps({
    recalls: [recall([{ manufacturer: 'Acme', model: '5024' }])],
    inventory: [inventoryItem({ isVerified: false })],
  });

  const result = await runRecallMatchingScan(deps);

  assert.equal(result.createdOpen, 0);
  assert.equal(result.createdNeedsConfirm, 1);
  assert.equal(getCreateCalls()[0].confidencePct, 95);
  assert.equal(getCreateCalls()[0].status, 'NEEDS_CONFIRMATION');
});

test('no manufacturer or model match is filtered out entirely (below the v1 threshold)', async () => {
  const { deps, getCreateCalls } = fakeDeps({
    recalls: [recall([{ manufacturer: 'Acme', model: '5024' }])],
    inventory: [inventoryItem({ manufacturer: 'Other Co', modelNumber: '1111' })],
  });

  const result = await runRecallMatchingScan(deps);

  assert.equal(result.createdOpen, 0);
  assert.equal(result.createdNeedsConfirm, 0);
  assert.equal(getCreateCalls().length, 0);
});

// Withdrawing what an earlier scan got wrong (FRD 1.640).
const earlier = (over = {}) => ({ id: 'match-1', propertyId: 'property-1', recallId: 'recall-1', inventoryItemId: 'item-1', status: 'NEEDS_CONFIRMATION', confidencePct: 80, maintenanceTaskId: null, ...over });

test('an unanswered match whose maker no longer matches is withdrawn, with only its unstarted task', async () => {
  const { deps, getCreateCalls, updates, tasks } = fakeDeps({
    recalls: [recall([{ manufacturer: 'Toy Trading', model: 'T1' }])], inventory: [inventoryItem()], existing: [earlier({ status: 'OPEN', maintenanceTaskId: 'task-1' })],
  });
  const result = await runRecallMatchingScan(deps);
  assert.equal(result.withdrawn, 1);
  assert.equal(getCreateCalls().length, 0);
  assert.deepEqual([updates[0].data.status, updates[0].data.resolutionType, updates[0].data.resolutionNotes], ['RESOLVED', 'NOT_APPLICABLE', WITHDRAWN_NOTE]);
  assert.deepEqual([updates[0].where.confirmedAt, updates[0].where.dismissedAt], [null, null], 'an answer given during the scan wins');
  assert.deepEqual([tasks[0].where.status, tasks[0].where.source, tasks[0].data.status], ['PENDING', 'RECALL_ALERT', 'CANCELLED']);
});

test('a match that still holds is left alone, and a recall or item with nothing to compare withdraws nothing', async () => {
  for (const [products, item] of [
    [[{ manufacturer: 'Acme', model: '9999' }], {}],
    [[], {}],
    [[{ manufacturer: '', model: '' }], {}],
    [[{ manufacturer: 'Other', model: '1' }], { manufacturer: null, modelNumber: null }],
  ]) {
    const { deps, updates, getCreateCalls } = fakeDeps({ recalls: [recall(products)], inventory: [inventoryItem(item)], existing: [earlier()] });
    const result = await runRecallMatchingScan(deps);
    assert.equal(result.withdrawn, 0);
    assert.equal(updates.length + getCreateCalls().length, 0);
  }
});

test('an unanswered alert that is now only possible waits for an answer again', async () => {
  const { deps, updates, tasks } = fakeDeps({ recalls: [recall([{ manufacturer: 'Acme', model: '5024' }])], inventory: [inventoryItem({ modelNumber: '125024' })], existing: [earlier({ status: 'OPEN', confidencePct: 95, maintenanceTaskId: 'task-1' })] });
  await runRecallMatchingScan(deps);
  assert.equal(updates[0].data.status, 'NEEDS_CONFIRMATION');
  assert.equal(tasks.length, 1);
  assert.equal(updates[1].data.maintenanceTaskId, null);
});

test('a withdrawn match comes back when the item\u2019s details match again', async () => {
  const { deps, updates } = fakeDeps({ recalls: [recall([{ manufacturer: 'Acme', model: '5024' }])], inventory: [inventoryItem()], existing: [earlier({ status: 'RESOLVED' })] });
  const result = await runRecallMatchingScan(deps);
  assert.equal(result.restored, 1);
  assert.deepEqual([updates[0].data.status, updates[0].data.resolvedAt, updates[0].where.resolutionNotes], ['OPEN', null, WITHDRAWN_NOTE]);
});

test('the strongest product of a recall decides, whatever their order', async () => {
  const { deps, getCreateCalls } = fakeDeps({ recalls: [recall([{ manufacturer: 'Acme', model: '1' }, { manufacturer: 'Acme', model: '5024' }])], inventory: [inventoryItem()] });
  await runRecallMatchingScan(deps);
  assert.deepEqual(getCreateCalls().map((c) => c.confidencePct), [95]);
});
