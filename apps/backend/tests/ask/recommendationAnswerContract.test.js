const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { deriveAnswerMode } = require('../../src/services/ask/support/answerModes.ts');
const { RECOMMENDATION_OPERATION_IDS, enforceRecommendationAnswerContract } = require('../../src/services/ask/support/recommendationAnswerContract.ts');
const { finalizeSuggestedNextActionsWithReport } = require('../../src/services/ask/suggestedActions/finalizeSuggestedNextActions.ts');

const base = () => ({ status: 'ANSWERED', reasonCode: 'READY', blocks: [
  { type: 'SUMMARY', id: 's', title: 'Recommendation', body: 'Consider repair.', tone: 'DEFAULT', actions: [] },
  { type: 'ASSUMPTIONS', id: 'a', title: 'Assumptions', items: ['The recorded condition is current'] },
  { type: 'EVIDENCE', id: 'e', title: 'Sources', items: [{ label: 'Furnace record', source: 'Home inventory', observedAt: '2026-11-01T00:00:00.000Z' }] },
], suggestions: [] });

test('ANS-011 registry is exactly the decision-analysis operations that derive RECOMMENDATION', () => {
  const derived = Object.values(ASK_OPERATION_DEFINITIONS).filter((definition) => deriveAnswerMode({ status: 'ANSWERED', operationId: definition.operationId, hasProperty: true }) === 'RECOMMENDATION').map((definition) => definition.operationId).sort();
  assert.deepEqual([...RECOMMENDATION_OPERATION_IDS].sort(), derived);
});

test('recommendations disclose actual evidence, assumptions, uncertainty, tradeoffs and professional boundaries', () => {
  const governed = enforceRecommendationAnswerContract(base(), 'REPLACEMENT_GUIDANCE');
  const disclosure = governed.blocks.at(-1);
  assert.match(disclosure.body, /Furnace record \(Home inventory\); all as of Nov 1, 2026/);
  assert.match(disclosure.body, /recorded condition is current/);
  assert.match(disclosure.body, /uncertainty and tradeoffs/i);
  assert.match(disclosure.body, /qualified inspector.*professional/i);
});

test('evidence drops internal ids and says a shared date once', () => {
  const input = base();
  input.blocks[2].items = ['Break-Even', 'Property latest appraisal', 'Ownership-cost snapshot: cmxdu2bc102r1xzxw07sp4irr', 'Ownership-cost forecast: b051304a39387f16880f656b017d3257ec'].map((label) => ({ label, source: 'Break-Even', observedAt: '2026-12-08T03:27:21.371Z' }));
  const body = enforceRecommendationAnswerContract(input, 'BREAK_EVEN_ANALYSIS').blocks.at(-1).body;
  assert.doesNotMatch(body, /cmxdu2|b051304|T03:27/);
  assert.equal((body.match(/Dec 8, 2026/g) || []).length, 1);
});

test('missing structured evidence or assumptions is disclosed, never fabricated', () => {
  const governed = enforceRecommendationAnswerContract({ ...base(), blocks: [base().blocks[0]] }, 'BREAK_EVEN_ANALYSIS');
  const body = governed.blocks.at(-1).body;
  assert.match(body, /no separate evidence citation was supplied/);
  assert.match(body, /no additional structured assumptions were supplied/);
});

test('the contract is idempotent, leaves other modes alone, and runs in the persistence finalizer', async () => {
  const once = enforceRecommendationAnswerContract(base(), 'REPLACEMENT_GUIDANCE');
  assert.equal(enforceRecommendationAnswerContract(once, 'REPLACEMENT_GUIDANCE'), once);
  const other = base(); assert.equal(enforceRecommendationAnswerContract(other, 'INVENTORY_LOOKUP'), other);
  const finalized = await finalizeSuggestedNextActionsWithReport({ result: base(), executionId: 'e', userId: 'u', sessionId: 's', propertyId: null, operationId: 'REPLACEMENT_GUIDANCE', message: 'repair?' }, { producers: [], nowMs: (() => { let n = 0; return () => ++n; })() });
  assert.ok(finalized.result.blocks.some((block) => block.id === 'recommendation-disclosure'));
});

test('the recommendation disclosure is one point per line, so the card shows a list and not a paragraph', () => {
  const governed = enforceRecommendationAnswerContract({ status: 'ANSWERED', reasonCode: 'READY', blocks: [{ type: 'SUMMARY', id: 's', title: 'Recommendation', body: 'Consider repair.', tone: 'DEFAULT', actions: [] }], suggestions: [] }, 'REPLACEMENT_GUIDANCE');
  const lines = governed.blocks.at(-1).body.split('\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^Evidence used: /);
  assert.match(lines[1], /^Assumptions: /);
  assert.match(lines[4], /^Use a qualified inspector/);
});
