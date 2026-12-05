// BICC-INV-003/007/008: current authorization and property identity govern every restore/replay boundary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register/transpile-only');

const { prisma } = require('../../src/lib/prisma.ts');
const { getAskSessionLifecycleMode } = require('../../src/services/ask/execution/askSessions.ts');

test('access loss suppresses lifecycle mode for a property-scoped stored session', async () => {
  const saved = { askSession: prisma.askSession, property: prisma.property, householdMember: prisma.householdMember };
  prisma.askSession = { findFirst: async () => ({ lifecycleMode: 'PROSPECTIVE_BUYER', propertyId: 'property-1' }) };
  prisma.property = { findFirst: async () => null };
  prisma.householdMember = { findUnique: async () => null };
  try {
    assert.equal(await getAskSessionLifecycleMode('revoked-user', 'session-1'), null);
  } finally { Object.assign(prisma, saved); }
});

test('an owner-scoped buyer session without a canonical property retains its lifecycle mode', async () => {
  const saved = prisma.askSession;
  prisma.askSession = { findFirst: async () => ({ lifecycleMode: 'PROSPECTIVE_BUYER', propertyId: null }) };
  try { assert.equal(await getAskSessionLifecycleMode('user-1', 'session-1'), 'PROSPECTIVE_BUYER'); }
  finally { prisma.askSession = saved; }
});

test('every stored-result entry point rechecks current property access and composite source authorization', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askSessions.ts'), 'utf8');
  const body = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  assert.match(body('export async function getAskSession(', '/** Null when'), /resolvePropertyAccess[\s\S]*gateComposedExecution/);
  assert.match(body('export async function getAskExecution(', 'export const INTERACTIVE_ASK_STATUSES'), /ensurePropertyAccess[\s\S]*gateComposedExecution/);
  assert.match(body('export async function continueAskExecution(', 'export async function getConciergeHome'), /ensurePropertyAccess/);
  assert.match(source, /replayComposite\(execution, await buildAuthorizationView\(userId, execution\.propertyId\)\)/);
});

test('property-scoped history cannot silently retarget stored executions to the currently selected home', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askSessions.ts'), 'utf8');
  assert.match(source, /execution\.propertyId \? labels\.get\(execution\.propertyId\)/, 'each result label is derived from its stored property identity');
  assert.doesNotMatch(source, /mapPersistedExecution\(execution,\s*selectedProperty\)/, 'the request filter is never substituted as result identity');
});

test('confirmation replay reauthorizes before any session touch or completed-result return', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  const start = source.indexOf('export async function confirmAskExecution(');
  const end = source.indexOf('export async function editAskConfirmation(', start);
  const body = source.slice(start, end);
  const access = body.indexOf('ensurePropertyAccess(userId, execution.propertyId)');
  const sessionTouch = body.indexOf('prisma.askSession.update');
  const receiptRead = body.indexOf('prisma.askConfirmationReceipt.findUnique');
  const completedReplay = body.indexOf("previous.status === 'COMPLETED'");
  assert.ok(access > 0, 'confirmation has a current-access check');
  assert.ok(access < sessionTouch, 'access is checked before mutating session activity');
  assert.ok(access < receiptRead, 'access is checked before inspecting confirmation replay state');
  assert.ok(access < completedReplay, 'access is checked before a completed result can be redelivered');
});

test('all interactive stored-execution boundaries use the persisted property identity', () => {
  const confirmSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  const sessionsSource = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/askSessions.ts'), 'utf8');
  const functionBody = (source, start, next) => {
    const from = source.indexOf(start);
    const to = next ? source.indexOf(next, from + start.length) : source.length;
    assert.ok(from >= 0 && to > from, `expected source range ${start}`);
    return source.slice(from, to);
  };

  for (const [name, body] of [
    ['confirm', functionBody(confirmSource, 'export async function confirmAskExecution(', 'export async function editAskConfirmation(')],
    ['edit', functionBody(confirmSource, 'export async function editAskConfirmation(', 'async function governedCancelResult(')],
    ['cancel', functionBody(confirmSource, 'export async function cancelAskExecution(', null)],
    ['get', functionBody(sessionsSource, 'export async function getAskExecution(', 'export const INTERACTIVE_ASK_STATUSES')],
    ['continue', functionBody(sessionsSource, 'export async function continueAskExecution(', null)],
  ]) {
    assert.match(body, /ensurePropertyAccess\(userId, execution\.propertyId\)/, `${name} rechecks access to the execution's stored property`);
    assert.doesNotMatch(body, /ensurePropertyAccess\(userId, input\.propertyId\)/, `${name} never substitutes client-selected property identity`);
  }
});
