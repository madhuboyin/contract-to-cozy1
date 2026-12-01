// BICC-1B.1 (BICC-UND-004, UND-012, INV-011): the last-resort semantic-plan boundary. Contract tests only: no stratum is certified, so nothing here activates a model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node/register/transpile-only');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { plannerMayRun } = require('../../src/services/ask/modelRouting/plannerEligibility.ts');
const calibration = require('../../src/services/ask/modelRouting/calibration.ts');
const { planRuntimeUnderstanding } = require('../../src/services/ask/modelRouting/runtimeUnderstanding.ts');
const { guardedPlan, ScriptedProvider } = require('../../src/services/ask/modelRouting/understandingProvider.ts');
const { validateRequestPlan } = require('../../src/services/ask/modelRouting/requestPlan.ts');

const MSG = 'how old is my water heater';
const ctx = { eligibleOperationIds: new Set(['INVENTORY_LOOKUP']), eligibleDataPointIds: new Set(['item.installedOn']) };
const controls = { enabled: true, providerTermsRecorded: true, homeownerTextApproved: true };
const facet = (target, extra = {}) => ({ span: 'water heater', target, entity: 'water heater', dependsOn: [], confidence: 0.9, ...extra });
const withCertifiedStratum = (t) => { const real = calibration.isUnderstandingStratumCertified; calibration.isUnderstandingStratumCertified = () => true; t.after(() => { calibration.isUnderstandingStratumCertified = real; }); };

test('UND-001/INV-011: no authored or safety path is ever eligible for the planner', () => {
  // The routing stage of an authored reply is REMOTE_FALLBACK, so the stage alone would let the planner run before a refusal or a thank-you.
  for (const message of ['thanks', 'which neighborhood has fewer families with kids']) {
    const decision = resolveAskRoutingCascade(message, {});
    assert.equal(decision.stage, 'REMOTE_FALLBACK', message);
    assert.equal(plannerMayRun(decision), false, `${message} must not reach the planner`);
  }
  assert.equal(plannerMayRun(resolveAskRoutingCascade('I smell gas in the kitchen', {})), false);
  assert.equal(plannerMayRun(resolveAskRoutingCascade('what is the best color for my fence', {})), true);
  const base = { stage: 'REMOTE_FALLBACK' };
  assert.equal(plannerMayRun({ ...base, buyerGuidance: 'COSTS' }), false);
  assert.equal(plannerMayRun({ ...base, attachedDocument: { kind: 'FIND', topic: 'hail' } }), false);
  assert.equal(plannerMayRun({ stage: 'CLARIFICATION' }), true);
  for (const stage of ['SAFETY', 'DETERMINISTIC', 'PROVISIONAL', 'LOCAL_CLASSIFIER']) assert.equal(plannerMayRun({ stage }), false, stage);
});

test('UND-001: the execution path asks the shared eligibility rule, with the same authored-path inputs as the real routing call', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  assert.match(src, /plannerMayRunFor\(plannerRoutingDecision\)/);
  assert.match(src, /plannerRoutingDecision = resolveAskRoutingCascade\(input\.message, \{[^}]*buyerMode[^}]*attachmentContext/);
});

test('INV-011: a certified deterministic or provisional route makes no model call (the bridge is not asked)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  // the planner is evaluated only when the eligibility rule allows it, and a composed or full-message deterministic gate wins first
  assert.match(src, /const modelPlan = !plannerMayRun \|\| decomposition\.kind === 'COMPOSE'/);
});

test('UND-012: stale, absent or incomplete calibration fails closed without a provider call', async () => {
  const provider = new ScriptedProvider(() => { throw new Error('must not be called'); });
  const input = { message: MSG, ...ctx, controls, provider };
  assert.equal((await planRuntimeUnderstanding(input)).reason, 'STRATUM_NOT_CERTIFIED');
  const cert = calibration.UNDERSTANDING_CALIBRATION[0]; const saved = { ...cert };
  try {
    // an otherwise good certificate is still refused without a sealed set, with too few families, or with a loose error bound
    for (const patch of [{ sealedSetId: undefined }, { independentFamilies: 380 }, { incorrectUpperBound: 0.01 }, { status: 'UNCERTIFIED' }]) {
      Object.assign(cert, saved, { status: 'CERTIFIED', independentFamilies: 400, incorrectHighConfidence: 0, incorrectUpperBound: 0.005, sealedSetId: 'sealed-1' }, patch);
      assert.equal(calibration.isUnderstandingStratumCertified('SINGLE_STAGE_READ_PLAN'), false, JSON.stringify(patch));
    }
    Object.assign(cert, saved, { status: 'CERTIFIED', independentFamilies: 400, incorrectUpperBound: 0.005, sealedSetId: 'sealed-1' });
    assert.equal(calibration.isUnderstandingStratumCertified('SINGLE_STAGE_READ_PLAN'), true);
  } finally { Object.assign(cert, saved); }
  assert.equal(provider.received.length, 0);
  assert.equal(calibration.isUnderstandingStratumCertified('SINGLE_STAGE_READ_PLAN'), false);
});

