const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { deriveAnswerMode, ANSWER_MODES, ESTIMATE_OPERATIONS } = require('../../src/services/ask/support/answerModes.ts');
const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
const { mapPersistedExecution } = require('../../src/services/ask/support/executionState.ts');

// BICC-ANS-001/005/006/011: the mode is assigned by the operation, conservatively; CALCULATION is not claimed without declared input provenance.
const mode = (status, operationId, hasProperty = true) => deriveAnswerMode({ status, operationId, hasProperty });

test('a settled record read is HOME_RECORD', () => {
  for (const operationId of ['MAINTENANCE_STATUS', 'WARRANTY_LOOKUP', 'INVENTORY_LOOKUP', 'DATA_POINT_READ', 'DOCUMENT_LOOKUP']) assert.equal(mode('ANSWERED', operationId), 'HOME_RECORD', operationId);
  assert.equal(mode('READY_WITH_LIMITATIONS', 'MAINTENANCE_STATUS'), 'HOME_RECORD');
});

test('a forecast or computed figure on assumed or predicted inputs is ESTIMATE, never CALCULATION', () => {
  for (const operationId of ESTIMATE_OPERATIONS) { assert.ok(ASK_OPERATION_DEFINITIONS[operationId], `${operationId} must exist`); assert.equal(mode('ANSWERED', operationId), 'ESTIMATE', operationId); }
  const all = Object.keys(ASK_OPERATION_DEFINITIONS).map((operationId) => mode('ANSWERED', operationId)).filter(Boolean);
  assert.ok(!all.includes('CALCULATION'), 'no operation declares authoritative-only inputs yet, so none is labelled CALCULATION');
  assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId: 'OWNERSHIP_COSTS', hasProperty: true, calculationProvenance: 'AUTHORITATIVE_ONLY' }), 'CALCULATION');
  assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId: 'OWNERSHIP_COSTS', hasProperty: true, calculationProvenance: 'ASSUMED_OR_INFERRED' }), 'ESTIMATE');
  assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId: 'MAINTENANCE_TASK_CREATE', hasProperty: true, calculationProvenance: 'AUTHORITATIVE_ONLY' }), null, 'commands never receive CALCULATION mode');
});

test('a decision analysis is a RECOMMENDATION', () => {
  for (const operationId of ['REPLACEMENT_GUIDANCE', 'REFINANCE_ANALYSIS', 'BREAK_EVEN_ANALYSIS', 'SELL_HOLD_RENT_ANALYSIS']) assert.equal(mode('ANSWERED', operationId), 'RECOMMENDATION', operationId);
});

test('general guidance is GENERAL_GUIDANCE only without a property record; with one it is grounded in the record', () => {
  assert.equal(mode('ANSWERED', 'GROUNDED_GUIDANCE', false), 'GENERAL_GUIDANCE');
  assert.equal(mode('ANSWERED', 'GROUNDED_GUIDANCE', true), 'HOME_RECORD');
});

test('failures, boundaries and unavailable results are UNAVAILABLE; unsettled or command turns have no answer mode', () => {
  for (const status of ['UNAVAILABLE', 'OUT_OF_SCOPE', 'BLOCKED', 'FAILED_RETRYABLE', 'FAILED_TERMINAL', 'CANCELLED', 'EXPIRED']) assert.equal(mode(status, 'MAINTENANCE_STATUS'), 'UNAVAILABLE', status);
  for (const status of ['RUNNING', 'NEEDS_CLARIFICATION', 'NEEDS_CONFIRMATION', 'RECEIVED']) assert.equal(mode(status, 'MAINTENANCE_STATUS'), null, status);
  assert.equal(mode('ANSWERED', 'MAINTENANCE_TASK_CREATE'), null, 'a write preview is not an answer facet');
  assert.equal(mode('ANSWERED', null), null);
});

test('every registered operation maps to a declared mode or none, and the set of modes is exactly the FRD set', () => {
  assert.deepEqual([...ANSWER_MODES], ['HOME_RECORD', 'USER_DOCUMENT', 'CALCULATION', 'ESTIMATE', 'RECOMMENDATION', 'GENERAL_GUIDANCE', 'UNAVAILABLE']);
  for (const operationId of Object.keys(ASK_OPERATION_DEFINITIONS)) {
    const value = mode('ANSWERED', operationId);
    assert.ok(value === null || ANSWER_MODES.includes(value), `${operationId}: ${value}`);
  }
});

