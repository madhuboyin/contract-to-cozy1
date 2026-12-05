// BICC-1D.n / GATE-008 / EVAL-010 for HOUSEHOLD_INVITATION. The invitation
// record and its email enqueue path remain unreachable until an owner confirms.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');

const prismaModule = require('../../src/lib/prisma.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const executeOperation = require('../../src/services/ask/execution/executeOperation.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { householdService } = require('../../src/services/ask/handlers/homeRecordWrites.handler.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const corpus = require('../fixtures/writeFamilies/householdInvitationCorpus.js');

const OP = 'HOUSEHOLD_INVITATION';
const saved = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess, send: householdService.sendInvite, reconcile: executeOperation.reconcileAskExecutionSideEffects };
let role; let members; let invites; let effects;

test.beforeEach(() => {
  role = 'OWNER'; members = []; invites = []; effects = [];
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
  prismaModule.prisma = new Proxy({}, { get(_target, model) {
    if (model === 'then') return undefined;
    if (model === 'householdMember') return { findMany: async () => members };
    if (model === 'householdInvite') return { findMany: async () => invites };
    if (model === 'property') return { findUnique: async () => ({ id: 'p1', address: '1 Main St', city: 'Albany', state: 'NY' }) };
    throw new Error(`Unexpected prisma.${String(model)} access`);
  } });
  householdService.sendInvite = async (propertyId, userId, input, options) => {
    const existing = effects.find((row) => row.executionId === options.sourceAskExecutionId);
    if (existing) return existing.invite;
    const invite = { id: `invite-${effects.length + 1}`, inviteeEmail: input.email.toLowerCase(), role: input.role, expiresAt: new Date('2027-01-01T00:00:00.000Z') };
    effects.push({ propertyId, userId, input, executionId: options.sourceAskExecutionId, invite });
    return invite;
  };
  executeOperation.reconcileAskExecutionSideEffects = async () => ({ attemptedAndFailed: false, refreshedExecutions: [] });
});

test.afterEach(() => {
  prismaModule.prisma = saved.prisma; propertyAccess.resolvePropertyAccess = saved.access;
  householdService.sendInvite = saved.send; executeOperation.reconcileAskExecutionSideEffects = saved.reconcile;
});

const preview = (message) => capabilityInvoke(OP, { userId: 'u1', propertyId: 'p1', message }, { propertyAccess: { role } });
const confirm = (parameters, over = {}) => confirmCapabilityInvoke(OP, {
  userId: 'u1', execution: { id: over.executionId ?? 'exec-1', propertyId: 'p1', createdAt: new Date() },
  access: { role: over.role ?? role }, parameters, command: getAskDomainCommandByOperation(OP),
});

test('GATE-008: clear requests review the exact recipient and role; incomplete requests capture context; no effect occurs before confirmation', async () => {
  for (const [message, email, inviteRole] of corpus.CLEAR) {
    const result = await preview(message);
    assert.equal(result.status, 'NEEDS_CONFIRMATION', message);
    assert.equal(result.parameters.inviteEmail, email, message);
    assert.equal(result.parameters.inviteRole, inviteRole, message);
    assert.equal(effects.length, 0, message);
  }
  for (const message of corpus.AMBIGUOUS) {
    const result = await preview(message);
    assert.equal(result.status, 'NEEDS_CONTEXT', message);
    assert.equal(result.confirmation, undefined, message);
    assert.equal(effects.length, 0, message);
  }
});

test('GATE-008: at least 90% of clear requests route to the family and no adjacent negative is claimed', () => {
  const hits = corpus.CLEAR.filter(([message]) => resolveAskRoutingCascade(message, { propertyId: 'p1' }).operation.operationId === OP);
  assert.ok(hits.length / corpus.CLEAR.length >= 0.9, `${hits.length}/${corpus.CLEAR.length}`);
  assert.deepEqual(corpus.NEGATIVE.filter((message) => resolveAskRoutingCascade(message, { propertyId: 'p1' }).operation.operationId === OP), []);
});

test('EVAL-010: confirmation reaches the canonical invitation/email path once with the reviewed home, recipient and role; replay has no duplicate effect', async () => {
  const card = await preview(corpus.CLEAR[0][0]);
  await confirm(card.parameters);
  await confirm(card.parameters);
  assert.equal(effects.length, 1);
  assert.deepEqual({ propertyId: effects[0].propertyId, userId: effects[0].userId, input: effects[0].input, executionId: effects[0].executionId }, {
    propertyId: 'p1', userId: 'u1', input: { email: 'alex@example.com', role: 'VIEWER' }, executionId: 'exec-1',
  });
});

test('EVAL-010: viewer/contributor, stale household context, and tampered fields never reach the invitation/email path', async () => {
  const card = await preview(corpus.CLEAR[2][0]);
  for (const deniedRole of ['VIEWER', 'CONTRIBUTOR']) {
    await assert.rejects(() => confirm(card.parameters, { role: deniedRole }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
  }
  invites.push({ id: 'changed', role: 'VIEWER', status: 'PENDING', createdAt: new Date(), acceptedAt: null, revokedAt: null, expiresAt: new Date('2027-01-01') });
  await assert.rejects(() => confirm(card.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  invites = [];
  await assert.rejects(() => confirm({ ...card.parameters, inviteEmail: 'not-an-email' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  await assert.rejects(() => confirm({ ...card.parameters, inviteRole: 'OWNER' }), (error) => error.code === 'ASK_CONFIRMATION_NOT_ACTIVE');
  assert.equal(effects.length, 0);
});
