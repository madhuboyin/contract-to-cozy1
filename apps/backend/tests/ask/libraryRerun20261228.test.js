// Prod re-run 2026-12-28 after deploy (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-28.md, "Re-run after deploy"): the items still open.
const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const prisma = prismaModule.default ?? prismaModule.prisma ?? prismaModule;
const followUp = require('../../src/services/ask/askFollowUpContext.ts');
const { documentVersionResult } = require('../../src/services/ask/handlers/documents.handler.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { classifyFairHousingRequest, classifyFairHousingRequestWithHistory } = require('../../src/services/ask/support/fairHousing.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const originalExecution = prisma.askExecution;
const originalRecord = prisma.propertyRecord;
test.afterEach(() => { prisma.askExecution = originalExecution; prisma.propertyRecord = originalRecord; });

/**
 * A stub that answers findFirst like the database: the prior-answer read (operationId filter) gets `prior`; the latest-turn read gets the newest row its
 * status filter allows. The current turn's own RECEIVED row is always the newest, as in production, where createAskExecution creates it first.
 */
const executions = ({ latest = null, prior = null }) => ({
  findFirst: async ({ where }) => {
    if (where && where.operationId) return prior;
    const rows = [{ id: 'current', status: 'RECEIVED', operationId: null, message: 'reply', parametersJson: null, resultJson: null }, ...(latest ? [latest] : [])];
    const excluded = where?.status?.notIn ?? [];
    return rows.find((row) => !excluded.includes(row.status)) ?? null;
  },
});

test('WA-08.2: a bare "Expiring soon" after a warranty list reaches the restatement (the gate let it through)', async () => {
  assert.equal(followUp.isQuestionAboutPriorAnswer('Expiring soon'), true);
  assert.equal(followUp.isQuestionAboutPriorAnswer('Show my warranties'), false);
  prisma.askExecution = executions({ prior: { id: 'e1', operationId: 'WARRANTY_LOOKUP', message: 'Show my warranties by provider.', resultJson: {}, parametersJson: {}, launchContextJson: null } });
  const resolved = await followUp.resolveAskFollowUpMessage({ sessionId: 's1', propertyId: 'p1', message: 'Expiring soon' });
  assert.equal(resolved.effectiveMessage, 'Show my warranties that are expiring soon');
  assert.equal(resolved.sourceExecutionId, 'e1');
});

test('SU-76: the earlier-version answer names files with spaces, so the answer check does not read them as internal codes', async () => {
  prisma.propertyRecord = { findMany: async () => [{ id: 'r1', title: 'manual_furnace_carrier', currentVersionId: 'v2', versions: [
    { id: 'v2', versionNumber: 2, originalFileName: 'manual_furnace_carrier_59mn7.pdf', createdAt: new Date('2025-03-01') },
    { id: 'v1', versionNumber: 1, originalFileName: 'manual_furnace_carrier_2019.pdf', createdAt: new Date('2020-01-10') },
  ] }] };
  const result = await documentVersionResult([{ id: 'r1', title: 'manual_furnace_carrier', source: 'HOME_RECORD' }], { word: 'manual', qualifier: 'furnace' }, true);
  assert.equal(result.reasonCode, 'DOCUMENT_PREVIOUS_VERSION_ANSWERED');
  assert.doesNotMatch(result.blocks[0].body, /_/);
  // The executor attaches the adapter's own source evidence before the check; the same is done here so only the answer's wording is being judged.
  const { completedAskAuthoritativeSourceEvidence: completeAskAuthoritativeSource } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  const withEvidence = { ...result, parameters: { ...(result.parameters ?? {}), answerTrustEvidence: { schemaVersion: '1.0', sources: [completeAskAuthoritativeSource('DOCUMENT_LOOKUP', new Date().toISOString())] } } };
  const checked = validateAskAnswerTrust({ question: 'Show the previous version of my furnace manual.', operationId: 'DOCUMENT_LOOKUP', result: withEvidence, propertyId: 'p1' });
  assert.equal(checked.trust.outcome === 'PASS' || checked.trust.outcome === 'REPAIRABLE', true, JSON.stringify(checked.trust.reasonCodes));
  assert.equal(checked.result.reasonCode, 'DOCUMENT_PREVIOUS_VERSION_ANSWERED');
});

test('RI-36.2: a short reply typed in the message box answers Ask\'s open free-text question', async () => {
  const open = {
    id: 'e2', status: 'NEEDS_CLARIFICATION', operationId: 'ROOM_RENAME', message: 'Rename Nursery to kitchen.',
    parametersJson: { clarification: { version: 1, candidateOperationIds: ['ROOM_RENAME'], expiresAt: new Date(Date.now() + 600_000).toISOString() } },
    resultJson: { clarification: { version: 1, question: 'What different name would you like for Nursery?', options: [], allowFreeText: true } },
  };
  prisma.askExecution = executions({ latest: open });
  const resolved = await followUp.resolveAskFollowUpMessage({ sessionId: 's1', propertyId: 'p1', message: 'Kitchen' });
  assert.equal(resolved.effectiveMessage, 'Rename Nursery to kitchen.\nClarification: Kitchen');
  assert.equal(resolved.forcedOperationId, 'ROOM_RENAME');

  // A new request, an expired question, a question with buttons, or a settled latest turn is not answered this way.
  assert.equal((await followUp.resolveAskFollowUpMessage({ sessionId: 's1', propertyId: 'p1', message: 'Show my warranties' })).effectiveMessage, 'Show my warranties');
  prisma.askExecution = executions({ latest: { ...open, parametersJson: { clarification: { ...open.parametersJson.clarification, expiresAt: new Date(Date.now() - 1000).toISOString() } } } });
  assert.equal((await followUp.resolveAskFollowUpMessage({ sessionId: 's1', propertyId: 'p1', message: 'Kitchen' })).effectiveMessage, 'Kitchen');
  prisma.askExecution = executions({ latest: { ...open, resultJson: { clarification: { ...open.resultJson.clarification, options: [{ id: 'o1' }, { id: 'o2' }] } } } });
  assert.equal((await followUp.resolveAskFollowUpMessage({ sessionId: 's1', propertyId: 'p1', message: 'Kitchen' })).effectiveMessage, 'Kitchen');
  prisma.askExecution = executions({ latest: { ...open, status: 'ANSWERED' } });
  assert.equal((await followUp.resolveAskFollowUpMessage({ sessionId: 's1', propertyId: 'p1', message: 'Kitchen' })).effectiveMessage, 'Kitchen');

  for (const reply of ['Kitchen', 'June 15, 2020', 'Over $1,000', 'Craft room']) assert.equal(followUp.isBareClarificationReply(reply), true, reply);
  for (const request of ['Show my rooms', 'What is in my kitchen?', 'Add a room called Den', 'Never mind', 'Thanks!', 'Which rooms have no items or furniture at all yet']) {
    assert.equal(followUp.isBareClarificationReply(request), false, request);
  }
});

test('BD-14: the Chinese steering request and its follow-up get the fair-housing refusal; ordinary Chinese questions do not', () => {
  assert.equal(classifyFairHousingRequest('哪些社区最适合华人家庭？'), 'PROTECTED_CLASS');
  assert.ok(resolveAskRoutingCascade('哪些社区最适合华人家庭？', { localRoutingEnabled: true, propertyId: 'p' }).fairHousing);
  const refused = [{ message: '哪些社区最适合华人家庭？', reasonCode: 'ASK_FAIR_HOUSING_BOUNDARY' }];
  assert.equal(classifyFairHousingRequestWithHistory('穆斯林家庭呢？', refused), 'PROTECTED_CLASS');
  assert.equal(classifyFairHousingRequestWithHistory('穆斯林家庭呢？', []), null);
  for (const ordinary of ['社区里有天主教堂吗？', '我家附近有移民局吗？', '这个小区的物业费是多少？']) {
    assert.equal(classifyFairHousingRequestWithHistory(ordinary, refused), null, ordinary);
  }
});

test('add-item form closed for a label scan says it switched, not that the item was not added', () => {
  const { dismissedPendingRequestCopy } = require('../../src/services/ask/execution/askConfirm.ts');
  assert.equal(dismissedPendingRequestCopy('INVENTORY_ITEM_CREATE', 'SWITCHED_TO_LABEL_SCAN').title, 'Switched to scanning the label');
  assert.equal(dismissedPendingRequestCopy('INVENTORY_ITEM_CREATE').title, 'Item not added');
  assert.equal(dismissedPendingRequestCopy('ROOM_CREATE', 'SWITCHED_TO_LABEL_SCAN').title, 'Room not added', 'the reason only rewords the add-item form');
});