test('the execution response carries the mode', () => {
  const row = { id: 'e', userId: 'u', sessionId: 's', message: 'q', status: 'ANSWERED', reasonCode: null, propertyId: null, operationId: 'MAINTENANCE_FORECAST', operationVersion: '1', intentFamily: 'STATUS_SUMMARY', contextVersion: null, resultJson: { schemaVersion: '1.0', blocks: [{ type: 'SUMMARY', id: 'x', title: 't', body: 'b', tone: 'DEFAULT', actions: [] }], captureRequests: [], confirmation: null, clarification: null, suggestions: [] }, launchContextJson: null, parametersJson: null, createdAt: new Date(), updatedAt: new Date() };
  assert.equal(mapPersistedExecution(row, null).answerMode, 'ESTIMATE');
  assert.equal(mapPersistedExecution({ ...row, status: 'FAILED_RETRYABLE' }, null).answerMode, 'UNAVAILABLE');
  const calcRow = { ...row, operationId: 'CANDIDATE_HOMES_REVIEW', intentFamily: 'RECORD_QUERY', resultJson: { ...row.resultJson, calculationProvenance: 'AUTHORITATIVE_ONLY' } };
  assert.equal(mapPersistedExecution(calcRow, null).answerMode, 'CALCULATION');
  const composed = facetModesOf({ sections: [{ operationId: 'INVENTORY_LOOKUP', status: 'ANSWERED', clause: 'a' }, { operationId: 'CANDIDATE_HOMES_REVIEW', status: 'ANSWERED', clause: 'b', calculationProvenance: 'AUTHORITATIVE_ONLY' }] });
  assert.deepEqual(composed.map((m) => m.mode), ['HOME_RECORD', 'CALCULATION']);
});

test('the execution response carries the authorization-aware composite freshness range', () => {
  const row = { id: 'e', userId: 'u', sessionId: 's', message: 'q', status: 'ANSWERED', reasonCode: null, propertyId: 'p', operationId: null, operationVersion: null, intentFamily: null, contextVersion: null, launchContextJson: null, parametersJson: null, createdAt: new Date(), updatedAt: new Date(), resultJson: {
    schemaVersion: '1.0', blocks: [], captureRequests: [], confirmation: null, clarification: null, suggestions: [],
    composite: { sections: [section('INVENTORY_LOOKUP'), section('ITEM_REPLACEMENT_COST')], freshestAt: '2026-11-20T10:00:00.000Z', stalestAt: '2026-10-02T10:00:00.000Z' },
  } };
  assert.deepEqual(mapPersistedExecution(row, { id: 'p', label: 'Home' }).compositeFreshness, { freshestAt: '2026-11-20T10:00:00.000Z', stalestAt: '2026-10-02T10:00:00.000Z' });
});

test('a social reply declares no answer mode, so it is never labelled as a home record', () => {
  assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId: 'GROUNDED_GUIDANCE', hasProperty: true, reasonCode: 'ASK_SOCIAL_TURN' }), null);
  assert.equal(deriveAnswerMode({ status: 'ANSWERED', operationId: 'GROUNDED_GUIDANCE', hasProperty: true }), 'HOME_RECORD', 'other grounded-guidance answers are unchanged');
});

// BICC-ANS-001/002: a composed answer keeps each facet's own mode.
const { answerAsOfFromBlocks, compositeFreshnessOf, facetModesOf } = require('../../src/services/ask/support/answerModes.ts');
const section = (operationId, status = 'ANSWERED', clause = 'part') => ({ operationId, status, clause });

test('a composed answer gets one mode per facet, in delivery order, with the block-id prefix the delivery projection uses', () => {
  const modes = facetModesOf({ sections: [section('INVENTORY_LOOKUP', 'ANSWERED', 'how old is my roof'), section('ITEM_REPLACEMENT_COST', 'READY_WITH_LIMITATIONS', 'what would a new one cost'), section('REPLACEMENT_GUIDANCE')] });
  assert.deepEqual(modes.map((m) => [m.blockIdPrefix, m.operationId, m.mode]), [['s1-', 'INVENTORY_LOOKUP', 'HOME_RECORD'], ['s2-', 'ITEM_REPLACEMENT_COST', 'ESTIMATE'], ['s3-', 'REPLACEMENT_GUIDANCE', 'RECOMMENDATION']]);
  assert.equal(modes[0].clause, 'how old is my roof');
});

test('facets are never collapsed or relabelled: a record facet and an estimate facet keep different modes', () => {
  const modes = facetModesOf({ sections: [section('INVENTORY_LOOKUP'), section('ITEM_REPLACEMENT_COST')] });
  assert.notEqual(modes[0].mode, modes[1].mode);
});

