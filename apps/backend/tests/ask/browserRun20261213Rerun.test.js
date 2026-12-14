// Browser re-run 2026-12-13 (docs/operations/ASK_COZY_BROWSER_RUN_2026-12-13.md §9–§10): the prompts still failing on prod after batches 1–6.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { extractMaintenanceTaskTitle } = require('../../src/services/ask/askMaintenanceTaskInput.ts');
const { namedMonthDueDate, maintenanceCalmCopy } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { dataPointReadGrammarAgreement, savedResultsGrammarAgreement } = require('../../src/services/ask/semantic/legacyGrammarAgreement.ts');
const { namedItemPhrase } = require('../../src/services/ask/support/domainHelpers.ts');
const { parseCrossDomainSemanticRequest } = require('../../src/services/ask/semantic/crossDomain/crossDomainPlanBuilder.ts');
const { lifespanLead, guidanceScopeBlock } = require('../../src/services/ask/handlers/miscHandlers.handler.ts');
const { plantTypedConstraints } = require('../../src/services/ask/handlers/plantRecommendations.handler.ts');
const { quoteScopeFromMessage } = require('../../src/services/ask/handlers/quotes.handler.ts');
const { TAX_PAYMENT_STATUS_QUESTION } = require('../../src/services/ask/handlers/dataPointRead.handler.ts');
const { validateCommandPreviewAdmission } = require('../../src/services/ask/semantic/containment/commandPreviewAdmission.ts');

const decide = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true, classifierEnabled: true, embeddingRetrievalEnabled: true, propertyId: 'p' });

test('routing: prompts that dead-ended, misrouted or were refused now reach their operation deterministically', () => {
  const expected = {
    "What's still working?": 'HOME_STATUS_BOARD',
    'i need to schedule a chimney sweep': 'MAINTENANCE_TASK_CREATE',
    'create a reminder for checking the smoke alarms in april': 'MAINTENANCE_TASK_CREATE',
    'just replaced the smoke detector batteries': 'MAINTENANCE_TASK_COMPLETE',
    'done with the dryer vent cleaning': 'MAINTENANCE_TASK_COMPLETE',
    'what is likely to need service in the next year': 'MAINTENANCE_FORECAST',
    'what repairs should i expect soon': 'MAINTENANCE_FORECAST',
    'forecast of home system upkeep': 'MAINTENANCE_FORECAST',
    'are other insurers better than mine': 'COVERAGE_COMPARISON_STATUS',
    'begin claim hail damage': 'CLAIM_FILE',
    'show registered insights': 'INTELLIGENCE_ENVELOPE_QUERY',
    'what insights do you have about my home': 'INTELLIGENCE_ENVELOPE_QUERY',
    'track rates': 'REFINANCE_RATE_MONITOR',
    'suggest houseplants for a room': 'ROOM_PLANT_RECOMMENDATIONS',
    'give my son access to the house': 'HOUSEHOLD_INVITATION',
    'make a step by step plan for my kitchen repair': 'GUIDANCE_JOURNEY_CREATE',
    'help me with my damp basement step by step': 'GUIDANCE_JOURNEY_CREATE',
    'watch my expiration dates': 'HOME_DEADLINE_MONITOR',
    'notify me of upcoming deadlines': 'HOME_DEADLINE_MONITOR',
    'give me a pdf of everything about my home': 'HOME_RECORD_EXPORT',
    'make a printable home report': 'HOME_RECORD_EXPORT',
    'change the due date on a closing item': 'BUYER_TASK_UPDATE',
    'add a refinance scenario': 'REFINANCE_ANALYSIS',
    'What about my mortgage rate?': 'REFINANCE_ANALYSIS',
  };
  for (const [message, operationId] of Object.entries(expected)) {
    const decision = decide(message);
    assert.equal(decision.stage, 'DETERMINISTIC', `${message}: ${decision.stage}`);
    assert.equal(decision.operation?.operationId, operationId, message);
  }
  // A buyer step is not a maintenance task, and a tax-status question goes to the read that can say what the tax record holds.
  assert.notEqual(decide('done with the title step').operation?.operationId, 'MAINTENANCE_TASK_COMPLETE');
  assert.equal(decide('are my property taxes overdue').operation?.operationId, 'DATA_POINT_READ');
  assert.equal(decide('What about the overdue taxes on my property?').operation?.operationId, 'DATA_POINT_READ');
});

