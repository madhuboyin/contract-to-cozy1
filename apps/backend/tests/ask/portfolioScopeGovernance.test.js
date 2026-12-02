const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register');

const { propertyScopeForAskRouting, resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

const route = (message, propertyId = 'property-selected') => resolveAskRoutingCascade(message, {
  localRoutingEnabled: true,
  classifierEnabled: true,
  embeddingRetrievalEnabled: true,
  propertyId,
});

// BICC-PORT-001: ordinary Ask turns stay on the selected property. BICC-PORT-002:
// a portfolio request is a property-free boundary, not a read against the selected home.
test('single-property routing retains the selected property while portfolio boundaries discard it', () => {
  const selectedProperty = 'property-selected';
  const ordinary = route('What maintenance is due?', selectedProperty);
  assert.notEqual(ordinary.stage, 'SAFETY');
  assert.equal(propertyScopeForAskRouting(ordinary, selectedProperty), selectedProperty);

  const portfolio = route('Which of my homes has overdue maintenance?', selectedProperty);
  assert.equal(portfolio.stage, 'SAFETY');
  assert.equal(portfolio.operation.operationId, 'OUT_OF_SCOPE_BOUNDARY');
  assert.equal(propertyScopeForAskRouting(portfolio, selectedProperty), null);
});

test('execution authorizes and persists the routed property before passing it to every execution facet', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  const scoped = source.indexOf('const executionPropertyId = propertyScopeForAskRouting(safetyFirstDecision, input.propertyId)');
  const authorized = source.indexOf('await ensurePropertyAccess(userId, executionPropertyId)', scoped);
  const session = source.indexOf('propertyId: executionPropertyId ?? null', authorized);
  const operation = source.indexOf('propertyId: executionPropertyId, operation,', session);
  assert.ok(scoped >= 0, 'routing must derive one authoritative property scope');
  assert.ok(authorized > scoped, 'the routed property must be authorized before use');
  assert.ok(session > authorized, 'the authorized property must be persisted on the session/execution');
  assert.ok(operation > session, 'the same property must reach operation execution');
});

test('composed child facets inherit the parent property and are gated by the property authorization view', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/composition/runComposedTurn.ts'), 'utf8');
  const createChild = source.indexOf('input.createChild(input.userId');
  const childProperty = source.indexOf('propertyId: input.propertyId', createChild);
  const authorizationGate = source.indexOf('applyAuthorizationGate(composite, await input.loadAuthorizationView())');
  assert.ok(createChild >= 0 && childProperty > createChild, 'every child request must inherit the parent property');
  assert.ok(authorizationGate > childProperty, 'the assembled facets must pass the current authorization view');
});
