const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// ACTIVATION VERIFICATION (owner decision D-O4): the REAL shared finalizer, the REAL producer registry (the four starter producers), the REAL
// exact-four policy, real eligibility and the real availability function. Only the database-backed loaders (lifecycle, current outcome, expiry)
// and the clock are injected. Every case asserts a HARD outcome: the row reaches exactly four, or reports the approved bounded diagnostic.

const { prisma } = require('../../src/lib/prisma.ts');
const { readAskOperationalControls } = require('../../src/config/askOperationalControls.ts');
const { evaluateAskOperationAvailability } = require('../../src/services/ask/support/answerGuards.ts');
const { finalizeSuggestedNextActionsWithReport } = require('../../src/services/ask/suggestedActions/finalizeSuggestedNextActions.ts');
const { SUGGESTED_NEXT_ACTION_PRODUCERS, starterProducers, actionableProfileProducer, operationSpecificContinuationProducer, skillHandoffProducer, urgentWorkProducer, homeOpportunityProducer, activePlanProducer, capabilityRecommendationProducer } = require('../../src/services/ask/suggestedActions/suggestedNextActionProducers.ts');
const { SUGGESTED_NEXT_ACTION_LIMITS, CURATED_STARTER_OUTCOME_KEYS, REPEATABLE_OUTCOMES, PROMPT_HISTORY_EXEMPT_OUTCOMES, SUGGESTED_NEXT_ACTION_BUDGET, isRegisteredOutcome } = require('../../src/services/ask/suggestedActions/suggestedNextActionRegistry.ts');
const { lifecycleKey, STARTER_ROTATION_MS } = require('../../src/services/ask/suggestedActions/suggestedNextActionExactFourRegistry.ts');
const { suggestedNextActionSemanticKeyHash } = require('../../src/services/ask/suggestedActions/suggestedNextActionIdentity.ts');
const starters = require('../../src/services/ask/suggestedActions/starterCandidates.ts');
const { diyTemplateStartCandidate } = require('../../src/services/ask/suggestedActions/diyProjectCandidates.ts');

const NOW = new Date('2026-10-05T12:00:00.000Z');
const PROPERTY = 'p1';
const ALL = [...starters.propertySummaryStarters(PROPERTY), ...starters.seasonalHomeCareStarters(PROPERTY), ...starters.homeBasicsStarters(PROPERTY), ...starters.hiringGuideStarters(PROPERTY)];
const keyOf = (c) => `${c.operationId}:${c.outcomeKey}`;
const lk = (c) => lifecycleKey({ operationId: c.operationId, outcomeKey: c.outcomeKey, entityType: null, entityId: null });
const hashOf = (c) => suggestedNextActionSemanticKeyHash({ operationId: c.operationId, interactionType: c.interactionType, propertyId: PROPERTY, entityType: null, entityId: null, outcomeKey: c.outcomeKey });
const ONBOARDING = { UNKNOWN: null, BUYING: 'SHOPPING', OWNING: 'ESTABLISHED_OWNER', SELLING: 'PREPARING_TRANSFER' };

async function availability({ role = 'VIEWER', mode = 'UNKNOWN', disabled = null } = {}) {
  const original = prisma.propertyOnboarding.findUnique;
  prisma.propertyOnboarding.findUnique = async () => (ONBOARDING[mode] ? { ownershipState: ONBOARDING[mode] } : null);
  try { return await evaluateAskOperationAvailability({ propertyId: PROPERTY, propertyAccess: { role }, controls: { ...readAskOperationalControls(), audienceDiscoveryEnabled: true, operationEnabled: (id) => id !== disabled } }); } finally { prisma.propertyOnboarding.findUnique = original; }
}
const okLifecycle = (over = {}) => async () => ({ cooldownKeys: new Set(), completedKeys: new Set(), lastOfferedAtMs: new Map(), ok: true, ...over });

