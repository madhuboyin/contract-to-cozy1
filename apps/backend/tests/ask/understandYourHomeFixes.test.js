const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Owner review 2026-12-31 (FRD 1.665): "Understand your home". Each test is one thing the review found.
const { digitalWillFromView } = require('../../src/services/ask/handlers/homeDigitalWill.handler.ts');
const { homeTimelinePlacement, homeTimelineFromView } = require('../../src/services/ask/handlers/homeTimeline.handler.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { enterAskExecutionContext } = require('../../src/services/ask/askExecutionContext.ts');
const { hazardScope, hazardLimits, hazardSourceItems } = require('../../src/services/ask/support/pastHazardScope.ts');
const { PropertyBriefPrepareInputSchema, propertyBriefPrepareCapture } = require('../../src/services/ask/support/propertyBriefPrepareForm.ts');
const { createPropertyBriefSchema } = require('../../src/propertyBrief/propertyBrief.contracts.ts');
const { getAskAudiencePolicy, evaluateAskAudienceApplicability } = require('../../src/services/ask/askAudiencePolicy.ts');
const { audienceApplicabilityResult } = require('../../src/services/ask/support/answerGuards.ts');

const trusted = (operationId, question, result) => validateAskAnswerTrust({
  question, operationId, propertyId: 'p1',
  result: attachAskAuthoritativeSourceEvidence({ ...result, parameters: { audiencePresentation: { householdRole: 'OWNER' } } }, [completedAskAuthoritativeSourceEvidence(operationId)]),
}).result;

test('a home with no continuity plan can start one, and a saved plan keeps its toolbar', () => {
  const none = trusted('HOME_DIGITAL_WILL', 'How do I start a home continuity plan?', digitalWillFromView(null, 'p1', true));
  assert.deepEqual(none.blocks[0].actions.map((action) => action.label), ['Create my plan']);
  assert.match(none.blocks[0].body, /Choose Create my plan to begin/);
  assert.doesNotMatch(digitalWillFromView(null, 'p1', false).blocks[0].body, /Choose Create my plan/);
  const plan = digitalWillFromView({
    id: 'w1', title: 'Home Continuity Plan', status: 'DRAFT', lastReviewedAt: null, trustedContacts: [],
    sections: [{ id: 's1', type: 'EMERGENCY', title: 'Emergency', isEnabled: true, entries: [] }],
  }, 'p1', true);
  const ids = (result) => result.blocks.flatMap((block) => (block.actions ?? []).map((action) => action.id));
  assert.ok(ids(plan).length > 2);
  assert.deepEqual(ids(trusted('HOME_DIGITAL_WILL', 'Show my home continuity plan', plan)), ids(plan));
});

test('a recorded day, month and year stay the ones recorded in a home west of UTC', () => {
  enterAskExecutionContext({ propertyTimezone: 'America/New_York' });
  const at = (iso, datePrecision) => homeTimelinePlacement({ occurredAt: iso, datePrecision }).date;
  assert.equal(at('2024-05-15T00:00:00.000Z', 'EXACT_DATE'), '2024-05-15');
  assert.equal(at('2024-05-01T00:00:00.000Z', 'MONTH'), '2024-05');
  assert.equal(at('2024-01-01T00:00:00.000Z', 'YEAR'), '2024');
  assert.equal(at('2024-05-15T02:00:00.000Z', 'EXACT_DATE'), '2024-05-14', 'a real moment is still read in the home’s own time');
  assert.equal(typeof homeTimelineFromView, 'function');
});

test('a hazard answer says what was checked, since when, and what was not', () => {
  const usgs = {
    source: { key: 'usgs-earthquakes-property-intelligence', provider: 'U.S. Geological Survey', observationTypes: ['EARTHQUAKE_EVENT'] },
    state: 'CURRENT', checkedThrough: new Date('2026-12-30T12:00:00Z'), startedAt: new Date('2026-11-03T12:00:00Z'),
  };
  const scope = hazardScope([usgs]);
  assert.equal(scope.hazards, 'earthquakes');
  assert.equal(scope.text, 'Only earthquakes were checked: earthquakes reported by the U.S. Geological Survey, from Nov 3, 2026 to Dec 30, 2026. Floods, storms and wildfires were not checked.');
  assert.doesNotMatch(JSON.stringify(hazardSourceItems([usgs])), /usgs-earthquakes/);
  assert.doesNotMatch(hazardLimits(['USGS catalog events within reviewed magnitude-dependent awareness radii. A match is not…', 'Coverage describes the reviewed provider scope only; it is not a universal all-clear.']), /radii|provider scope/);
  assert.deepEqual(hazardScope([]), { hazards: null, text: '' });
});

test('a report starts without asking for the stage of the home, but not on a home being bought', () => {
  const decide = (operatingMode) => evaluateAskAudienceApplicability({ policy: getAskAudiencePolicy('PROPERTY_BRIEF_COMMAND'), accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode, purpose: 'EXECUTION' });
  assert.equal(decide('UNKNOWN').allowed, true);
  assert.equal(decide('BUYING').allowed, false);
  const [block] = audienceApplicabilityResult({ outcome: 'CONTEXT_REQUIRED', reasonCode: 'ASK_AUDIENCE_CONTEXT_REQUIRED', policyVersion: '1', operatingMode: 'UNKNOWN' }, 'p1', 'OWNER').blocks;
  assert.deepEqual(block.suggestions, []);
  assert.equal(block.actions[0].id, 'review-home-journey');
});

test('the report form follows who it is for, and private records are agreed to by choosing them', () => {
  const capture = propertyBriefPrepareCapture([], 'PROSPECTIVE_BUYER');
  const shown = (purpose) => capture.inputSchema.fields.filter((field) => !field.when || field.when.value === purpose).map((field) => field.key);
  assert.deepEqual(shown('PROSPECTIVE_BUYER'), ['purpose', 'sections_PROSPECTIVE_BUYER', 'title']);
  assert.deepEqual(shown('INSURER_CLAIM_SUPPORT'), ['purpose', 'sections_INSURER_CLAIM_SUPPORT', 'private_INSURER_CLAIM_SUPPORT', 'title']);
  assert.equal(capture.inputSchema.fields.some((field) => field.inputSchema.type === 'BOOLEAN'), false);

  // Every reader's form, sent as it opens, is a report the service accepts.
  for (const purpose of capture.inputSchema.fields[0].inputSchema.options.map((option) => option.value)) {
    createPropertyBriefSchema.parse({ ...PropertyBriefPrepareInputSchema.parse({ ...capture.currentAnswer, purpose }), title: undefined });
  }
  const insurer = PropertyBriefPrepareInputSchema.parse({ purpose: 'INSURER_CLAIM_SUPPORT', sections_INSURER_CLAIM_SUPPORT: ['PROPERTY_FACTS'], private_INSURER_CLAIM_SUPPORT: ['CLAIMS'], sections_PROSPECTIVE_BUYER: ['WARRANTIES'] });
  assert.deepEqual(insurer.selectedSections, ['PROPERTY_FACTS', 'CLAIMS']);
  assert.equal(insurer.acknowledgeSensitiveSections, true);
  const documents = PropertyBriefPrepareInputSchema.parse({ purpose: 'PROSPECTIVE_BUYER', sections_PROSPECTIVE_BUYER: ['PROPERTY_FACTS'], documentIds: ['2f1c1c1e-5a0e-4e0e-9a53-0d3b1a1f7c11'] });
  assert.deepEqual(documents.selectedSections, ['PROPERTY_FACTS', 'DOCUMENTS']);
  assert.equal(PropertyBriefPrepareInputSchema.safeParse({ purpose: 'PROSPECTIVE_BUYER', sections_PROSPECTIVE_BUYER: ['CLAIMS'] }).success, false);
  assert.equal(PropertyBriefPrepareInputSchema.safeParse({ purpose: 'PROSPECTIVE_BUYER', sections_PROSPECTIVE_BUYER: [] }).success, false);
});
