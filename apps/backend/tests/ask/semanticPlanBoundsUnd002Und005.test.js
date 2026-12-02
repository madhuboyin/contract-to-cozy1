// BICC-UND-002 / UND-005 / UND-004 (schema part): the semantic plan is a closed, bounded shape. A plan, from any producer, cannot carry a property id, a record value or an answer, cannot exceed six facets, and cannot
// have a cyclic or self dependency, because the schema is strict. Deterministic regression evidence on the schema only; see docs/architecture/ASK_COZY_BICC_PLANNER_VALIDATION_MAP.md for what is and is not checked elsewhere.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');

const { SemanticRequestPlanSchema, SemanticFacetSchema, ASK_SEMANTIC_PLAN_VERSION } = require('../../src/services/ask/semantic/semanticRequestPlan.ts');

const span = { start: 0, end: 5, text: 'hello' };
const facet = (id, over = {}) => ({
  id, sourceSpan: span, requestClass: 'CAPABILITY', domainCandidates: [{ id: 'domain.maintenance', score: 0.9 }], subject: null, relations: [], polarity: null, projection: 'LIST', fields: [], where: null, sort: [], limit: null,
  time: null, groupBy: [], targetCandidates: [], requiredSlots: [], dependsOn: [], evidence: { jobMatch: 'job.x', subjectNamed: false, relationNamed: false, projectionNamed: true, polarityNamed: false },
  confidenceSignals: { grammarComplete: true, unresolvedSpanCount: 0 }, ...over,
});
const plan = (facets, over = {}) => ({ schemaVersion: ASK_SEMANTIC_PLAN_VERSION, producer: { kind: 'PROVIDER', version: 'x' }, outcome: 'MATCH', rawText: 'hello', normalizedText: 'hello', minimizedText: 'hello', unresolvedSpans: [], facets, ...over });

test('a well-formed plan parses (the baseline the rejections below are measured against)', () => {
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1'), facet('f2', { dependsOn: ['f1'] })])).success, true);
});

test('UND-005: a facet cannot carry a record value, an answer or a property id; neither can the plan', () => {
  for (const extra of [{ value: '2019-06-14' }, { answer: 'Your roof is 12 years old' }, { propertyId: 'other-property' }, { recordValue: 5 }, { text: 'x' }]) {
    assert.equal(SemanticFacetSchema.safeParse(facet('f1', extra)).success, false, JSON.stringify(extra));
    assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1')], extra)).success, false, `plan ${JSON.stringify(extra)}`);
  }
  assert.equal(SemanticFacetSchema.safeParse(facet('f1', { subject: { entityId: 'entity.x', recordId: 'r1', value: 'forged' } })).success, false, 'a subject cannot carry a value');
});

test('UND-002: the plan is bounded: one to six facets for a match, none for any other outcome, unique ids, no self, unknown or cyclic dependency', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => facet(`f${i}`));
  assert.equal(SemanticRequestPlanSchema.safeParse(plan(many(6))).success, true);
  assert.equal(SemanticRequestPlanSchema.safeParse(plan(many(7))).success, false);
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([])).success, false);
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1')], { outcome: 'NONE_FITS' })).success, false, 'a non-match carries no facets');
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([], { outcome: 'NONE_FITS' })).success, true);
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1'), facet('f1')])).success, false, 'duplicate ids');
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1', { dependsOn: ['f1'] })])).success, false, 'self dependency');
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1', { dependsOn: ['nope'] })])).success, false, 'dependency outside the plan');
  assert.equal(SemanticRequestPlanSchema.safeParse(plan([facet('f1', { dependsOn: ['f2'] }), facet('f2', { dependsOn: ['f1'] })])).success, false, 'cycle');
});

test('UND-002: an unregistered relation or predicate pair is rejected by the schema', () => {
  assert.equal(SemanticFacetSchema.safeParse(facet('f1', { requestClass: 'DATA_QUERY', subject: { entityId: 'entity.inventory_item', recordId: null }, relations: [{ semanticRelationId: 'relation.made_up', predicateId: 'predicate.made_up', targetEntityId: 'entity.x' }] })).success, false);
  assert.equal(SemanticFacetSchema.safeParse(facet('f1', { requestClass: 'DATA_QUERY', where: { kind: 'PREDICATE', predicateId: 'predicate.made_up', relationPathId: 'path.made_up' } })).success, false);
});
