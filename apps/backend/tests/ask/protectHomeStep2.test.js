const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');

const { coverageReviewFromView, insurerQuestion } = require('../../src/services/ask/handlers/coverageReview.handler.ts');
const { coverageReviewTitle } = require('../../src/services/ask/handlers/coverage.handler.ts');
const { recentChangesTitle, splitHomeChanges } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');
const { radarSourceStatusBlock } = require('../../src/services/ask/handlers/homeEventRadar.handler.ts');
const { RadarQueryService } = require('../../src/modules/homeEventRadar/services/radarQuery.service.ts');
const { evaluateCoverageReview } = require('../../src/services/coverageReviewRules.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract.ts');

const term = { id: 't', verificationStatus: 'VERIFIED', termEnd: new Date('2027-06-30'), facts: [{ id: 'f', factKey: 'ALL_PERIL_DEDUCTIBLE', valueType: 'AMOUNT', amountValue: 8000, confirmationStatus: 'CONFIRMED' }] };
const view = (over = {}) => {
  const rules = evaluateCoverageReview(term, new Date('2026-12-31'));
  return { review: { ...rules, generatedAt: new Date('2026-12-28'), policyTerm: { insurancePolicy: { id: 'pol-1', carrierName: 'State Farm', policyNumber: 'HO-99814321' }, sourceDocument: null },
    questions: rules.questions.map((q, i) => ({ ...q, id: `q-${i}`, missingEvidenceJson: q.missingEvidence })), ...over }, isCurrent: true };
};
const questions = (answer) => answer.blocks.find((b) => b.id === 'coverage-review-questions');

test('the rules’ own questions are worded for the insurer, lead the answer, and can be answered on the policy', () => {
  const answer = coverageReviewFromView(view(), true, 'p1', true);
  assert.equal(answer.blocks[0].title, '3 questions for your insurer');
  assert.equal(answer.blocks[0].body, 'State Farm, policy ending 4321. Reviewed Dec 28, 2026.');
  assert.equal(answer.blocks[0].actions[0].style, 'SECONDARY', 'a current review does not lead with a refresh');
  const list = questions(answer);
  AskPresentationBlockSchema.parse(list);
  assert.equal(list.title, 'Questions for State Farm');
  assert.equal(list.sections[0].id, 'insurer-questions');
  const items = list.sections[0].items;
  assert.deepEqual(items.map((i) => i.title), ['What would I pay each year with a deductible lower than $8,000?', 'Which policy form do I have, and does it pay replacement cost or actual cash value?', 'What are my dwelling and personal liability limits?']);
  assert.deepEqual(items.map((i) => (i.actions ?? []).map((a) => [a.id, a.entityType, a.entityId])), [[], [['insurance-policy-edit', 'INSURANCE_POLICY', 'pol-1']], [['insurance-policy-edit', 'INSURANCE_POLICY', 'pol-1']]]);
  assert.equal(isAskActionApplicable({ action: items[1].actions[0], operationId: 'COVERAGE_REVIEW_STATUS', propertyId: 'p1', householdRole: 'OWNER', authoritativeSourceAvailable: true }), true);
  assert.doesNotMatch(JSON.stringify(answer), /99814321|Scope:|source document/);
});

test('someone who cannot change the policy is offered no answer button, and a stale review leads with its refresh', () => {
  assert.ok(questions(coverageReviewFromView(view(), false, 'p1', false)).sections[0].items.every((i) => !i.actions));
  const stale = coverageReviewFromView({ ...view(), isCurrent: false }, true, 'p1', true);
  assert.equal(stale.blocks[0].actions[0].style, 'PRIMARY');
  assert.match(questions(stale).description, /earlier version/);
});

