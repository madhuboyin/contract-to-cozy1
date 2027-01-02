const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Home Buyer review, step 1 (2027-01-01): buyer questions that went elsewhere, deadline filters that lost their list, and history without a home.
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { resolveAskFollowUpMessage } = require('../../src/services/ask/askFollowUpContext.ts');
const { prisma } = require('../../src/lib/prisma.ts');
const { askSessionHistoryWhere } = require('../../src/services/ask/askSessionHistoryPagination.ts');
const { AskSessionSearchRequestSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { getRecentAskSessions } = require('../../src/services/ask/execution/askSessions.ts');

const decide = (message, options = {}) => resolveAskRoutingCascade(message, { localRoutingEnabled: true, ...options });
const route = (message, options) => decide(message, options).operation?.operationId;

test('plain closing questions reach the answer that knows', () => {
  for (const [message, operation] of [
    ["What's blocking closing?", 'BUYER_DEADLINES'],
    ['Review my Closing Disclosure', 'BUYER_DISCLOSURE_FUNDS_READINESS'],
    ['What should I bring to closing?', 'BUYER_CLOSING_DAY_READINESS'],
    ['What should I inspect in the final walkthrough?', 'BUYER_WALKTHROUGH_READINESS'],
    // Recorded from the walkthrough itself, so it opens that.
    ['Record a walkthrough issue', 'BUYER_WALKTHROUGH_READINESS'],
    ["What's left before moving?", 'BUYER_MOVE_STATUS'],
    ['What will my first 90 days cost?', 'BUYER_COST_READINESS'],
  ]) assert.equal(route(message), operation, message);
});

test('words that name no purchase follow the home: closing when it is being bought, upkeep otherwise', () => {
  for (const [message, operation] of [
    ["What's overdue?", 'BUYER_DEADLINES'],
    ['What is due in the next seven days?', 'BUYER_DEADLINES'],
    ['What should I negotiate?', 'BUYER_NEGOTIATION_READINESS'],
    ['Which inspection findings need attention?', 'BUYER_INSPECTION_REVIEW'],
    ['What should I do next?', 'BUYER_PLAN_STATUS'],
  ]) {
    assert.equal(route(message, { underContract: true }), operation, message);
  }
  assert.notEqual(route("What's overdue?"), 'BUYER_DEADLINES');
  assert.equal(route("What's overdue?", { underContract: true, eligibleOperationIds: new Set(['MAINTENANCE_STATUS']) }) === 'BUYER_DEADLINES', false);
  assert.notEqual(route('Is the water heater overdue for service?', { underContract: true }), 'BUYER_DEADLINES');
});

test('"What can I afford?" is general guidance in buyer mode', () => {
  const decision = decide('What can I afford?', { buyerMode: true });
  assert.ok(decision.buyerGuidance);
});

test('a deadline chip, search or page stays on the deadlines it came from', async (t) => {
  const original = prisma.askExecution.findFirst;
  t.after(() => { prisma.askExecution.findFirst = original; });
  prisma.askExecution.findFirst = async () => ({ id: 'e1', operationId: 'BUYER_DEADLINES', message: 'What is due before closing?', status: 'ANSWERED', parametersJson: {}, resultJson: { blocks: [] }, createdAt: new Date() });
  const ask = (message, declaredSourceExecutionId) => resolveAskFollowUpMessage({ userId: 'u', sessionId: 's', propertyId: 'p', message, declaredSourceExecutionId });
  for (const message of ['Show all deadlines · urgency Overdue', 'Show all deadlines · urgency All · search survey']) {
    const resolved = await ask(message, 'e1');
    assert.equal(resolved.forcedOperationId, 'BUYER_DEADLINES', message);
    assert.ok(resolved.effectiveMessage.includes(message.split(' · ').slice(1).join(' · ')), resolved.effectiveMessage);
  }
});

test('the next page of a buyer list stays on that list; the same words typed are a new question', async (t) => {
  const original = prisma.askExecution.findFirst;
  t.after(() => { prisma.askExecution.findFirst = original; });
  const message = 'Update this Buyer Plan task. · results page 2';
  for (const operationId of ['BUYER_PLAN_STATUS', 'BUYER_MOVE_STATUS', 'BUYER_COST_READINESS', 'BUYER_TASK_UPDATE', 'BUYER_FINDING_DISPOSITION', 'PROPERTY_BRIEF']) {
    prisma.askExecution.findFirst = async () => ({ id: 'e1', operationId, message: 'x', status: 'ANSWERED', parametersJson: {}, resultJson: { blocks: [] }, createdAt: new Date() });
    const resolved = await resolveAskFollowUpMessage({ userId: 'u', sessionId: 's', propertyId: 'p', message, declaredSourceExecutionId: 'e1' });
    assert.equal(resolved.forcedOperationId, operationId === 'PROPERTY_BRIEF' ? null : operationId, operationId);
    if (resolved.forcedOperationId) assert.equal(resolved.effectiveMessage, message);
  }
});

test('history about no home asks only for conversations with no home, of this person', async (t) => {
  const where = askSessionHistoryWhere({ userId: 'u', propertyId: null, now: new Date(), retentionDays: 30 });
  assert.equal(where.userId, 'u');
  assert.equal(where.propertyId, null);
  assert.equal(where.executions.every.propertyId, null);
  assert.equal(AskSessionSearchRequestSchema.safeParse({ scope: 'NO_HOME', query: 'afford' }).success, true);
  assert.equal(AskSessionSearchRequestSchema.safeParse({ scope: 'NO_HOME', propertyId: 'p', query: 'afford' }).success, false);

  const original = { sessions: prisma.askSession.findMany, homes: prisma.property.findMany };
  t.after(() => { prisma.askSession.findMany = original.sessions; prisma.property.findMany = original.homes; });
  prisma.property.findMany = async () => assert.fail('no home is read');
  const seen = [];
  const row = (propertyId) => ({ id: `s-${propertyId}`, title: null, propertyId, pinnedAt: null, archivedAt: null, lastActiveAt: new Date(), _count: { executions: 1 }, executions: [{ id: 'e', message: 'What can I afford?', status: 'ANSWERED' }] });
  prisma.askSession.findMany = async (query) => { seen.push(query.where); return query.where.pinnedAt?.not === null ? [] : [row(null), row('someone-elses')]; };
  const page = await getRecentAskSessions('u', null, undefined, undefined, 'RECENT', true);
  assert.ok(seen.every((w) => w.userId === 'u' && w.propertyId === null));
  assert.deepEqual(page.items.map((i) => [i.sessionId, i.property]), [['s-null', null]]);
});
