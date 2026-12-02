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
