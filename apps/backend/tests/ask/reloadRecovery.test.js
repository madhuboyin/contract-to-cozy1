// BICC-TRN-004: reload or reconnect restores the persisted execution state without duplicating an operation or a write.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prisma } = require('../../src/lib/prisma.ts');
const { reclaimOrphanedRunningExecution } = require('../../src/services/ask/execution/askSessions.ts');

const HOUR = 3_600_000;
const execution = (over = {}) => ({ id: 'e1', userId: 'u1', status: 'RUNNING', updatedAt: new Date(Date.now() - 24 * HOUR), resultJson: null, ...over });

function fakeDb({ receipt = false, claimWins = true } = {}) {
  const saved = { askExecution: prisma.askExecution, askConfirmationReceipt: prisma.askConfirmationReceipt, askExecutionEvent: prisma.askExecutionEvent };
  const calls = { updates: [], events: [] }; let row = null;
  prisma.askConfirmationReceipt = { findFirst: async () => (receipt ? { id: 'r1' } : null) };
  prisma.askExecution = {
    updateMany: async (args) => { calls.updates.push(args); if (claimWins) row = { ...execution(), status: args.data.status, reasonCode: args.data.reasonCode, resultJson: args.data.resultJson }; return { count: claimWins ? 1 : 0 }; },
    findUniqueOrThrow: async () => row ?? execution(),
  };
  prisma.askExecutionEvent = { create: async (args) => { calls.events.push(args.data.eventType); } };
  return { calls, restore() { Object.assign(prisma, saved); } };
}

test('a finished execution is returned as stored: reload shows the same answer and nothing runs again', async () => {
  const db = fakeDb();
  try {
    for (const status of ['ANSWERED', 'FAILED_RETRYABLE', 'NEEDS_CONFIRMATION', 'CANCELLED', 'EXPIRED']) {
      const stored = execution({ status });
      assert.equal(await reclaimOrphanedRunningExecution(stored), stored, status);
    }
    assert.deepEqual(db.calls.updates, []); assert.deepEqual(db.calls.events, []);
  } finally { db.restore(); }
});

test('a recent RUNNING execution is returned as is: a reload while it works neither restarts nor fails it', async () => {
  const db = fakeDb();
  try {
    const live = execution({ updatedAt: new Date() });
    assert.equal(await reclaimOrphanedRunningExecution(live), live);
    assert.deepEqual(db.calls.updates, []);
  } finally { db.restore(); }
});

test('an orphaned RUNNING execution ends as a retryable failure that says nothing was done, with one audit event', async () => {
  const db = fakeDb();
  try {
    const result = await reclaimOrphanedRunningExecution(execution());
    assert.equal(result.status, 'FAILED_RETRYABLE'); assert.equal(result.reasonCode, 'ASK_EXECUTION_INTERRUPTED');
    assert.match(JSON.stringify(result.resultJson), /No action was performed/);
    assert.equal(db.calls.updates.length, 1);
    assert.deepEqual(db.calls.updates[0].where, { id: 'e1', userId: 'u1', status: 'RUNNING' }, 'the claim is conditional on still being RUNNING');
    assert.deepEqual(db.calls.events, ['RECLAIMED_ORPHANED_RUNNING']);
  } finally { db.restore(); }
});

test('an execution with a confirmation in flight is never reclaimed, so a write is not reported as not done or run again', async () => {
  const db = fakeDb({ receipt: true });
  try {
    const running = execution();
    assert.equal(await reclaimOrphanedRunningExecution(running), running);
    assert.deepEqual(db.calls.updates, []); assert.deepEqual(db.calls.events, []);
  } finally { db.restore(); }
});

test('two reloads racing to reclaim the same row produce one audit event', async () => {
  const db = fakeDb({ claimWins: false });
  try {
    await reclaimOrphanedRunningExecution(execution());
    assert.deepEqual(db.calls.events, [], 'the loser records nothing');
  } finally { db.restore(); }
});

test('(STATIC) a repeated clientRequestId returns the stored execution before any new row, event or operation is created', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  const lookup = src.indexOf('const duplicate = await prisma.askExecution.findUnique');
  const created = src.indexOf('prisma.askExecution.create(', lookup);
  const executed = src.indexOf('executeOperation({', lookup);
  const returnsStored = src.indexOf('return mapPersistedExecution(\n      current,', lookup);
  assert.ok(lookup > 0 && returnsStored > lookup && returnsStored < created && created < executed, 'the stored result is returned before creation and execution');
  // the concurrent-create loser reads the winner's row instead of executing
  assert.match(src, /const winner = await prisma\.askExecution\.findUnique[\s\S]{0,200}if \(!winner\) throw/);
});