test('one missing limit is asked for by name; a question about conflicting documents is not put to the insurer', () => {
  assert.equal(insurerQuestion({ questionKey: 'CONFIRM_MATERIAL_LIMITS', plainLanguageQuestion: '', whyItMatters: '' }, ['LIABILITY_LIMIT']).ask, 'What is my personal liability limit?');
  assert.equal(insurerQuestion({ questionKey: 'RESOLVE_POLICY_FACT_CONFLICT', plainLanguageQuestion: 'x', whyItMatters: 'y' }, []), null);
  const conflict = view({ overallState: 'CONFLICTED', questions: [{ id: 'q', questionKey: 'RESOLVE_POLICY_FACT_CONFLICT', plainLanguageQuestion: 'Which is correct?', whyItMatters: 'y', priority: 'HIGH', questionType: 'GENERAL', missingEvidenceJson: [], professionalBoundary: 'z' }] });
  assert.equal(questions(coverageReviewFromView(conflict, true, 'p1', true)).sections[0].id, 'coverage-review-questions-all');
});

test('the missing-coverage headline says what is recorded and leaves out zeros', () => {
  assert.equal(coverageReviewTitle(['NO_COVERAGE', 'NO_COVERAGE', 'NO_COVERAGE', 'EXPIRED', 'COVERAGE_UNCLEAR']), '4 items have no current coverage recorded, and 1 needs details');
  assert.equal(coverageReviewTitle(['NO_COVERAGE']), '1 item has no current coverage recorded');
  assert.equal(coverageReviewTitle(['COVERAGE_UNCLEAR', 'COVERAGE_UNCLEAR']), '2 items need coverage details');
  assert.equal(coverageReviewTitle(['EXPIRING_SOON', 'NO_COVERAGE']), '2 items to check for coverage');
});

test('tasks that are due are kept apart from what changed, and neither pushes the other out', () => {
  const rows = (n, dateLabel) => Array.from({ length: n }, (_, i) => ({ id: `${dateLabel}${i}`, dateLabel }));
  const sizes = (c, d) => { const r = splitHomeChanges([...rows(d, 'Due'), ...rows(c, 'Recorded')]); return [r.changes.length, r.due.length]; };
  assert.deepEqual(sizes(3, 20), [3, 7]);
  assert.deepEqual(sizes(20, 20), [6, 4]);
  assert.deepEqual(sizes(20, 1), [9, 1]);
  assert.deepEqual(sizes(0, 12), [0, 10]);
  assert.equal(recentChangesTitle(['URGENT', 'MEANINGFUL', 'MEANINGFUL'], 7), '3 recent changes, 1 marked important, and 7 tasks due');
  assert.equal(recentChangesTitle(['MEANINGFUL'], 1), '1 recent change and 1 task due');
  assert.equal(recentChangesTitle([], 2), '2 tasks due');
});

test('a delayed event source is named with the time it last answered, and never a guessed one', async () => {
  const at = (iso) => ({ family: 'weather', health: { lastSuccessAt: iso ? new Date(iso) : null } });
  let where;
  const service = new RadarQueryService({ db: { propertyRadarCoverage: { findMany: async (query) => { where = query.where; return [
    { status: 'covered', sourceDefinition: at('2026-12-31T12:00:00Z') }, { status: 'stale', sourceDefinition: at('2026-12-30T15:10:00Z') },
    { status: 'failed', sourceDefinition: { family: 'utility', health: null } }, { status: 'covered', sourceDefinition: { family: 'tax', health: { lastSuccessAt: new Date('2026-12-31T09:00:00Z') } } },
    { status: 'not_covered', sourceDefinition: { family: 'disaster', health: { lastSuccessAt: new Date('2026-12-31T09:00:00Z') } } },
  ]; } } } });
  const statuses = await service.getSourceStatuses('p1');
  assert.deepEqual(where, { propertyId: 'p1', status: { not: 'disabled' } });
  const block = radarSourceStatusBlock(statuses, 'UTC');
  AskPresentationBlockSchema.parse(block);
  assert.deepEqual(block.sections[0].items.map((i) => [i.title, i.description, ...i.meta]), [
    ['Weather', 'Delayed', 'Last checked Dec 30, 3:10 PM'], ['Utility', 'Delayed'], ['Disaster', 'Not available for this address'], ['Tax', 'Up to date', 'Last checked Dec 31, 9:00 AM'],
  ]);
  assert.equal(radarSourceStatusBlock([], 'UTC'), null);
});
