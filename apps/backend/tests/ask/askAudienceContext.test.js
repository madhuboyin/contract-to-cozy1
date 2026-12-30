const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const { resolveAskAudienceContext } = require('../../src/services/ask/askAudienceContext.ts');
const { evaluateAskAudienceApplicability, getAskAudiencePolicy, isAskOperationDiscoverableForAudience, validateAskAudiencePolicies } = require('../../src/services/ask/askAudiencePolicy.ts');
const { applyAskAudiencePresentation } = require('../../src/services/ask/askAudiencePresentation.ts');
const { propertyScopeForAskRouting, resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');

test('effective audience context keeps authorization and lifecycle dimensions distinct', () => {
  const journeyContext = {
    propertyId: 'property-1', ownershipState: 'UNDER_CONTRACT', operatingMode: 'BUYING',
    entryPath: 'BUYER', propertyOrigin: null, contextVersion: 'journey-v2', capturedAt: null,
  };
  const primary = resolveAskAudienceContext({
    accountRole: 'HOMEOWNER',
    propertyAccess: { propertyId: 'property-1', role: 'OWNER', isPrimaryOwner: true },
    journeyContext,
    observedAt: '2026-08-14T12:00:00.000Z',
  });
  assert.deepEqual(primary, {
    schemaVersion: '1.0', accountRole: 'HOMEOWNER', householdRole: 'OWNER',
    ownershipState: 'UNDER_CONTRACT', operatingMode: 'BUYING', propertyRelationship: 'PRIMARY_OWNER',
    entryPath: 'BUYER', sourceVersion: 'journey-v2', observedAt: '2026-08-14T12:00:00.000Z',
  });

  const member = resolveAskAudienceContext({
    accountRole: 'HOMEOWNER',
    propertyAccess: { propertyId: 'property-1', role: 'VIEWER', isPrimaryOwner: false },
  });
  assert.equal(member.propertyRelationship, 'HOUSEHOLD_MEMBER');
  assert.equal(member.ownershipState, 'UNKNOWN');
  assert.equal(member.operatingMode, 'UNKNOWN');
});

test('semantic discovery excludes lifecycle-inapplicable and unauthorized operations before classification', () => {
  assert.equal(isAskOperationDiscoverableForAudience({
    operationId: 'REFINANCE_ANALYSIS', accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode: 'BUYING',
  }), false);
  assert.equal(isAskOperationDiscoverableForAudience({
    operationId: 'REFINANCE_ANALYSIS', accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode: 'OWNING',
  }), true);
  assert.equal(isAskOperationDiscoverableForAudience({
    operationId: 'HOUSEHOLD_INVITATION', accountRole: 'HOMEOWNER', householdRole: 'VIEWER', operatingMode: 'OWNING',
  }), false);
  assert.equal(isAskOperationDiscoverableForAudience({
    operationId: 'MAINTENANCE_STATUS', accountRole: 'HOMEOWNER', householdRole: 'VIEWER', operatingMode: 'BUYING',
  }), true);
});

test('buyer-closing operations have complete BUYING-only audience policies', () => {
  const buyerOperations = [
    'BUYER_PLAN_STATUS', 'BUYER_DEADLINES', 'BUYER_DOCUMENT_READINESS', 'BUYER_INSPECTION_REVIEW',
    'BUYER_TASK_COMPLETE', 'BUYER_TASK_CREATE', 'BUYER_TASK_UPDATE', 'BUYER_MOVE_STATUS',
    'BUYER_FINANCING_READINESS', 'BUYER_TITLE_ESCROW_READINESS', 'BUYER_WALKTHROUGH_READINESS',
    'BUYER_DISCLOSURE_FUNDS_READINESS', 'BUYER_CLOSING_DAY_READINESS', 'BUYER_CONTRACT_TIMELINE',
    'BUYER_NEGOTIATION_READINESS', 'BUYER_COST_READINESS', 'BUYER_FINDING_DISPOSITION',
    'BUYER_LIFECYCLE_UPDATE',
  ];

  assert.deepEqual(validateAskAudiencePolicies(), []);
  for (const operationId of buyerOperations) {
    const policy = getAskAudiencePolicy(operationId);
    assert.deepEqual(policy.eligibleOperatingModes, ['BUYING'], operationId);
    assert.equal(evaluateAskAudienceApplicability({
      policy, accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode: 'BUYING', purpose: 'EXECUTION',
    }).allowed, true, operationId);
    assert.equal(isAskOperationDiscoverableForAudience({
      operationId, accountRole: 'HOMEOWNER', householdRole: 'OWNER', operatingMode: 'OWNING',
    }), false, operationId);
  }
});

test('safety routing removes untrusted property scope before authorization-dependent work', () => {
  const emergency = resolveAskRoutingCascade('I smell gas and feel dizzy. What should I do?');
  assert.equal(emergency.stage, 'SAFETY');
  assert.equal(propertyScopeForAskRouting(emergency, 'property-not-authorized'), null);

  const ordinary = resolveAskRoutingCascade('What maintenance is due?');
  assert.notEqual(ordinary.stage, 'SAFETY');
  assert.equal(propertyScopeForAskRouting(ordinary, 'property-1'), 'property-1');
});

test('unknown journey context does not block authorized maintenance workflows', () => {
  for (const operationId of [
    'MAINTENANCE_STATUS',
    'MAINTENANCE_TASK_CREATE',
    'MAINTENANCE_TASK_COMPLETE',
    'MAINTENANCE_TASK_UPDATE',
    'HOME_DEADLINE_MONITOR',
  ]) {
    const policy = getAskAudiencePolicy(operationId);
    const decision = evaluateAskAudienceApplicability({
      policy,
      accountRole: 'HOMEOWNER',
      householdRole: 'CONTRIBUTOR',
      operatingMode: 'UNKNOWN',
      purpose: 'EXECUTION',
    });

    assert.equal(decision.allowed, true, operationId);
    assert.equal(decision.outcome, 'APPLICABLE_GENERAL', operationId);
    assert.equal(decision.reasonCode, 'ASK_AUDIENCE_GENERAL_GUIDANCE', operationId);
    assert.equal(policy.journeyPresentation, 'NEUTRAL', operationId);
  }
});

test('unknown journey context does not block factual ownership-cost reads', () => {
  const policy = getAskAudiencePolicy('OWNERSHIP_COSTS');
  const decision = evaluateAskAudienceApplicability({
    policy,
    accountRole: 'HOMEOWNER',
    householdRole: 'VIEWER',
    operatingMode: 'UNKNOWN',
    purpose: 'EXECUTION',
  });

  assert.equal(decision.allowed, true);
  assert.equal(decision.outcome, 'APPLICABLE_GENERAL');
  assert.equal(decision.reasonCode, 'ASK_AUDIENCE_GENERAL_GUIDANCE');
});

test('maintenance task creation still enforces the contributor role floor', () => {
  const decision = evaluateAskAudienceApplicability({
    policy: getAskAudiencePolicy('MAINTENANCE_TASK_CREATE'),
    accountRole: 'HOMEOWNER',
    householdRole: 'VIEWER',
    operatingMode: 'UNKNOWN',
    purpose: 'EXECUTION',
  });

  assert.equal(decision.allowed, false);
  assert.equal(decision.outcome, 'INAPPLICABLE_BLOCK');
  assert.equal(decision.reasonCode, 'ASK_PERMISSION_REQUIRED');
});

test('audience presentation removes protected preference values for non-owner roles', () => {
  const result = {
    status: 'ANSWERED', reasonCode: 'TEST', suggestions: [],
    blocks: [
      { type: 'PREFERENCE_REFERENCE', id: 'private', title: 'Private plan', preferenceKey: 'PRIVATE', summary: 'Secret value', visibility: 'PRIVATE', confirmedAt: null, expiresAt: null },
      { type: 'PREFERENCE_REFERENCE', id: 'owner', title: 'Owner plan', preferenceKey: 'OWNER', summary: 'Owner value', visibility: 'OWNER_ONLY', confirmedAt: null, expiresAt: null },
      { type: 'PREFERENCE_REFERENCE', id: 'household', title: 'Household plan', preferenceKey: 'HOUSEHOLD', summary: 'Household summary', visibility: 'HOUSEHOLD_SUMMARY', confirmedAt: null, expiresAt: null },
    ],
  };
  const viewer = applyAskAudiencePresentation({ result, householdRole: 'VIEWER', journeyContext: null });
  assert.deepEqual(viewer.blocks.filter((block) => block.type === 'PREFERENCE_REFERENCE').map((block) => block.id), ['household']);
  assert.equal(JSON.stringify(viewer).includes('Secret value'), false);
  assert.equal(JSON.stringify(viewer).includes('Owner value'), false);

  const contributor = applyAskAudiencePresentation({ result, householdRole: 'CONTRIBUTOR', journeyContext: null });
  assert.deepEqual(contributor.blocks.filter((block) => block.type === 'PREFERENCE_REFERENCE').map((block) => block.id), ['household']);

  const owner = applyAskAudiencePresentation({ result, householdRole: 'OWNER', journeyContext: null });
  assert.deepEqual(owner.blocks.filter((block) => block.type === 'PREFERENCE_REFERENCE').map((block) => block.id), ['owner', 'household']);
});

test('journey-neutral workflows do not add lifecycle copy or a journey-correction CTA', () => {
  const result = {
    status: 'NEEDS_CONTEXT', reasonCode: 'MAINTENANCE_TASK_INPUT_REQUIRED', suggestions: [],
    blocks: [{ type: 'SUMMARY', id: 'maintenance-create-input', title: 'Add the task details', body: 'Nothing has been created yet.', tone: 'DEFAULT', actions: [] }],
  };
  const presented = applyAskAudiencePresentation({
    result,
    householdRole: 'CONTRIBUTOR',
    propertyId: 'property-1',
    journeyContext: null,
    lifecycleFramingEnabled: false,
  });

  assert.equal(presented.blocks.length, 1);
  assert.equal(presented.blocks[0].body, 'Nothing has been created yet.');
  assert.deepEqual(presented.blocks[0].actions, []);
  assert.equal(presented.parameters.audiencePresentation.journeyCorrectionOffered, false);
});

test('property completeness presents lifecycle framing as a key point instead of rebuilding a paragraph', () => {
  const result = {
    status: 'ANSWERED', reasonCode: 'PROPERTY_SUMMARY', suggestions: [],
    blocks: [{
      type: 'SUMMARY', id: 'property-summary', title: 'Main’s property details are 100% complete', body: 'Fallback summary.', tone: 'DEFAULT', actions: [],
      bullets: [
        { label: 'Property details', body: 'The available Property Context is complete and current.' },
        { label: 'What the score covers', body: 'Governed property facts.' },
        { label: 'Broader home record', body: 'Rooms and records are tracked separately.' },
      ],
    }],
  };
  const presented = applyAskAudiencePresentation({
    result,
    householdRole: 'OWNER',
    journeyContext: { propertyId: 'property-1', ownershipState: 'RECENT_OWNER', operatingMode: 'OWNING', entryPath: null, propertyOrigin: null, contextVersion: 'journey-v2', capturedAt: null },
  });

  assert.deepEqual(presented.blocks[0].bullets.map((bullet) => bullet.label), ['Guidance focus', 'Property details', 'What the score covers', 'Broader home record']);
  assert.match(presented.blocks[0].bullets[0].body, /recent/i);
  assert.equal(presented.blocks[0].body, 'Fallback summary.');
});

// ---- RECALL_REVIEW: explicit all-mode viewer policy (exact-four urgent-work launch) -----------------------------------------------

test('RECALL_REVIEW has an explicit all-mode, viewer-floor, discoverable audience policy that matches its previous implicit behavior', () => {
  const { getAskAudiencePolicy, evaluateAskAudienceApplicability, isAskOperationDiscoverableForAudience, validateAskAudiencePolicies } = require('../../src/services/ask/askAudiencePolicy.ts');
  const { getAskOperationDefinition } = require('../../src/services/ask/askOperationRegistry.ts');
  const { getSkillForOperation } = require('../../src/services/skills/skillRegistry.ts');
  const policy = getAskAudiencePolicy('RECALL_REVIEW');
  assert.ok(policy, 'an explicit policy exists');
  assert.deepEqual([...policy.eligibleOperatingModes].sort(), ['BUYING', 'OWNING', 'SELLING', 'UNKNOWN']);
  assert.equal(policy.minimumHouseholdRole, getAskOperationDefinition('RECALL_REVIEW').propertyRoleFloor, 'no weaker or stronger than the operation floor');
  assert.equal(policy.minimumHouseholdRole, 'VIEWER');
  assert.equal(policy.discoveryBehavior, 'SHOW');
  // Allowed for every mode, for a viewer: the same outcome absence produced.
  for (const operatingMode of ['UNKNOWN', 'BUYING', 'OWNING', 'SELLING']) {
    const decision = evaluateAskAudienceApplicability({ policy, accountRole: 'HOMEOWNER', householdRole: 'VIEWER', operatingMode, purpose: 'EXECUTION' });
    assert.equal(decision.allowed, true, operatingMode);
    assert.equal(isAskOperationDiscoverableForAudience({ operationId: 'RECALL_REVIEW', accountRole: 'HOMEOWNER', householdRole: 'VIEWER', operatingMode }), true, operatingMode);
  }
  // It is still skill-less, so execution does not evaluate it today; the entry is documentation plus protection against a later skill addition.
  assert.equal(getSkillForOperation('RECALL_REVIEW'), undefined);
  assert.deepEqual(validateAskAudiencePolicies(), [], 'the policy set still validates');
});

test('the ownership-stage sentence frames guidance and decisions, not lookups or limitation answers', () => {
  const { applyAskAudiencePresentation } = require('../../src/services/ask/askAudiencePresentation.ts');
  const summary = () => ({ status: 'ANSWERED', blocks: [{ type: 'SUMMARY', id: 's', title: 'T', body: 'Body text.', tone: 'DEFAULT', actions: [] }], suggestions: [] });
  const present = (operationId, result = summary(), ownershipState = 'RECENT_OWNER') => applyAskAudiencePresentation({
    result, householdRole: 'OWNER', journeyContext: { ownershipState, operatingMode: 'MAINTAIN' }, propertyId: 'p1', lifecycleFramingEnabled: true, operationId,
  }).blocks[0].body;
  assert.match(present('REPLACEMENT_GUIDANCE'), /recent/i);
  assert.match(present('GROUNDED_GUIDANCE'), /recent/i);
  assert.equal(present('REPLACEMENT_GUIDANCE', summary(), 'ESTABLISHED_OWNER'), 'Body text.', 'the usual case adds nothing');
  assert.equal(present('INVENTORY_LOOKUP'), 'Body text.');
  assert.equal(present('REPLACEMENT_GUIDANCE', { ...summary(), status: 'READY_WITH_LIMITATIONS', reasonCode: 'ASK_NO_SUPPORTED_CLAIM' }), 'Body text.');
});