test('an unavailable or limited facet is judged by its own status, not by its siblings', () => {
  const modes = facetModesOf({ sections: [section('INVENTORY_LOOKUP'), section('ITEM_REPLACEMENT_COST', 'UNAVAILABLE')] });
  assert.deepEqual(modes.map((m) => m.mode), ['HOME_RECORD', 'UNAVAILABLE']);
});

test('fewer than two sections is not a mixed answer, and malformed input yields nothing', () => {
  assert.deepEqual(facetModesOf({ sections: [section('INVENTORY_LOOKUP')] }), []);
  for (const bad of [null, undefined, 5, {}, { sections: 'x' }, { sections: [null, 3] }]) assert.deepEqual(facetModesOf(bad), []);
  const partial = facetModesOf({ sections: [section('INVENTORY_LOOKUP'), { operationId: 7, status: 'ANSWERED' }, section('ITEM_REPLACEMENT_COST')] });
  assert.deepEqual(partial.map((m) => m.blockIdPrefix), ['s1-', 's3-'], 'a malformed section is skipped without renumbering the others');
});

test('an unknown operation id gives a null mode rather than throwing', () => {
  assert.equal(facetModesOf({ sections: [section('NOT_AN_OPERATION'), section('INVENTORY_LOOKUP')] })[0].mode, null);
});

test('each facet keeps its own freshness: the oldest KNOWN observation time of its evidence, and null when none is known', () => {
  const withProvenance = (operationId, provenance) => ({ operationId, status: 'ANSWERED', clause: 'part', provenance });
  const modes = facetModesOf({ sections: [
    withProvenance('INVENTORY_LOOKUP', [{ label: 'a', source: 's', observedAt: '2026-11-20T10:00:00.000Z' }, { label: 'b', source: 's', observedAt: '2026-10-02T10:00:00.000Z' }, { label: 'c', source: 's', observedAt: null }]),
    withProvenance('ITEM_REPLACEMENT_COST', [{ label: 'x', source: 's', observedAt: 'not a date' }]),
    withProvenance('WARRANTY_LOOKUP', undefined),
  ] });
  assert.deepEqual(modes.map((m) => m.asOf), ['2026-10-02T10:00:00.000Z', null, null]);
});

test('a composed answer exposes only its validated known evidence range', () => {
  assert.deepEqual(compositeFreshnessOf({ freshestAt: '2026-11-20T10:00:00.000Z', stalestAt: '2026-10-02T10:00:00.000Z' }), {
    freshestAt: '2026-11-20T10:00:00.000Z', stalestAt: '2026-10-02T10:00:00.000Z',
  });
  for (const bad of [null, {}, { freshestAt: null, stalestAt: null }, { freshestAt: 'bad', stalestAt: '2026-10-02T10:00:00.000Z' }, { freshestAt: '2026-11-20T10:00:00.000Z' }]) {
    assert.equal(compositeFreshnessOf(bad), null);
  }
});

test('an atomic answer uses its oldest known evidence time and never request time', () => {
  assert.equal(answerAsOfFromBlocks([{ type: 'EVIDENCE', items: [{ observedAt: '2026-11-20T10:00:00.000Z' }, { observedAt: null }, { observedAt: '2026-10-02T10:00:00.000Z' }] }]), '2026-10-02T10:00:00.000Z');
  for (const bad of [null, [], [{ type: 'SUMMARY' }], [{ type: 'EVIDENCE', items: [{ observedAt: 'bad' }] }]]) assert.equal(answerAsOfFromBlocks(bad), null);
});

test('a mapped atomic home-record response carries its evidence as-of date', () => {
  const row = { id: 'e', userId: 'u', sessionId: 's', message: 'q', status: 'ANSWERED', reasonCode: null, propertyId: 'p', operationId: 'INVENTORY_LOOKUP', operationVersion: '1', intentFamily: 'RECORD_QUERY', contextVersion: null, launchContextJson: null, parametersJson: null, createdAt: new Date('2026-11-30T12:00:00Z'), updatedAt: new Date('2026-11-30T12:00:00Z'), resultJson: {
    schemaVersion: '1.0', blocks: [{ type: 'EVIDENCE', id: 'evidence', title: 'Sources', items: [{ id: 'i', label: 'Inventory', source: 'Home record', observedAt: '2026-10-02T10:00:00.000Z' }] }], captureRequests: [], confirmation: null, clarification: null, suggestions: [],
  } };
  const mapped = mapPersistedExecution(row, { id: 'p', label: 'Maple Street' });
  assert.equal(mapped.answerMode, 'HOME_RECORD');
  assert.equal(mapped.answerAsOf, '2026-10-02T10:00:00.000Z');
  assert.equal(mapped.property.label, 'Maple Street');
});
