const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { discloseActionEffects } = require('../../src/services/ask/support/actionEffectDisclosure.ts');
const { finalizeSuggestedNextActionsWithReport } = require('../../src/services/ask/suggestedActions/finalizeSuggestedNextActions.ts');

const action = (id, interactionType, label = 'Continue') => ({ id, label, interactionType, message: 'Do it', operationId: 'PROPERTY_SUMMARY', style: 'SECONDARY' });
const result = (actions) => ({ status: 'ANSWERED', reasonCode: 'READY', blocks: [{ type: 'SUMMARY', id: 's', title: 'Done', body: 'Complete answer.', tone: 'DEFAULT', actions }], suggestions: [] });

test('ANS-009 visibly distinguishes reads, review starts, creates, updates, removals, file intake and navigation', () => {
  const governed = discloseActionEffects(result([
    action('review', 'CONVERSATION_CONTINUE'), action('start', 'START_WORKFLOW'), action('add-item', 'MUTATE_RECORD'),
    action('edit-item', 'MUTATE_RECORD'), action('remove-item', 'MUTATE_RECORD'), action('file', 'OPEN_FILE_INTAKE'), action('go', 'NAVIGATE'),
  ]));
  const labels = governed.blocks[0].actions.map((entry) => entry.label).join('\n');
  for (const phrase of ['reads current records', 'no record change yet', 'creates a home record', 'updates a home record', 'removes a home record', 'no home-record change', 'opens a view']) assert.match(labels, new RegExp(phrase));
});

test('effect disclosure reaches nested item actions and is idempotent', () => {
  const nested = { ...result([]), blocks: [{ type: 'GROUPED_LIST', id: 'g', title: 'Rows', sections: [{ id: 'x', title: 'X', count: 1, items: [{ id: 'i', title: 'Item', meta: [], actions: [action('edit-item', 'MUTATE_RECORD')] }] }], actions: [] }] };
  const once = discloseActionEffects(nested);
  assert.match(once.blocks[0].sections[0].items[0].actions[0].label, /updates a home record/);
  assert.deepEqual(discloseActionEffects(once), once);
});

test('a complete answer with no nominated action stays action-free rather than manufacturing a next step', async () => {
  const finalized = await finalizeSuggestedNextActionsWithReport({ result: result([]), executionId: 'e', userId: 'u', sessionId: 's', propertyId: null, operationId: 'PROPERTY_SUMMARY', message: 'summary' }, { producers: [], nowMs: (() => { let n = 0; return () => ++n; })() });
  assert.deepEqual(finalized.result.suggestedNextActions, []);
  assert.deepEqual(finalized.result.blocks[0].actions, []);
});

test('suggestion chips keep their plain label; in-answer actions still carry the effect', () => {
  const governed = discloseActionEffects({ ...result([action('review', 'CONVERSATION_CONTINUE')]), suggestedNextActions: [action('chip', 'CONVERSATION_CONTINUE', 'Review the status board')] });
  assert.equal(governed.suggestedNextActions[0].label, 'Review the status board');
  assert.match(governed.blocks[0].actions[0].label, /reads current records/);
});