test('UND-004: out-of-catalogue, ineligible, write and unsupported targets are dropped and reported, never run', () => {
  const plan = { facets: [
    facet({ kind: 'OPERATION', operationId: 'NO_SUCH_OPERATION' }),
    facet({ kind: 'DATA_POINT', dataPointId: 'no.such.point' }, { entity: 'a' }),
    facet({ kind: 'OPERATION', operationId: 'MAINTENANCE_TASK_UPDATE' }, { entity: 'b' }),
    facet({ kind: 'OPERATION', operationId: 'WARRANTY_LOOKUP' }, { entity: 'c' }),
    facet({ kind: 'OPERATION', operationId: 'INVENTORY_LOOKUP' }, { span: 'something not in the message', entity: 'd' }),
  ] };
  const result = validateRequestPlan(plan, { message: MSG, ...ctx });
  assert.deepEqual(result.accepted, []);
  assert.deepEqual(result.dropped.map((entry) => entry.reason), ['UNKNOWN_TARGET', 'UNKNOWN_TARGET', 'WRITE_NOT_COMPOSABLE', 'NOT_ELIGIBLE', 'SPAN_NOT_IN_MESSAGE']);
});

test('UND-004: conflicting, duplicate and forward-referencing facets are rejected', () => {
  const op = { kind: 'OPERATION', operationId: 'INVENTORY_LOOKUP' };
  const result = validateRequestPlan({ facets: [
    facet(op),
    facet(op), // the same target about the same entity: duplicate
    facet({ kind: 'DATA_POINT', dataPointId: 'item.installedOn' }, { entity: 'roof', dependsOn: [5] }), // refers to a facet that does not exist before it
  ] }, { message: MSG, ...ctx });
  assert.equal(result.accepted.length, 1);
  assert.deepEqual(result.dropped.map((entry) => entry.reason), ['DUPLICATE', 'BAD_DEPENDENCY']);
});

test('UND-005/INV-002: a model reply cannot carry an answer, a value or a write; unknown fields make the whole plan a schema failure', async () => {
  for (const extra of [{ answer: 'It is 12 years old.' }, { value: 12 }, { write: { operationId: 'MAINTENANCE_TASK_UPDATE' } }]) {
    const raw = { facets: [{ ...facet({ kind: 'OPERATION', operationId: 'INVENTORY_LOOKUP' }), ...extra }] };
    assert.deepEqual(validateRequestPlan(raw, { message: MSG, ...ctx }), { accepted: [], dropped: [], overflow: 0 });
    const outcome = await guardedPlan({ message: MSG, provider: new ScriptedProvider(() => raw), providerTermsRecorded: true, planContext: ctx });
    assert.equal(outcome.kind, 'UNAVAILABLE'); assert.equal(outcome.reason, 'SCHEMA_FAILURE');
  }
  // an answer-bearing key at the top level is rejected too
  assert.deepEqual(validateRequestPlan({ facets: [], answer: 'x' }, { message: MSG, ...ctx }), { accepted: [], dropped: [], overflow: 0 });
});

test('UND-012: malformed output, a provider error and a none-fits reply fail closed with their own reasons and no plan', async (t) => {
  withCertifiedStratum(t);
  const run = (script) => planRuntimeUnderstanding({ message: MSG, ...ctx, controls, provider: new ScriptedProvider(script) });
  const malformed = await run(() => 'not a plan'); assert.equal(malformed.kind, 'UNAVAILABLE'); assert.equal(malformed.reason, 'SCHEMA_FAILURE');
  const boom = await run(() => { throw new Error('provider down'); }); assert.equal(boom.kind, 'UNAVAILABLE'); assert.equal(boom.reason, 'PROVIDER_ERROR');
  const none = await run(() => ({ facets: [], disposition: 'NONE_FITS' })); assert.equal(none.kind, 'UNAVAILABLE'); assert.equal(none.recovery, 'MODEL_NONE_FITS');
});

test('UND-004/UND-005: an accepted plan carries only registered target ids and the message span; the bridge never produces text or a value', async (t) => {
  withCertifiedStratum(t);
  const raw = { facets: [
    facet({ kind: 'DATA_POINT', dataPointId: 'item.installedOn' }, { confidence: 0.9 }),
    facet({ kind: 'OPERATION', operationId: 'MAINTENANCE_TASK_UPDATE' }, { entity: 'x', confidence: 0.99 }),
    facet({ kind: 'OPERATION', operationId: 'INVENTORY_LOOKUP' }, { entity: 'y', confidence: 0.2 }),
  ] };
  const outcome = await planRuntimeUnderstanding({ message: MSG, ...ctx, controls, provider: new ScriptedProvider(() => raw) });
  assert.equal(outcome.kind, 'PLAN');
  assert.deepEqual(outcome.clauses.map((clause) => clause.operationId), ['DATA_POINT_READ']);
  for (const clause of outcome.clauses) {
    for (const key of Object.keys(clause)) assert.ok(['clause', 'operationId', 'confidence', 'facetId', 'dependsOn', 'dataPointId', 'dataPointParameters', 'requiredSlots', 'entityRef'].includes(key), `unexpected key ${key}`);
  }
  // the write is deferred as not composable and the low-confidence read is deferred as not sure: neither runs
  assert.deepEqual(outcome.deferred.map((part) => part.reason).sort(), ['LOW_CONFIDENCE', 'NOT_COMPOSABLE']);
});

test('UND-012: a user stop before the call abandons it; nothing is sent', async (t) => {
  withCertifiedStratum(t);
  const controller = new AbortController(); controller.abort();
  const provider = new ScriptedProvider(async (text) => new Promise(() => text));
  const outcome = await planRuntimeUnderstanding({ message: MSG, ...ctx, controls, provider, signal: controller.signal });
  assert.equal(outcome.kind, 'UNAVAILABLE');
});
