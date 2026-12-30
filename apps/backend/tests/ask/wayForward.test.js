const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// No answer ends with nothing to do (FRD v1.647).
const { withWayForward, wayForwardKey } = require('../../src/services/ask/support/wayForward.ts');
const { isReceiptFollowUpAction } = require('../../src/services/ask/support/receiptFollowUps.ts');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { validateAskAnswerTrustPipeline } = require('../../src/services/ask/askAnswerTrustValidator.ts');

const gone = (over = {}) => ({
  status: 'NOT_APPLICABLE', reasonCode: 'HOME_DIGITAL_WILL_NOT_FOUND', suggestions: [],
  blocks: [{ type: 'SUMMARY', id: 'gone', title: 'That plan is no longer available', body: 'Nothing was changed.', tone: 'DEFAULT', actions: [] }], ...over,
});
const only = (result) => result.blocks[0].actions?.[0];

test('a request that could not be carried out gets one button to the list it belongs to', () => {
  const cases = [
    ['HOME_DIGITAL_WILL_CREATE', 'Show my home continuity plan'], ['PROJECT_TRACKER_COMMAND', 'Show my projects'],
    ['INVENTORY_ITEM_CORRECT', 'Show my home inventory'], ['RESERVE_FUND_COMMAND', 'Show my capital reserve plan'],
    ['HOME_EVENT_RADAR_TASK', 'Show my home event radar'], ['HOME_EVENT_CORRECT', 'Show my home timeline'],
    ['ROOM_PLANT_RECOMMENDATIONS', 'Show my plant care outlook'], ['ROOM_RENAME', 'Show my rooms'],
  ];
  for (const [operationId, label] of cases) assert.equal(only(withWayForward(gone(), operationId, 'Do it')).label, label, operationId);
});

test('every operation has a destination that is an exact, already trusted read question', () => {
  for (const operationId of Object.keys(ASK_OPERATION_DEFINITIONS)) {
    const action = only(withWayForward(gone(), operationId, 'Do it'));
    if (ASK_OPERATION_DEFINITIONS[operationId].family === 'UNSAFE_OR_RESTRICTED') assert.equal(action, undefined, operationId);
    else {
      assert.ok(isReceiptFollowUpAction(action), operationId);
      assert.notEqual(ASK_OPERATION_DEFINITIONS[action.operationId].family, 'COMMAND', operationId);
    }
  }
});

test('a refused question is not offered back', () => {
  assert.equal(wayForwardKey('REFINANCE_ANALYSIS', 'AUDIENCE_NOT_APPLICABLE', 'Refinance?'), 'CAPABILITIES');
  assert.equal(wayForwardKey('REFINANCE_ANALYSIS', 'REFINANCE_SCENARIO_NOT_FOUND', 'Show this scenario'), 'REFINANCE');
  assert.equal(wayForwardKey('REFINANCE_ANALYSIS', 'REFINANCE_SCENARIO_NOT_FOUND', 'should I refinance'), 'CAPABILITIES');
});

test('nothing is added when the answer finished, asks for something, already offers a step, or is an emergency', () => {
  const op = 'HOME_DIGITAL_WILL_CREATE';
  const block = gone().blocks[0];
  for (const result of [
    gone({ status: 'ANSWERED' }), gone({ captureRequests: [{}] }), gone({ confirmation: {} }), gone({ suggestedNextActions: [{}] }),
    gone({ blocks: [{ ...block, actions: [{ id: 'x' }] }] }), gone({ blocks: [block, { type: 'GROUPED_LIST', sections: [{ items: [{ actions: [{ id: 'x' }] }] }] }] }),
    gone({ blocks: [block, { type: 'BOUNDARY', severity: 'EMERGENCY' }] }),
  ]) assert.equal(withWayForward(result, op, 'Do it'), result);
});

test('the button survives the answer-trust check on a blocked command', () => {
  for (const status of ['BLOCKED', 'NOT_APPLICABLE']) {
    const result = withWayForward(gone({ status, reasonCode: 'ASK_PERMISSION_REQUIRED' }), 'PROJECT_TRACKER_COMMAND', 'Change it');
    const checked = validateAskAnswerTrustPipeline({ question: 'Change it', operationId: 'PROJECT_TRACKER_COMMAND', propertyId: 'p1', result, semanticEnabled: true });
    assert.equal(only(checked.result)?.label, 'Show my projects', JSON.stringify(checked.result.blocks));
  }
});