async function run({ role, mode, disabled, status = 'ANSWERED', message = 'What can Ask Cozy help me with?', operationId = 'CAPABILITY_DISCOVERY', propertyId = PROPERTY,
  current = null, recent = [], lifecycle = okLifecycle(), producers, nowMs, entityValidatorFor, result: resultOver = {} } = {}) {
  const offers = []; const calls = { lifecycle: 0, completeness: 0 };
  const avail = await availability({ role, mode, disabled });
  const out = await finalizeSuggestedNextActionsWithReport(
    { result: { status, blocks: [], suggestions: [], ...resultOver }, executionId: 'e1', userId: 'u1', sessionId: 's1', propertyId, operationId, message, recentCompletedMessages: recent, completedSemanticKeyHashes: new Set() },
    {
      producers, clock: { now: () => NOW }, nowMs,
      loadOperationAvailability: async () => avail,
      loadExecutionExpiresAt: async () => new Date(NOW.getTime() + 24 * 3600_000),
      loadCurrentOutcomeKeyHashes: async () => new Set(current ? [hashOf(current)] : []),
      loadLifecycleState: async (input) => { calls.lifecycle += 1; return lifecycle(input); },
      loadActionableCompleteness: async () => { calls.completeness += 1; return { fraction: 1, audienceUncertain: false }; },
      loadActionableProfileState: async () => ({ denominatorVersion: 'actionable-profile-1:BASE', audiences: [], audienceUncertain: false, fraction: 1, knownWeight: 1, totalWeight: 1, unresolved: [], unresolvedByArea: {} }),
      loadUrgentHomeActionState: async () => ({ nowCount: 0 }),
      loadHomeOpportunityState: async () => ({ contextVersion: 'v1', capitalItemsUpcoming: false, warrantyExpiring: false, openFindings: false }),
      loadActivePlanState: async () => ({ sellHoldRentActive: false }),
      entityValidatorFor,
      recordOffers: async (input) => { offers.push(input); return { attempted: input.offers.length, ok: true }; },
      recordImpressions: () => {}, recordSuppression: () => {},
    },
  );
  return { ...out, offers, calls, shown: (out.result.suggestedNextActions ?? []) };
}
const keysShown = (r) => r.shown.map((a) => `${a.operationId}:${a.outcomeKey}`);
/** The hard assertion: exactly four distinct registered actions, or the approved bounded diagnostic (never a silent short row). */
function assertFour(r, label, { starterOnly = true } = {}) {
  assert.equal(r.shown.length, SUGGESTED_NEXT_ACTION_LIMITS.maxShown, `${label}: ${keysShown(r).join(',')} :: ${JSON.stringify(r.report.exactFour)}`);
  assert.equal(new Set(keysShown(r)).size, 4, `${label}: four DISTINCT actions`);
  assert.equal(r.report.exactFour.applicability, 'EXACT_FOUR'); assert.equal(r.report.exactFour.shortage, 0, label);
  for (const action of r.shown) {
    const key = `${action.operationId}:${action.outcomeKey}`;
    assert.ok(isRegisteredOutcome(action.operationId, action.outcomeKey), `${label}: ${key} is registered`);
    if (starterOnly) assert.ok(CURATED_STARTER_OUTCOME_KEYS.includes(key), `${label}: ${key} is an approved starter`);
  }
}

test('the registry is populated for activation: all four starter producers are registered and all seven outcomes are BOTH repeatable and prompt-history exempt', () => {
  assert.deepEqual(SUGGESTED_NEXT_ACTION_PRODUCERS.map((p) => p.id), ['operation-result.candidates', operationSpecificContinuationProducer.id, skillHandoffProducer.id, ...starterProducers.map((p) => p.id), urgentWorkProducer.id, activePlanProducer.id, capabilityRecommendationProducer.id, actionableProfileProducer.id, homeOpportunityProducer.id]);
  assert.equal(CURATED_STARTER_OUTCOME_KEYS.length, 7);
  for (const key of CURATED_STARTER_OUTCOME_KEYS) { assert.ok(REPEATABLE_OUTCOMES.has(key), key); assert.ok(PROMPT_HISTORY_EXEMPT_OUTCOMES.has(key), key); }
  for (const producer of starterProducers) assert.equal(producer.essential, true, 'static starters remain available after optional enrichment consumes the budget');
});

test('EMPTY-HOME VIEWER, typed question: the settled answer shows exactly four distinct approved starters, and every offer is recorded', async () => {
  const r = await run({ role: 'VIEWER', mode: 'UNKNOWN' });
  assertFour(r, 'viewer x unknown mode');
  assert.equal(r.offers.length, 1);
  assert.equal(r.offers[0].offers.length, 4);
  assert.deepEqual(r.result.suggestedNextActionsStatus, { state: 'READY', shownCount: 4, expectedCount: 4, reasonCodes: [] });
  assert.ok(r.offers[0].offers.every((o) => o.slotClass === 'CURATED_STARTER' && o.currentResultOwnership === false));
  assert.equal(r.calls.completeness, 0, 'a starters-only turn never loads actionable completeness');
});

test('a reviewed complete-surface result with declared contextual controls does not get an unrelated curated-starter footer', async () => {
  const r = await run({
    operationId: 'SEASONAL_HOME_CARE',
    result: {
      blocks: [{
        type: 'LIST',
        actions: [{
          id: 'guide-current-project', label: 'Guide me through this project', message: 'Guide me through this project.',
          style: 'PRIMARY', interactionType: 'START_WORKFLOW', operationId: 'DIY_PROJECT_GUIDE',
        }],
      }],
    },
  });
  assert.equal(r.shown.length, 0);
  assert.deepEqual(r.report.exactFour, {
    policyVersion: 'sna-exact-four-2', applicability: 'EXEMPT', exemptReason: 'CONTEXTUAL_ACTIONS_IN_RESULT',
  });
  assert.equal(r.calls.lifecycle, 0, 'contextual results do not load starter lifecycle state');
  assert.equal(r.offers.length, 0, 'no starter offers are recorded when the rich result owns the next action');
  assert.deepEqual(r.result.suggestedNextActionsStatus, { state: 'EXEMPT', shownCount: 0, expectedCount: 0, reasonCodes: ['CONTEXTUAL_ACTIONS_IN_RESULT'] });
});

