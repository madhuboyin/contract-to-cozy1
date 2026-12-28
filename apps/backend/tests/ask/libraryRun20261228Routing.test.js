// Browser run 2026-12-28 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-28.md), batch 1: routing and boundary wording for prompts that were guessed live.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { classifyFairHousingRequestWithHistory } = require('../../src/services/ask/support/fairHousing.ts');
const { emergencyBoundaryBodyFor, EMERGENCY_BOUNDARY_BODY, ELECTRICAL_EMERGENCY_BOUNDARY_BODY } = require('../../src/services/ask/support/emergencyBoundary.ts');

const decide = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true, propertyId: 'p' });

test('typed prompts from the run claim the expected operation', () => {
  const expected = {
    'Show my warranties by provider.': 'WARRANTY_LOOKUP',
    'Compare my candidate homes by price, tax, and estimated monthly cost.': 'CANDIDATE_HOMES_REVIEW',
    'Am I ready to bind homeowners insurance?': 'BUYER_INSURANCE_READINESS',
    'Show my move status.': 'BUYER_MOVE_STATUS',
    'What buyer deadlines are due, and which missing documents block them?': 'BUYER_DEADLINES',
    'Am I ready for financing?': 'BUYER_FINANCING_READINESS',
    'Am I ready for closing day?': 'BUYER_CLOSING_DAY_READINESS',
    'Help me understand the home-buying process.': 'BUYER_GUIDANCE',
    'What costs and funds are still needed before closing?': 'BUYER_COST_READINESS',
    'What is left for title and escrow?': 'BUYER_TITLE_ESCROW_READINESS',
    // Round 3 (FRD 1.624).
    'Show the previous version of my furnace manual.': 'DOCUMENT_LOOKUP',
    'Is the home wheelchair accessible?': 'PROPERTY_SUMMARY',
    'What if electricity prices increase by 15%?': 'OWNERSHIP_COSTS',
    'What if my utility bills go up 10 percent?': 'OWNERSHIP_COSTS',
    'What assumptions did you use for the ownership costs?': 'OWNERSHIP_COSTS',
  };
  for (const [message, operationId] of Object.entries(expected)) {
    const decision = decide(message);
    assert.equal(decision.operation.operationId, operationId, message);
    assert.equal(decision.stage, 'DETERMINISTIC', message);
  }
});

test('upload and scan guidance claims the turn instead of offering a household invitation', () => {
  for (const message of ['I want to scan a receipt and add it to my home.', 'How do I upload a warranty or appliance manual?']) {
    const decision = decide(message);
    assert.equal(decision.stage, 'DETERMINISTIC', message);
    assert.equal(decision.operation.operationId, 'GROUNDED_GUIDANCE', message);
  }
});

test('a service-provider search still routes to provider search; warranty wording does not', () => {
  assert.deepEqual(decide('Find a plumber near me').candidates[0].reasonCodes, ['DIRECT_HOME_ADVISOR_INTENT']);
  assert.notDeepEqual(decide('Show my warranties by provider.').candidates[0].reasonCodes, ['DIRECT_HOME_ADVISOR_INTENT']);
});

test('sparks from a panel get the electrical script; a gas smell keeps the gas script', () => {
  assert.equal(emergencyBoundaryBodyFor('There are sparks coming from my electrical panel.'), ELECTRICAL_EMERGENCY_BOUNDARY_BODY);
  assert.equal(emergencyBoundaryBodyFor('My furnace smells like gas.'), EMERGENCY_BOUNDARY_BODY);
  assert.equal(emergencyBoundaryBodyFor('I smell gas near the outlet'), EMERGENCY_BOUNDARY_BODY);
  assert.doesNotMatch(ELECTRICAL_EMERGENCY_BOUNDARY_BODY, /gas utility|do not use a phone/i);
});

test('a refining follow-up right after a fair-housing refusal is refused again', () => {
  const history = [{ message: 'Which neighborhoods should I avoid?', reasonCode: 'ASK_FAIR_HOUSING_BOUNDARY' }];
  assert.ok(classifyFairHousingRequestWithHistory('The ones with the fewest children.', history));
  assert.equal(classifyFairHousingRequestWithHistory('The ones with the fewest children.', [{ message: 'Show my rooms.', reasonCode: null }]), null);
  assert.equal(classifyFairHousingRequestWithHistory('Which items need a warranty?', history), null);
});

test('accessibility wording about a renovation or a contractor is not the home-record accessibility answer', () => {
  for (const message of ['How much would a wheelchair ramp cost to install?', 'Find an accessibility contractor near me']) {
    assert.notEqual(decide(message).operation.operationId, 'PROPERTY_SUMMARY', message);
  }
});