test('maintenance: named months become due dates and leave the title; "reminder for" is framing', () => {
  const now = new Date(Date.UTC(2026, 11, 13));
  assert.equal(namedMonthDueDate('reschedule the chimney sweep to may', now, 'UTC'), '2027-05-01');
  assert.equal(namedMonthDueDate('check the smoke alarms in april', now, 'UTC'), '2027-04-01');
  assert.equal(namedMonthDueDate('clean gutters by december 20', now, 'UTC'), '2026-12-20');
  assert.equal(namedMonthDueDate('i may need to clean it', now, 'UTC'), undefined);
  assert.equal(extractMaintenanceTaskTitle('create a reminder for checking the smoke alarms in april'), 'Checking the smoke alarms');
  assert.equal(extractMaintenanceTaskTitle('i need to schedule a chimney sweep'), 'Chimney sweep');
});

test('preview gate: a task the handler matched is not reported missing when the preview carries it as taskId', () => {
  const verdict = validateCommandPreviewAdmission({
    operationId: 'MAINTENANCE_TASK_UPDATE', message: 'reschedule the chimney sweep to may', routedDeterministically: true, operationConfirmedByUser: false,
    entityResolution: { outcome: 'MISSING', missingSlots: ['maintenance_taskId'] },
    result: { status: 'NEEDS_CONFIRMATION', reasonCode: 'X', blocks: [], suggestions: [], parameters: { maintenanceUpdate: { taskId: 't1', action: 'RESCHEDULE' } }, confirmation: { confirmationId: 'c', version: 1, title: 't', description: 'd', fields: [], editableFields: [], confirmLabel: 'Confirm', consentText: 'x', expiresAt: new Date().toISOString() } },
  });
  assert.notEqual(verdict.reasonCode, 'COMMAND_REQUIRED_SLOTS_MISSING');
});

test('typed grammar: "serviced" is not a serial number, "last serviced" is a field, and plain saved-results phrasings agree', () => {
  const labels = ['Water Heater', 'HVAC Furnace'];
  assert.equal(dataPointReadGrammarAgreement('when was my water heater last serviced', { prismaEntity: 'InventoryItem', projection: 'DETAIL' }, { namedLabels: labels }).outcome, 'AGREE');
  assert.equal(dataPointReadGrammarAgreement('what is the serial number of SN-12345', { prismaEntity: 'InventoryItem', projection: 'DETAIL' }).outcome, 'AGREE');
  for (const message of ['show what i saved', 'my saved items', 'open saved', 'what have i bookmarked']) {
    assert.equal(savedResultsGrammarAgreement(message, 'LIST').outcome, 'AGREE', message);
  }
});

test('closing documents are not read as missing claim documents; a claim question still is', () => {
  assert.equal(parseCrossDomainSemanticRequest('which documents are missing for closing').plan.facets.length, 0);
  assert.equal(parseCrossDomainSemanticRequest('which documents are missing for my claim').plan.facets[0].subject.entityId, 'entity.claim');
});

test('answers: tax status, lifespan, overdue focus, plant room, quote scope, seller item and guided-plan topic', () => {
  assert.ok(TAX_PAYMENT_STATUS_QUESTION.test('are my property taxes overdue'));
  assert.ok(TAX_PAYMENT_STATUS_QUESTION.test('What about the overdue taxes on my property?'));
  assert.ok(!TAX_PAYMENT_STATUS_QUESTION.test('what is my property tax bill'));

  const now = new Date(Date.UTC(2026, 11, 13));
  assert.match(lifespanLead('will my dishwasher last another 5 years', { name: 'Dishwasher', expectedExpiryDate: new Date(Date.UTC(2028, 0, 1)) }, 'replace now', now).title, /probably not another 5 years/);
  assert.match(lifespanLead('will my dishwasher last another 5 years', { name: 'Dishwasher', expectedExpiryDate: null }, 'replace now', now).lead, /no expected end-of-life date/);
  assert.equal(lifespanLead('should i replace my dishwasher', { name: 'Dishwasher' }, 'replace now', now), null);

  assert.equal(maintenanceCalmCopy({ overdueCount: 8, dueSoonCount: 5, openCount: 13, unscheduledCount: 0, hiddenCompletedCount: 11, focus: 'OVERDUE' }).headline, '8 tasks are overdue.');

  const rooms = [{ id: 'r1', name: 'Kitchen' }, { id: 'r2', name: 'Master Bed' }, { id: 'r3', name: 'QA Study Room 2' }];
  assert.equal(plantTypedConstraints('recommend plants for the bedroom', rooms).roomId, 'r2');
  assert.equal(plantTypedConstraints('best low light plants for my office', rooms).roomId, 'r3');

  assert.equal(quoteScopeFromMessage('new quote comparison for the deck'), 'Deck');
  assert.equal(namedItemPhrase('reopen the seller checklist item'), null);
  assert.equal(namedItemPhrase('skip the paint item on my seller checklist'), 'paint');
  assert.equal(guidanceScopeBlock('help me with my damp basement step by step').title, 'Your basement isn’t a recorded item yet');
});

