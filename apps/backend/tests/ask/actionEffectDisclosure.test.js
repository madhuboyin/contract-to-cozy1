const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { finalizeSuggestedNextActionsWithReport } = require('../../src/services/ask/suggestedActions/finalizeSuggestedNextActions.ts');

// Owner direction 2026-12-07: button labels read as authored ("Review checklist", "Dismiss"), with no effect suffix such as
// "· reads current records" or "· updates a home record after confirmation". Writes still stop at their own confirmation card.
const action = (id, interactionType, label) => ({ id, label, interactionType, message: 'Do it', operationId: 'PROPERTY_SUMMARY', style: 'SECONDARY' });
const result = (actions) => ({ status: 'ANSWERED', reasonCode: 'READY', blocks: [{ type: 'SUMMARY', id: 's', title: 'Done', body: 'Complete answer.', tone: 'DEFAULT', actions }], suggestions: [] });

test('action labels are not given an effect suffix', async () => {
  const finalized = await finalizeSuggestedNextActionsWithReport({ result: result([action('review', 'CONVERSATION_CONTINUE', 'Review checklist'), action('dismiss', 'MUTATE_RECORD', 'Dismiss')]), executionId: 'e', userId: 'u', sessionId: 's', propertyId: null, operationId: 'PROPERTY_SUMMARY', message: 'summarize my home' });
  assert.deepEqual(finalized.result.blocks[0].actions.map((entry) => entry.label), ['Review checklist', 'Dismiss']);
});