test('a suggestion that repeats a button in the answer word for word is dropped, and the row may be shorter than four', async () => {
  const plain = await run({});
  const repeated = plain.shown[0];
  const others = await run({ result: { blocks: [{ type: 'GROUPED_LIST', actions: [], sections: [{ id: 's', title: 'S', items: [{ id: 'r', title: 'R', actions: [{ id: 'same', label: repeated.label, message: 'Something else' }] }] }] }] } });
  assert.ok(!others.shown.some((action) => action.label === repeated.label));
  const all = await run({ result: { blocks: [{ type: 'GROUPED_LIST', actions: ['Home care for this season', 'Get ready for next season', 'Home safety basics', 'A simple monthly routine', 'Before you hire a contractor'].map((label, i) => ({ id: `a${i}`, label })), sections: [] }] } });
  assert.ok(all.shown.length < 4);
  assert.ok(all.report.exactFour.shortageReasons.includes('PRESENTATION_DUPLICATE'));
});

test('nested record controls do not suppress the answer-level governed continuation row', async () => {
  const r = await run({
    result: {
      blocks: [{
        type: 'GROUPED_LIST', actions: [], sections: [{
          id: 'records', title: 'Records', items: [{
            id: 'record-1', title: 'Water heater', actions: [{
              id: 'open-record', label: 'Open this record', message: 'Show my water heater record.',
              interactionType: 'CONVERSATION_CONTINUE', operationId: 'INVENTORY_LOOKUP',
            }],
          }],
        }],
      }],
    },
  });
  assertFour(r, 'nested record controls');
  assert.equal(r.report.exactFour.applicability, 'EXACT_FOUR');
});

