const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');

test('the HOA and warranty steps on a cost answer are kept for someone who can change the home, and the HOA ones are not shown to a viewer', () => {
  const allowed = (id, operationId, target, householdRole) => isAskActionApplicable({
    action: { id, label: 'x', interactionType: 'MUTATE_RECORD', message: 'm', operationId: target, style: 'SECONDARY' }, operationId, propertyId: 'prop-1', householdRole, authoritativeSourceAvailable: true,
  });
  for (const id of ['hoa-association', 'hoa-none']) {
    assert.equal(allowed(id, 'OWNERSHIP_COSTS', 'HOA_COMPLIANCE_COMMAND', 'CONTRIBUTOR'), true, id);
    assert.equal(allowed(id, 'OWNERSHIP_COSTS', 'HOA_COMPLIANCE_COMMAND', 'VIEWER'), false, id);
  }
  assert.equal(allowed('savings-open-warranties', 'SAVINGS_OPPORTUNITIES', 'WARRANTY_LOOKUP', 'CONTRIBUTOR'), true);
});