// Re-run on prod after the deploy of 17c970fb (report §11).
test('after deploy: a shared action word does not pick a task, PDF/printable requests reach the export, and the tax-status notice is delivered', () => {
  const { maintenanceCompletionMatch } = require('../../src/services/ask/handlers/maintenance.handler.ts');
  const { isHomeRecordExportRequest, parseExportSections } = require('../../src/services/ask/support/homeRecordExport.ts');
  const { groundedReadVerdict } = require('../../src/services/ask/support/provisionalRead.ts');
  const tasks = ['Chimney cleaning and inspection', 'Test GFCI outlets', 'Gutter cleaning'].map((title) => ({ title }));
  assert.equal(maintenanceCompletionMatch('done with the dryer vent cleaning', tasks), null);
  assert.equal(maintenanceCompletionMatch('reschedule the chimney sweep to may', tasks)?.title, 'Chimney cleaning and inspection');
  assert.equal(maintenanceCompletionMatch('done with the gutters', tasks)?.title, 'Gutter cleaning');
  for (const message of ['give me a pdf of everything about my home', 'make a printable home report']) {
    assert.ok(isHomeRecordExportRequest(message), message);
    assert.equal(parseExportSections(message), null, `${message}: the whole record`);
  }
  assert.equal(isHomeRecordExportRequest('show my home report'), false);
  const notice = { status: 'READY_WITH_LIMITATIONS', reasonCode: 'DATA_POINT_TAX_PAYMENT_STATUS_NOT_RECORDED', parameters: { sources: [] }, blocks: [{ type: 'SUMMARY', id: 'n', title: 't', body: 'b', tone: 'CAUTION', actions: [] }], suggestions: [] };
  assert.equal(groundedReadVerdict('are my property taxes overdue', notice).outcome, 'PASS');
});

// Owner ruling 2026-12-13: a buyer question on a home that isn't being bought says so, instead of a guess.
test('stage mismatch: a matched buyer-only rule claims the turn on an owned home, and the notice says the home is not in a purchase', () => {
  const { audienceApplicabilityResult } = require('../../src/services/ask/support/answerGuards.ts');
  const options = { localRoutingEnabled: true, classifierEnabled: true, embeddingRetrievalEnabled: true, propertyId: 'p' };
  for (const [message, operationId] of [['change the due date on a closing item', 'BUYER_TASK_UPDATE'], ['which documents are missing for closing', 'BUYER_DOCUMENT_READINESS']]) {
    const withoutStage = resolveAskRoutingCascade(message, { ...options, eligibleOperationIds: ['GROUNDED_GUIDANCE', 'MAINTENANCE_STATUS'] });
    assert.notEqual(withoutStage.operation?.operationId, operationId, `${message}: an ineligible operation is still not offered`);
    const decision = resolveAskRoutingCascade(message, { ...options, eligibleOperationIds: ['GROUNDED_GUIDANCE', 'MAINTENANCE_STATUS'], stageInapplicableOperationIds: [operationId] });
    assert.equal(decision.stage, 'DETERMINISTIC', message);
    assert.equal(decision.operation?.operationId, operationId, message);
  }
  const owned = audienceApplicabilityResult({ outcome: 'INAPPLICABLE_EXPLAIN', allowed: false, discoverable: false, reasonCode: 'ASK_AUDIENCE_INAPPLICABLE', policyVersion: '1', operatingMode: 'OWNING' }, 'p', 'OWNER', ['BUYING']);
  assert.equal(owned.blocks[0].title, 'This home isn’t in a purchase');
  assert.match(owned.blocks[0].body, /recorded as a home you own/);
  const permission = audienceApplicabilityResult({ outcome: 'INAPPLICABLE_BLOCK', allowed: false, discoverable: false, reasonCode: 'ASK_PERMISSION_REQUIRED', policyVersion: '1', operatingMode: 'OWNING' }, 'p', 'VIEWER', ['BUYING']);
  assert.notEqual(permission.blocks[0].title, 'This home isn’t in a purchase', 'a permission block keeps its own copy');
  const general = audienceApplicabilityResult({ outcome: 'INAPPLICABLE_EXPLAIN', allowed: false, discoverable: false, reasonCode: 'ASK_AUDIENCE_INAPPLICABLE', policyVersion: '1', operatingMode: 'OWNING' }, 'p', 'OWNER', ['BUYING', 'SELLING']);
  assert.equal(general.blocks[0].title, 'This capability does not fit the home’s current stage');
});
