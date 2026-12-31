const test = require('node:test');
const { readAskOrchestratorSources } = require('../helpers/askOrchestratorSources.js');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

require('ts-node/register');

// F02 fix, round 2 (docs/architecture/ASK_COZY_PHASE3_PHASE7_FINANCIAL_ACCEPTANCE_VERIFICATION.md,
// external review): the scenario branch previously returned the hypothetical
// alone, with a text pointer back to a separate question to see the
// canonical comparison -- external review found this didn't satisfy
// "revision shown alongside the original" the way HVAC_DECISION_SCENARIO's
// D02 comparator does (current + scenario together, one response). This is
// a governance/source-shape test, not a DB integration test:
// refinanceAnalysisResult composes getProfile/getFinancialContextDecisions/
// mortgageRateService/refinanceRadarService, none of which are mocked in
// this suite, same STATIC-verification boundary applied throughout this
// audit series.

const orchestratorSource = readAskOrchestratorSources();

function functionBody(source, functionSignaturePattern) {
  const match = source.match(functionSignaturePattern);
  assert.ok(match, `expected to find a function matching ${functionSignaturePattern}`);
  const start = match.index;
  const braceStart = source.indexOf('{\n', start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('Unbalanced braces while extracting function body');
}

test('the scenario branch renders the canonical comparison alongside the scenario, in one strip, in the same response (FRD v1.87)', () => {
  const body = functionBody(orchestratorSource, /async function refinanceAnalysisResult\(/);
  const scenarioBranchStart = body.indexOf('if (scenarioEdit) {');
  assert.ok(scenarioBranchStart >= 0, 'expected to find the scenarioEdit branch');
  const scenarioBranch = body.slice(scenarioBranchStart);
  // The branch hands the canonical `result` (as `current`) and the hypothetical `scenario` to the pure answer builder, which passes
  // them to the strip builder in that order (Presentation Quality 3C moved the blocks out of this function).
  assert.match(scenarioBranch, /refinanceScenarioAnswer\(\{\s*current: result, scenario,/);
  assert.match(orchestratorSource, /refinanceScenarioComparison\(current, scenario, targetRatePct, termLabel\)/);
  assert.doesNotMatch(scenarioBranch, /id: 'refinance-scenario-current-comparison'/, 'the separate current-comparison table was folded into the strip');
});

const { refinanceScenarioComparison, parseRefinanceScenarioEdit } = require('../../src/services/ask/askOrchestrator.service.ts');
const { refinanceScenarioCaptureSchema, refinanceScenarioMessage } = require('../../src/services/ask/support/refinanceScenario.ts');

test('the inline Scenario Planner keeps rate, term, costs, and objective as editable typed inputs', () => {
  const answer = refinanceScenarioCaptureSchema.parse({ targetRatePct: 5.25, targetTerm: 'TWENTY_YEAR', closingCostAmount: 7250, objective: 'LOWER_PAYMENT' });
  assert.equal(refinanceScenarioMessage(answer), 'What if I refinanced at 5.25% for 20 years with $7250 closing costs, with a lower payment objective?');
  assert.equal(refinanceScenarioCaptureSchema.safeParse({ ...answer, targetRatePct: 0 }).success, false);
  assert.equal(refinanceScenarioCaptureSchema.safeParse({ ...answer, targetTerm: 'TEN_YEAR' }).success, false);
});

test('scenario results use bounded scan points instead of the former paragraph', () => {
  const start = orchestratorSource.indexOf('export function refinanceScenarioAnswer(');
  const end = orchestratorSource.indexOf('\ntype RefinanceRadarEvaluation', start);
  const source = orchestratorSource.slice(start, end);
  assert.match(source, /bullets:\s*\[/);
  assert.match(source, /label: 'Monthly payment'/);
  assert.match(source, /label: 'Monthly payment break-even'/);
  assert.doesNotMatch(source, /For an established home/);
  assert.match(source, /refinance-adjust-scenario', 'Change scenario assumptions'/);
  assert.match(orchestratorSource, /return \{ id, actionId: id, label, interactionType: 'START_WORKFLOW'/, 'scenario actions must reach the typed launch branch rather than execute their canned message');
});

test('the conversational scenario parser accepts the desktop planner assumptions without changing canonical facts', () => {
  assert.deepEqual(
    parseRefinanceScenarioEdit('What if I refinanced at 5.25% for 15 years with $6,000 closing costs, 1 discount point, $750 in lender credits, $10,000 extra principal, excellent credit, and a lower monthly payment?'),
    {
      targetRatePct: 5.25,
      targetTerm: 'FIFTEEN_YEAR',
      closingCostAmount: 6000,
      discountPoints: 1,
      additionalFeesAmount: undefined,
      lenderCreditsAmount: 750,
      escrowFundingAmount: undefined,
      prepaymentPenaltyAmount: undefined,
      extraPrincipalAmount: 10000,
      recastPrincipalAmount: undefined,
      cashOutAmount: undefined,
      borrowerCreditBand: 'EXCELLENT',
      objective: 'LOWER_PAYMENT',
    },
  );
});

test('the neutral edit instruction preserves the scenario values for the editable planner', () => {
  const edit = parseRefinanceScenarioEdit('Edit refinance scenario assumptions: 1.41% rate, 15-year term, $6000 closing costs, balanced objective.');
  assert.equal(edit.targetRatePct, 1.41);
  assert.equal(edit.targetTerm, 'FIFTEEN_YEAR');
  assert.equal(edit.closingCostAmount, 6000);
  assert.equal(edit.objective, 'BALANCED');
});

// The strip builder is given deliberately different numbers for the canonical evaluation and the hypothetical, so a
// value read from the wrong source cannot pass. This replaces the earlier source-shape check that the current
// comparison "reads from result, never from scenario".
test('the loan as it is sits next to the loan being tried, on the same figures', () => {
  const current = { currentRatePct: 6.875, marketRatePct: 6.125, monthlySavings: 210, lifetimeSavings: 41000, breakEvenMonths: 28 };
  const scenario = { monthlySavings: -463, lifetimeSavings: -119796, closingCostUsd: 6000, breakEvenMonths: null, currentMonthlyPayment: 1711, newMonthlyPayment: 2174, totalInterestRemainingCurrent: 90720, totalInterestNewLoan: 204516 };
  const block = refinanceScenarioComparison(current, scenario, 7.21, '30-year');
  const values = (index) => Object.fromEntries(block.options[index].attributes.map((attribute) => [attribute.label, attribute.value]));
  assert.deepEqual(values(0), { 'Interest rate': '6.875%', 'Monthly principal and interest': '$1,711', 'Interest still to pay': '$90,720' });
  assert.deepEqual(values(1), {
    'Interest rate': '7.21%', 'Monthly principal and interest': '$2,174', 'Interest still to pay': '$204,516', 'Closing costs': '$6,000', 'Overall, after closing costs': '$119,796 more',
  });
  assert.equal(block.options[0].label, 'Your loan now');
  assert.equal(block.options[1].summary, '30 years at 7.21%');
  for (const entry of block.options) {
    assert.equal(entry.badge, undefined);
    assert.equal(entry.badges, undefined);
    assert.equal(entry.amount, undefined);
    assert.ok(entry.attributes.every((attribute) => attribute.leading === undefined));
  }
  require('../../src/productFramework/ask/ask.contract.ts').AskPresentationBlockSchema.parse(block);
});

test('COMPARISON is allowed for the operation in the registry and the refinance skill', () => {
  const { ASK_OPERATION_DEFINITIONS } = require('../../src/services/ask/askOperationRegistry.ts');
  assert.ok(ASK_OPERATION_DEFINITIONS.REFINANCE_ANALYSIS.allowedBlockTypes.includes('COMPARISON'));
  assert.ok(require('../../src/services/skills/skillRegistry.ts').getSkillForOperation('REFINANCE_ANALYSIS').allowedResultBlocks.includes('COMPARISON'));
});

test('the answer checker, with answer relevance on, keeps a scenario answer that carries the strip', () => {
  const { validateAskAnswerTrustPipeline } = require('../../src/services/ask/askAnswerTrustValidator.ts');
  const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  const answer = {
    status: 'ANSWERED', suggestions: [],
    blocks: [
      { type: 'SUMMARY', id: 'refinance-scenario-summary', title: 'Illustrative 15-year scenario at 5.500%', tone: 'DEFAULT', actions: [],
        body: 'This is a hypothetical recalculation only. Nothing was saved, and your recorded mortgage rate and term are unchanged.' },
      refinanceScenarioComparison({ currentRatePct: 6.875, marketRatePct: 6.125, monthlySavings: 210, lifetimeSavings: 41000, breakEvenMonths: 28 }, { monthlySavings: 333, lifetimeSavings: 77000, closingCostUsd: 6400, breakEvenMonths: 19 }, 5.5, '15-year'),
      { type: 'EVIDENCE', id: 'refinance-scenario-evidence', title: 'Sources used', items: [{ label: 'Current mortgage details', source: 'Property Financing Profile', observedAt: '2026-09-01T00:00:00.000Z' }] },
      { type: 'BOUNDARY', id: 'refinance-scenario-boundary', title: 'Illustrative scenario—not a lender quote or a saved plan', body: 'This models a hypothetical rate and term only.', severity: 'INFO', suggestions: [] },
    ],
  };
  const checked = validateAskAnswerTrustPipeline({
    question: 'What if I refinanced at 5.5% for 15 years?', operationId: 'REFINANCE_ANALYSIS', propertyId: 'p1', semanticEnabled: true,
    result: attachAskAuthoritativeSourceEvidence(answer, [completedAskAuthoritativeSourceEvidence('REFINANCE_ANALYSIS')]),
  });
  assert.equal(checked.result.status, 'ANSWERED', JSON.stringify(checked.semantic));
  assert.ok(checked.result.blocks.some((block) => block.type === 'COMPARISON'));
});

// Found while testing (FRD v1.87): answer relevance already turned this scenario answer into a clarification with the old
// two-table answer too (INSUFFICIENT_RELEVANCE_SIGNAL), so the branch's own envelope is matched by a typed contract.
test('the typed scenario contract accepts only the scenario envelope, led by its own summary', () => {
  const { matchesRefinanceScenarioAnswerContract } = require('../../src/services/ask/askRefinanceScenarioIntent.ts');
  const summary = { type: 'SUMMARY', id: 'refinance-scenario-summary', title: 'x', body: 'y', tone: 'DEFAULT', actions: [] };
  // The strip carries the id 'refinance-scenario-table' as a COMPARISON block; an id with another type is not this envelope.
  const table = { type: 'COMPARISON', id: 'refinance-scenario-table', title: 'x', options: [], actions: [] };
  assert.equal(matchesRefinanceScenarioAnswerContract({ status: 'ANSWERED', blocks: [summary, table] }), true);
  assert.equal(matchesRefinanceScenarioAnswerContract({ status: 'NEEDS_CONFIRMATION', blocks: [summary, table] }), false);
  assert.equal(matchesRefinanceScenarioAnswerContract({ status: 'ANSWERED', blocks: [table] }), false);
  assert.equal(matchesRefinanceScenarioAnswerContract({ status: 'ANSWERED', blocks: [summary, { ...table, id: 'something-else' }] }), false);
  assert.equal(matchesRefinanceScenarioAnswerContract({ status: 'ANSWERED', blocks: [summary, { ...table, type: 'TABLE' }] }), false, 'a known id with the wrong type');
  for (const [id, type] of [['refinance-scenario-details', 'TABLE'], ['refinance-scenario-assumptions', 'ASSUMPTIONS'], ['refinance-scenario-evidence', 'EVIDENCE'], ['refinance-scenario-boundary', 'BOUNDARY']]) {
    assert.equal(matchesRefinanceScenarioAnswerContract({ status: 'ANSWERED', blocks: [summary, table, { type, id }] }), true, id);
  }
});

test('the headline answers the goal they chose, and says plainly when the payment goes up', () => {
  const { refinanceScenarioTradeoff } = require('../../src/services/ask/handlers/refinance.handler.ts');
  const numbers = { monthlySavings: -1200, lifetimeSavings: -30000, closingCostUsd: 6000, breakEvenMonths: null, payoffDeltaMonths: -62 };
  const of = (objective) => refinanceScenarioTradeoff({ ...numbers, objective }, 7.21, '15-year');
  assert.equal(of('FASTER_PAYOFF').title, 'At 7.21% for 15 years, this scenario pays off your loan 5 years and 2 months sooner and raises your modeled payment by $1,200 a month');
  assert.match(of('LOWER_TOTAL_COST').title, /costs \$30,000 more overall and raises/);
  assert.match(of('BALANCED').title, /this scenario raises your modeled payment/);
  assert.match(of('BALANCED').lead, /has no lower payment to earn them back/);
});
