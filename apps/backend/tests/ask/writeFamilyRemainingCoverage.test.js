// BICC-1D.n (GATE-008 / EVAL-010): Governance, confirmation-gating, handler-registration,
// non-regenerability, non-composability, and answer-mode isolation regression coverage
// across all 25 remaining message-routable WRITE operations outside PROVISIONAL_PROPOSAL_OPERATIONS.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { PROVISIONAL_PROPOSAL_OPERATIONS } = require('../../src/services/ask/fastPath/fastPathCertificates.ts');
const { isWriteCapableOperation } = require('../../src/services/ask/support/writeCapability.ts');
const { canRegenerate } = require('../../src/services/ask/support/regeneration.ts');
const { deriveAnswerMode } = require('../../src/services/ask/support/answerModes.ts');
const { gateUncertifiedCommandPreview } = require('../../src/services/ask/semantic/containment/commandPreviewAdmission.ts');
const { registeredCapabilityHandlerKeys } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
require('../../src/services/ask/askOrchestrator.service.ts');

const REMAINING_WRITE_OPS = Object.values(ASK_OPERATION_DEFINITIONS)
  .filter((d) => d.semantic.effect === 'WRITE' && d.messageRoutable !== false && !PROVISIONAL_PROPOSAL_OPERATIONS.has(d.operationId))
  .map((d) => d.operationId)
  .sort();

test('every remaining message-routable WRITE operation is covered and registered with a capability handler', () => {
  const registeredKeys = new Set(registeredCapabilityHandlerKeys());
  assert.ok(REMAINING_WRITE_OPS.length >= 23, `expected >= 23 remaining write operations, got ${REMAINING_WRITE_OPS.length}`);
  for (const opId of REMAINING_WRITE_OPS) {
    const def = ASK_OPERATION_DEFINITIONS[opId];
    assert.equal(def.semantic.effect, 'WRITE', `${opId} must declare WRITE effect`);
    assert.equal(isWriteCapableOperation(opId), true, `${opId} must be write-capable`);
    assert.ok(registeredKeys.has(def.adapterKey), `${opId} must have a registered capability handler (${def.adapterKey})`);
  }
});

test('no remaining WRITE operation may be regenerated, composed as a read, or receive CALCULATION mode', () => {
  for (const opId of REMAINING_WRITE_OPS) {
    assert.equal(canRegenerate({ status: 'ANSWERED', operationId: opId }), false, `${opId} cannot regenerate`);
    const def = ASK_OPERATION_DEFINITIONS[opId];
    assert.notEqual(def.semantic.composableRead, true, `${opId} cannot be a composable read`);
    if (def.family === 'COMMAND') {
      assert.equal(
        deriveAnswerMode({ status: 'ANSWERED', operationId: opId, hasProperty: true, calculationProvenance: 'AUTHORITATIVE_ONLY' }),
        null,
        `${opId} COMMAND must never receive CALCULATION mode`,
      );
    }
  }
});

test('uncertified non-deterministic routing cannot admit a confirmation preview for a remaining WRITE operation without user confirmation', () => {
  for (const opId of REMAINING_WRITE_OPS) {
    const gated = gateUncertifiedCommandPreview({
      operationId: opId,
      message: 'maybe look into this',
      routedDeterministically: false,
      operationConfirmedByUser: false,
      entityResolution: null,
      result: {
        status: 'NEEDS_CONFIRMATION',
        confirmation: { actionLabel: 'Confirm', summary: 'Preview', version: 1, expiresAt: '2026-12-07T00:00:00Z', payload: {} },
        blocks: [{ type: 'SUMMARY', id: 's', title: 'Preview', body: 'Preview', tone: 'DEFAULT', actions: [] }],
        suggestions: [],
      },
    });
    assert.equal(gated.verdict.admitted, false, `${opId} must not admit uncertified non-deterministic preview`);
    assert.equal(gated.result.status, 'NEEDS_CLARIFICATION', `${opId} must downgrade to NEEDS_CLARIFICATION`);
  }
});