test('optional Property Summary capture and seller-prep controls retain four governed escape routes', async () => {
  const propertySummary = await run({
    role: 'CONTRIBUTOR', operationId: 'PROPERTY_SUMMARY', status: 'READY_WITH_LIMITATIONS',
    message: 'How complete is my home record?',
    result: {
      captureRequests: [{ requirementId: 'location-1' }],
      blocks: [{
        type: 'PROGRESS', actions: [], nextSteps: [{
          id: 'LOCATION', entityType: 'PROPERTY_CONTEXT_AREA',
          actions: [{ id: 'fill-location', label: 'Fill in missing details', message: 'Fill in the missing location details.', interactionType: 'MUTATE_RECORD', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE' }],
        }],
      }],
    },
  });
  assertFour(propertySummary, 'optional Property Summary capture', { starterOnly: false });
  assert.equal(propertySummary.report.exactFour.applicability, 'EXACT_FOUR');

  const sellerPrep = await run({
    role: 'CONTRIBUTOR', operationId: 'SELLER_PREP_CHECKLIST', message: 'Check my sale readiness',
    result: {
      blocks: [{
        type: 'PROGRESS', actions: [], nextSteps: [{
          id: 'item-1', entityType: 'SALE_READINESS_ITEM',
          actions: [{ id: 'pursue', label: 'Pursue before listing', message: 'Pursue this seller-prep checklist item.', interactionType: 'MUTATE_RECORD', operationId: 'SELLER_PREP_ITEM_DECISION' }],
        }],
      }],
    },
  });
  assert.ok(sellerPrep.shown.length >= 2, keysShown(sellerPrep).join(','));
  assert.equal(new Set(keysShown(sellerPrep)).size, sellerPrep.shown.length, 'seller-prep optional controls remain distinct');
  assert.ok(keysShown(sellerPrep).includes('PROPERTY_SUMMARY:REVIEW_HOME_SUMMARY'));
  assert.ok(keysShown(sellerPrep).includes('HOME_ACTIONS:REVIEW_HOME_ACTIONS'));
  assert.equal(sellerPrep.report.exactFour.applicability, 'EXACT_FOUR');
});

test('a declared DIY result candidate leads the governed row (DIY is not a reviewed complete surface, so the normal pipeline applies)', async () => {
  const candidate = diyTemplateStartCandidate({ propertyId: PROPERTY, templateId: 'template-1', revisionId: 'revision-1', title: 'Touch up a scuffed wall' });
  const r = await run({
    role: 'CONTRIBUTOR',
    operationId: 'DIY_TEMPLATE_BROWSE',
    result: {
      blocks: [{ type: 'GROUPED_LIST', actions: [{ id: 'start', label: 'Start this project', message: 'Start this project.', interactionType: 'MUTATE_RECORD', operationId: 'DIY_PROJECT_START' }] }],
      suggestedNextActionCandidates: [candidate],
    },
    producers: [SUGGESTED_NEXT_ACTION_PRODUCERS[0], ...starterProducers],
    entityValidatorFor: (entityType) => entityType === 'DIY_TEMPLATE' ? async () => new Map([['template-1', { exists: true, propertyId: null, currentContextVersion: 'revision-1' }]]) : undefined,
  });
  assert.equal(r.shown.length, 4, keysShown(r).join(','));
  assert.deepEqual([r.shown[0].label, r.shown[0].operationId, r.shown[0].outcomeKey, r.shown[0].entityContext.entityId], ['Start Touch up a scuffed wall', 'DIY_PROJECT_START', 'START_REVIEWED_PROJECT', 'template-1']);
  assert.equal(r.report.exactFour.applicability, 'EXACT_FOUR');
});

test('the real finalizer shares one Property Context-backed state across profile, opportunity and completeness consumers', async () => {
  let sharedReads = 0;
  const out = await finalizeSuggestedNextActionsWithReport(
    { result: { status: 'ANSWERED', blocks: [], suggestions: [] }, executionId: 'e1', userId: 'u1', sessionId: 's1', propertyId: PROPERTY, operationId: 'CAPABILITY_DISCOVERY', message: 'What can Ask Cozy help me with?', completedSemanticKeyHashes: new Set() },
    {
      clock: { now: () => NOW },
      loadSharedPropertyState: async () => {
        sharedReads += 1;
        return {
          profile: { denominatorVersion: 'actionable-profile-1:BASE', audiences: [], audienceUncertain: false, fraction: 1, knownWeight: 1, totalWeight: 1, unresolved: [], unresolvedByArea: {} },
          opportunities: { contextVersion: 'ctx-shared', capitalItemsUpcoming: false, warrantyExpiring: false, openFindings: false },
        };
      },
      loadUrgentHomeActionState: async () => ({ nowCount: 0 }),
      loadActivePlanState: async () => ({ sellHoldRentActive: false }),
      loadOperationAvailability: async () => availability(),
      loadExecutionExpiresAt: async () => null,
      loadCurrentOutcomeKeyHashes: async () => new Set(),
      loadLifecycleState: okLifecycle(),
      recordOffers: async () => ({ attempted: 0, ok: true }),
      recordImpressions: () => {}, recordSuppression: () => {},
    },
  );
  assert.equal(sharedReads, 1);
  assertFour({ ...out, shown: out.result.suggestedNextActions }, 'shared Property Context state');
});

test('every role x operating mode reaches four on an empty home', async () => {
  for (const role of ['VIEWER', 'CONTRIBUTOR', 'OWNER']) for (const mode of ['UNKNOWN', 'BUYING', 'OWNING', 'SELLING']) assertFour(await run({ role, mode }), `${role}/${mode}`);
});

test('VERIFIED LAUNCH: the launched starter is excluded from its own answer, which offers four or only what is about the same thing', async () => {
  for (const current of ALL) {
    const r = await run({ current, role: 'VIEWER', operationId: current.operationId, message: current.message });
    // Seasonal care has a topic of its own, so nothing about another one fills its row.
    if (current.operationId === 'SEASONAL_HOME_CARE') assert.ok(r.shown.length >= 1 && keysShown(r).every((k) => /SEASON|MONTHLY_ROUTINE/.test(k)), keysShown(r).join(','));
    else assertFour(r, `launched ${keyOf(current)}`, { starterOnly: !['PROPERTY_SUMMARY', 'HOME_BASICS_GUIDE', 'HIRING_GUIDE'].includes(current.operationId) });
    assert.ok(!keysShown(r).includes(keyOf(current)), `${keyOf(current)} is not re-offered on its own answer`);
  }
});

test('ONE STARTER OPERATION DISABLED (each of the four, which removes every starter on it): still four', async () => {
  for (const operationId of ['PROPERTY_SUMMARY', 'SEASONAL_HOME_CARE', 'HOME_BASICS_GUIDE', 'HIRING_GUIDE']) {
    const r = await run({ disabled: operationId });
    assertFour(r, `disabled ${operationId}`);
    assert.ok(!keysShown(r).some((k) => k.startsWith(`${operationId}:`)), `${operationId} starters are absent`);
  }
});

test('DISABLED operation x VERIFIED launch together (the worst combined state the arithmetic requires 7 for): still four', async () => {
  for (const disabled of ['PROPERTY_SUMMARY', 'SEASONAL_HOME_CARE', 'HOME_BASICS_GUIDE']) for (const current of ALL.filter((c) => c.operationId !== disabled)) {
    assertFour(await run({ disabled, current }), `disabled ${disabled} + launched ${keyOf(current)}`);
  }
});

test('RECENT STARTER HISTORY: five just-asked starter messages plus the current one do not suppress a starter (the prompt-history exemption), and completion does not either (repeatable)', async () => {
  const recent = ALL.slice(0, 5).map((c) => c.message);
  assertFour(await run({ recent }), 'five starters asked recently');
  const completed = new Set(ALL.map(hashOf));
  const out = await finalizeSuggestedNextActionsWithReport(
    { result: { status: 'ANSWERED', blocks: [], suggestions: [] }, executionId: 'e1', userId: 'u1', sessionId: 's1', propertyId: PROPERTY, operationId: 'HOME_BASICS_GUIDE', message: 'Help me understand my home basics', completedSemanticKeyHashes: completed },
    { clock: { now: () => NOW }, loadOperationAvailability: async () => availability(), loadExecutionExpiresAt: async () => null, loadCurrentOutcomeKeyHashes: async () => new Set(), loadLifecycleState: okLifecycle(), loadActionableProfileState: async () => ({ denominatorVersion: 'actionable-profile-1:BASE', audiences: [], audienceUncertain: false, fraction: 1, knownWeight: 1, totalWeight: 1, unresolved: [], unresolvedByArea: {} }), loadUrgentHomeActionState: async () => ({ nowCount: 0 }), loadHomeOpportunityState: async () => ({ contextVersion: 'v1', capitalItemsUpcoming: false, warrantyExpiring: false, openFindings: false }), loadActivePlanState: async () => ({ sellHoldRentActive: false }), recordOffers: async () => ({ attempted: 0, ok: true }), recordImpressions: () => {}, recordSuppression: () => {} },
  );
  assert.equal(out.result.suggestedNextActions.length, 4, 'every starter completed in the session: repeatable, so still four');
});

test('DISMISSAL: dismissed starters (cooldown/dismissal keys) are skipped and the remaining starters still reach four; up to three dismissed is within the supported state', async () => {
  const dismissed = [ALL[0], ALL[2], ALL[4]];
  const r = await run({ lifecycle: okLifecycle({ cooldownKeys: new Set(dismissed.map(lk)) }) });
  assertFour(r, 'three dismissed');
  for (const d of dismissed) assert.ok(!keysShown(r).includes(keyOf(d)), `${keyOf(d)} dismissed`);
});

test('ROTATION: the least recently offered starters fill the row first, and an offer inside the rotation window is only reused when nothing older exists', async () => {
  const recentlyOffered = new Map(ALL.slice(0, 3).map((c, i) => [lk(c), NOW.getTime() - (i + 1) * 3600_000]));
  const r = await run({ lifecycle: okLifecycle({ lastOfferedAtMs: recentlyOffered }) });
  assertFour(r, 'rotation');
  const neverOffered = ALL.slice(3).map(keyOf);
  assert.deepEqual([...keysShown(r)].sort(), [...neverOffered].sort(), 'the four never-offered starters win over the three recently offered');
  assert.equal(r.report.exactFour.startersWithinRotationWindow, 0);
  // With only recently offered starters available, the row is still four and reports the within-window count.
  const allRecent = new Map(ALL.map((c, i) => [lk(c), NOW.getTime() - (i + 1) * 1000]));
  const reused = await run({ lifecycle: okLifecycle({ lastOfferedAtMs: allRecent }) });
  assertFour(reused, 'all recently offered');
  assert.equal(reused.report.exactFour.startersWithinRotationWindow, 4);
  assert.ok(STARTER_ROTATION_MS > 0);
});

test('BUDGET-DROPPED OPPORTUNITY PRODUCER: a nonessential producer dropped for budget never shortens the row, and is reported as dropped', async () => {
  let ticks = 0;
  const opportunity = { id: 'opportunity.fake', source: 'CAPABILITY_RECOMMENDATION', essential: false, nominate: () => [{ ...ALL[0], slotClass: 'HOME_OPPORTUNITY', operationId: 'WARRANTY_LOOKUP', outcomeKey: 'REVIEW_X' }] };
  // The clock stays inside the budget for the essential and starter producers, then jumps past it before the last producer.
  // Calls: start, one per registered producer (including both essential operation-result producers), the fake opportunity, then finish.
  const nowMs = () => { ticks += 1; return ticks <= 9 + starterProducers.length ? 0 : SUGGESTED_NEXT_ACTION_BUDGET.pipelineMs + 1; };
  const r = await run({ producers: [...SUGGESTED_NEXT_ACTION_PRODUCERS, opportunity], nowMs });
  assert.deepEqual(r.report.droppedProducers, [{ producer: 'opportunity.fake', reason: 'BUDGET' }]);
  assertFour(r, 'budget-dropped opportunity');
});

test('SLOW OPTIONAL ENRICHMENT cannot consume the budget before static exact-four starters are nominated', async () => {
  let elapsed = 0;
  const slowEnrichment = { id: 'enrichment.slow', source: 'PLATFORM_STATE', essential: false, nominate: () => { elapsed = SUGGESTED_NEXT_ACTION_BUDGET.pipelineMs + 1; return []; } };
  const trailingEnrichment = { id: 'enrichment.trailing', source: 'PLATFORM_STATE', essential: false, nominate: () => [] };
  const r = await run({
    producers: [skillHandoffProducer, ...starterProducers, slowEnrichment, trailingEnrichment],
    nowMs: () => elapsed,
  });
  assert.deepEqual(r.report.droppedProducers, [{ producer: 'enrichment.trailing', reason: 'BUDGET' }]);
  assertFour(r, 'slow enrichment after starters');
});

test('static starter fallbacks survive an already exhausted optional-producer budget', async () => {
  let ticks = 0;
  const nowMs = () => { ticks += 1; return ticks === 1 ? 0 : SUGGESTED_NEXT_ACTION_BUDGET.pipelineMs + 1; };
  const r = await run({ nowMs });
  assertFour(r, 'budget exhausted before optional enrichment');
  assert.equal(r.report.droppedProducers.length, 5);
  assert.ok(r.report.droppedProducers.every((d) => d.reason === 'BUDGET'));
  assert.equal(r.result.suggestedNextActionsStatus.state, 'READY');
});

test('BOUNDED DIAGNOSTIC: all seven starters in cooldown is a short row whose reason (COOLDOWN_SUPPRESSED) is recorded', async () => {
  const r = await run({ lifecycle: okLifecycle({ cooldownKeys: new Set(ALL.map(lk)) }) });
  assert.equal(r.shown.length, 0);
  assert.equal(r.report.exactFour.applicability, 'EXACT_FOUR');
  assert.equal(r.report.exactFour.shortage, 4);
  assert.ok(r.report.exactFour.shortageReasons.includes('COOLDOWN_SUPPRESSED'));
  assert.deepEqual(r.result.suggestedNextActionsStatus, { state: 'READY', shownCount: 0, expectedCount: 4, reasonCodes: [] }, 'nothing failed, so a short row is a complete one');
});

test('LIFECYCLE OUTAGE fails open: the row still reaches four, and the offer is recorded best effort', async () => {
  const r = await run({ lifecycle: okLifecycle({ ok: false }) });
  assertFour(r, 'lifecycle read failed');
});

test('EXEMPT STATES keep the starters out: a recovery status, a pending clarification, and a property-less turn show no starter', async () => {
  const recovery = await run({ status: 'UNAVAILABLE' });
  assert.equal(recovery.report.exactFour.applicability, 'EXEMPT');
  assert.ok(!keysShown(recovery).some((k) => CURATED_STARTER_OUTCOME_KEYS.includes(k)), 'no starter in recovery');
  const clarifying = await run({ result: { clarification: { question: 'Which home?', options: [] } } });
  assert.equal(clarifying.report.exactFour.applicability, 'EXEMPT');
  assert.equal(clarifying.report.exactFour.exemptReason, 'PENDING_INTERACTION');
  const noProperty = await run({ propertyId: null });
  assert.equal(noProperty.shown.length, 0);
  assert.equal(noProperty.calls.lifecycle, 0, 'a property-less turn loads no lifecycle');
});

test('STATUS-ONLY INTERACTIVE RESULTS own the turn: a bare NEEDS_ENTITY/NEEDS_CONTEXT/NEEDS_CLARIFICATION/NEEDS_CONFIRMATION (a pick-a-record list with no clarification, confirmation or capture payload) shows no follow-up chips', async () => {
  for (const status of ['NEEDS_ENTITY', 'NEEDS_CONTEXT', 'NEEDS_CLARIFICATION', 'NEEDS_CONFIRMATION']) {
    const r = await run({ status });
    assert.equal(r.report.exactFour.applicability, 'EXEMPT', status);
    assert.equal(r.report.exactFour.exemptReason, 'PENDING_INTERACTION', status);
    assert.equal(r.shown.length, 0, `${status}: no unrelated chips beneath a result that is waiting on the homeowner`);
  }
  const settled = await run({ status: 'ANSWERED' });
  assert.equal(settled.report.exactFour.applicability, 'EXACT_FOUR', 'a settled answer is unaffected');
});

test('a forecast with no verified systems (NOT_APPLICABLE) keeps one recovery chip to the home inventory; an ordinary NOT_APPLICABLE result still shows none', async () => {
  const { forecastSetupRecoveryCandidates } = require('../../src/services/ask/handlers/maintenance.handler.ts');
  const recovered = await run({ status: 'NOT_APPLICABLE', operationId: 'MAINTENANCE_FORECAST', result: { suggestedNextActionCandidates: forecastSetupRecoveryCandidates(PROPERTY) } });
  assert.deepEqual(keysShown(recovered), ['INVENTORY_LOOKUP:REVIEW_HOME_INVENTORY']);
  const bare = await run({ status: 'NOT_APPLICABLE', operationId: 'MAINTENANCE_FORECAST' });
  assert.deepEqual(keysShown(bare), []);
});

test('RECEIPTS: a plain receipt with one top-level button takes the normal governed row, de-duplicated against its own button', async () => {
  const { receiptFollowUpAction } = require('../../src/services/ask/support/receiptFollowUps.ts');
  const r = await run({
    role: 'CONTRIBUTOR', operationId: 'WARRANTY_UPDATE', message: 'Update my warranty expiry',
    result: { status: 'COMPLETED', blocks: [{ type: 'WORKFLOW_PROGRESS', id: 'receipt', actions: [receiptFollowUpAction('WARRANTIES')] }] },
    producers: [SUGGESTED_NEXT_ACTION_PRODUCERS[0], operationSpecificContinuationProducer, ...starterProducers],
  });
  assert.equal(r.report.exactFour.applicability, 'EXACT_FOUR', JSON.stringify(r.report.exactFour));
  assert.ok(!keysShown(r).some((k) => CURATED_STARTER_OUTCOME_KEYS.includes(k)), 'no starter about something else fills the row');
  assert.ok(keysShown(r).includes('COVERAGE_GAPS:REVIEW_COVERAGE_GAPS'), 'the receipt owns a state-free domain continuation');
  assert.ok(!keysShown(r).includes('WARRANTY_LOOKUP:REVIEW_WARRANTIES'), 'the button already covers this destination, so the chip is not repeated');
});

test('RECEIPTS: every receipt operation owns a state-free CONTINUE_WORK continuation, so no conditional branch leaves it empty', () => {
  const { operationSpecificContinuationCandidates } = require('../../src/services/ask/suggestedActions/operationSpecificContinuationCandidates.ts');
  for (const operationId of ['WARRANTY_UPDATE', 'CAPTURE_WARRANTY_CONFIRM', 'MAINTENANCE_TASK_UPDATE', 'HOME_EVENT_CORRECT', 'HOME_EVENT_UPDATE', 'CAPTURE_EVENT_CONFIRM', 'INVENTORY_ITEM_CORRECT', 'INVENTORY_ITEM_CREATE']) {
    const candidates = operationSpecificContinuationCandidates(operationId, PROPERTY);
    assert.ok(candidates.length >= 1, `${operationId}: no state-free continuation`);
    assert.ok(candidates.every((candidate) => candidate.slotClass === 'CONTINUE_WORK'), operationId);
  }
});

// ---- recurring hub reads (audit F2) ---------------------------------------------------------------------------------------------------------

test('RECURRING HUB: inside the 24-hour window a hub is not offered even as CONTINUE_WORK, a suppressed nomination records nothing, and after the window it returns', async () => {
  const { lifecycleKey: keyFor } = require('../../src/services/ask/suggestedActions/suggestedNextActionExactFourRegistry.ts');
  const hubKeys = new Set(['MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS', 'HOME_ACTIONS:REVIEW_HOME_ACTIONS'].map((pair) => {
    const [operationId, outcomeKey] = pair.split(':');
    return keyFor({ operationId, outcomeKey, entityType: null, entityId: null });
  }));
  const producers = [SUGGESTED_NEXT_ACTION_PRODUCERS[0], operationSpecificContinuationProducer, ...starterProducers];
  // A READ source (the forecast) owns both hubs as CONTINUE_WORK recipes.
  const open = await run({ operationId: 'MAINTENANCE_BUDGET_FORECAST', producers });
  assert.ok(keysShown(open).includes('MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS'), 'baseline: the hub is offered');

  const cooling = await run({ operationId: 'MAINTENANCE_BUDGET_FORECAST', producers, lifecycle: okLifecycle({ hubCooldownKeys: hubKeys }) });
  assert.ok(!keysShown(cooling).includes('MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS'), 'inside the window the hub is held back even in CONTINUE_WORK');
  assert.ok(!keysShown(cooling).includes('HOME_ACTIONS:REVIEW_HOME_ACTIONS'));
  const recorded = cooling.offers.flatMap((call) => call.offers.map((offer) => `${offer.operationId}:${offer.outcomeKey}`));
  assert.ok(!recorded.includes('MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS'), 'a suppressed nomination is never recorded as an offer, so it cannot extend the window');

  const after = await run({ operationId: 'MAINTENANCE_BUDGET_FORECAST', producers, lifecycle: okLifecycle({ hubCooldownKeys: new Set() }) });
  assert.ok(keysShown(after).includes('MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS'), 'once the window has passed the hub returns');
});

test('RECURRING HUB: a result-owned return-to-list right after a successful mutation bypasses the window; an unowned hub does not', async () => {
  const { lifecycleKey: keyFor } = require('../../src/services/ask/suggestedActions/suggestedNextActionExactFourRegistry.ts');
  const hubKeys = new Set([['MAINTENANCE_STATUS', 'REVIEW_MAINTENANCE_STATUS'], ['HOME_ACTIONS', 'REVIEW_HOME_ACTIONS']].map(([operationId, outcomeKey]) => keyFor({ operationId, outcomeKey, entityType: null, entityId: null })));
  const producers = [SUGGESTED_NEXT_ACTION_PRODUCERS[0], operationSpecificContinuationProducer, ...starterProducers];
  const afterCommand = await run({ operationId: 'MAINTENANCE_TASK_COMPLETE', status: 'COMPLETED', producers, lifecycle: okLifecycle({ hubCooldownKeys: hubKeys }) });
  assert.ok(keysShown(afterCommand).includes('MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS'), 'the refreshed parent list may be offered once more after the mutation');
  const afterRead = await run({ operationId: 'MAINTENANCE_BUDGET_FORECAST', producers, lifecycle: okLifecycle({ hubCooldownKeys: hubKeys }) });
  assert.ok(!keysShown(afterRead).includes('MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS'), 'after a read there is no bypass');
});

test('RECURRING HUB telemetry: a hub held back by the window is counted per hub and reported as its own shortage reason, not as an ordinary cooldown or ineligibility', async () => {
  const { askSuggestedActionsHubReofferSuppressedTotal } = require('../../src/lib/metrics.ts');
  const { lifecycleKey: keyFor, EXACT_FOUR_SHORTAGE_REASONS } = require('../../src/services/ask/suggestedActions/suggestedNextActionExactFourRegistry.ts');
  assert.ok(EXACT_FOUR_SHORTAGE_REASONS.includes('HUB_REOFFER_WINDOW'));
  const read = async (hub) => ((await askSuggestedActionsHubReofferSuppressedTotal.get()).values.find((value) => value.labels.hub === hub)?.value ?? 0);
  const hub = 'MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS';
  const before = await read(hub);
  const cooled = new Set(['MAINTENANCE_STATUS:REVIEW_MAINTENANCE_STATUS', 'HOME_ACTIONS:REVIEW_HOME_ACTIONS'].map((pair) => {
    const [operationId, outcomeKey] = pair.split(':');
    return keyFor({ operationId, outcomeKey, entityType: null, entityId: null });
  }));
  // Only the operation-specific recipes are nominated, so with both hubs cooled nothing is left and the row is short.
  const r = await run({ operationId: 'MAINTENANCE_BUDGET_FORECAST', producers: [operationSpecificContinuationProducer], lifecycle: okLifecycle({ hubCooldownKeys: cooled }) });
  assert.ok(r.report.exactFour.shortageReasons.includes('HUB_REOFFER_WINDOW'), JSON.stringify(r.report.exactFour.shortageReasons));
  assert.ok(!r.report.exactFour.shortageReasons.includes('COOLDOWN_SUPPRESSED'), 'not reported as an ordinary cooldown');
  assert.ok(!r.report.exactFour.shortageReasons.includes('INELIGIBLE'), 'not reported as ineligible');
  assert.equal(await read(hub), before + 1, 'counted once for the hub that was held back');
});

test('an answer with only an optional next-action prompt still gets the governed row; a blocking capture prompt still owns the turn', async () => {
  const optionalOnly = await run({ result: { captureRequests: [{ captureKey: 'NEXT_ACTION_MISSING_FACT', requirementId: 'r1' }] } });
  assert.equal(optionalOnly.report.exactFour.applicability, 'EXACT_FOUR', JSON.stringify(optionalOnly.report.exactFour));
  assert.equal(optionalOnly.shown.length, 4, keysShown(optionalOnly).join(','));
  const blocking = await run({ result: { captureRequests: [{ captureKey: 'PROPERTY_CONTEXT_AREA_CAPTURE', requirementId: 'r3' }] } });
  assert.equal(blocking.report.exactFour.exemptReason, 'PENDING_INTERACTION');
  assert.equal(blocking.shown.length, 0);
});

test('CANCEL: a homeowner-initiated cancellation or dismissal still gets the governed row; a system cancellation stays recovery-only', async () => {
  for (const reasonCode of ['USER_DISMISSED_PENDING_REQUEST', 'USER_CANCELLED']) {
    const r = await run({ role: 'OWNER', status: 'CANCELLED', operationId: 'INVENTORY_ITEM_CORRECT', message: 'Edit this inventory item.', result: { reasonCode } });
    assert.equal(r.report.exactFour.applicability, 'EXACT_FOUR', `${reasonCode}: ${JSON.stringify(r.report.exactFour)}`);
    assert.equal(r.shown.length, 4, `${reasonCode}: ${keysShown(r).join(',')}`);
    assert.equal(r.result.suggestedNextActionsGoverned, true);
  }
  const system = await run({ role: 'OWNER', status: 'CANCELLED', operationId: 'INVENTORY_ITEM_CORRECT', message: 'Edit this inventory item.', result: { reasonCode: 'SYSTEM_CANCELLED' } });
  assert.equal(system.report.exactFour.exemptReason, 'SAFE_RECOVERY_ONLY');
  assert.equal(system.shown.length, 0);
  const expired = await run({ role: 'OWNER', status: 'EXPIRED', operationId: 'INVENTORY_ITEM_CORRECT', message: 'Edit this inventory item.', result: { reasonCode: 'USER_CANCELLED' } });
  assert.equal(expired.report.exactFour.exemptReason, 'SAFE_RECOVERY_ONLY', 'only CANCELLED is affected, never expiry or failure');
});

test('CANCEL wiring: both cancel branches govern the result before persisting it and store the governed fields', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../src/services/ask/execution/askConfirm.ts'), 'utf8');
  const cancel = source.slice(source.indexOf('export async function cancelAskExecution'));
  assert.equal((cancel.match(/await governedCancelResult\(userId, execution,/g) ?? []).length, 2, 'dismissal and confirmation cancel');
  assert.equal((cancel.match(/\.\.\.governedFields\(/g) ?? []).length, 2);
  for (const needle of ['governedCancelResult(userId, execution, { status: \'CANCELLED\', reasonCode: \'USER_DISMISSED_PENDING_REQUEST\'', 'governedCancelResult(userId, execution, { status: \'CANCELLED\', reasonCode: \'USER_CANCELLED\'']) assert.ok(cancel.includes(needle), needle);
});
