const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// Insurance policies in Ask (FRD v1.475): the policy list on the coverage answer, and add / edit / delete behind a review and a confirmation. Prisma and the
// canonical writers are replaced with recording fakes BEFORE any handler runs; the fake prisma throws on a model or method a test did not declare.
const prismaModule = require('../../src/lib/prisma.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { insurancePoliciesResult, insurancePolicyCommandResult } = require('../../src/services/ask/handlers/insurancePolicyCommands.handler.ts');
const { parseInsurancePolicyAnswer, insurancePolicyChanges, insurancePolicyKindFromTypedMessage, insurancePolicySeedFromMessage, maskedPolicyNumber, insurancePolicyKindFromMessage } = require('../../src/services/ask/support/insurancePolicyCommand.ts');
const homeManagement = require('../../src/services/home-management.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');

const realPrisma = prismaModule.prisma;
const originals = { create: homeManagement.createInsurancePolicy, update: homeManagement.updateInsurancePolicy, remove: homeManagement.deleteInsurancePolicy, access: propertyAccess.resolvePropertyAccess };
let calls; let models; let role;
const at = new Date('2026-09-01T00:00:00.000Z');
const policy = (extra = {}) => ({ id: 'pol-1', carrierName: 'State Farm', policyNumber: 'SF-123456', coverageType: 'Homeowner', premiumAmount: '1800.50', startDate: new Date('2026-01-01T00:00:00.000Z'), expiryDate: new Date('2027-01-01T00:00:00.000Z'), updatedAt: at, ...extra });
let rows; let ownsHome;

test.beforeEach(() => {
  calls = {}; role = 'CONTRIBUTOR'; rows = [policy()]; ownsHome = true;
  models = {
    homeownerProfile: { findFirst: async () => ({ id: 'hp-1' }) },
    insurancePolicy: { findMany: async () => rows, findFirst: async ({ where }) => rows.find((row) => row.id === where.id) ?? null },
    property: { findFirst: async () => (ownsHome ? { id: 'p1' } : null) },
    askExecution: { findMany: async () => [] },
    coverageComparison: { findMany: async () => [] },
  };
  prismaModule.prisma = new Proxy({}, { get(_target, model) { if (model === 'then') return undefined; if (!models[model]) throw new Error(`Unexpected prisma.${String(model)} access`); return models[model]; } });
  homeManagement.createInsurancePolicy = async (...args) => { calls.create = args; return { id: 'pol-new' }; };
  homeManagement.updateInsurancePolicy = async (...args) => { calls.update = args; return {}; };
  homeManagement.deleteInsurancePolicy = async (...args) => { calls.remove = args; return {}; };
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
});
test.afterEach(() => {
  prismaModule.prisma = realPrisma;
  homeManagement.createInsurancePolicy = originals.create; homeManagement.updateInsurancePolicy = originals.update; homeManagement.deleteInsurancePolicy = originals.remove; propertyAccess.resolvePropertyAccess = originals.access;
});

const launch = (kind, entityId) => insurancePolicyCommandResult('u1', 'p1', { kind, entityId });
const invoke = (parameters) => confirmCapabilityInvoke('COVERAGE_COMMAND', {
  userId: 'u1', execution: { id: 'exec-1', propertyId: 'p1', sessionId: 's1', userId: 'u1', operationId: 'COVERAGE_COMMAND', createdAt: at }, parameters, access: { role }, command: getAskDomainCommandByOperation('COVERAGE_COMMAND'),
});
const form = { carrierName: ' Allstate ', policyNumber: 'AL-998877', coverageType: '', premiumAmount: '2100', startDate: '2027-02-01', expiryDate: '2028-02-01' };

test('form rules: premium above zero, real dates, expiry after start, default coverage type, cents rounding', () => {
  const ok = parseInsurancePolicyAnswer(form);
  assert.equal(ok.success, true);
  assert.deepEqual(ok.data, { carrierName: 'Allstate', policyNumber: 'AL-998877', coverageType: 'Homeowner', premiumAmount: 2100, startDate: '2027-02-01', expiryDate: '2028-02-01', deductible: null, deductiblePercent: null, windHailPercent: null, dwellingLimit: null, personalPropertyLimit: null, liabilityLimit: null });
  assert.equal(parseInsurancePolicyAnswer({ ...form, premiumAmount: 0 }).success, false);
  assert.equal(parseInsurancePolicyAnswer({ ...form, startDate: '2027-02-30' }).success, false);
  assert.equal(parseInsurancePolicyAnswer({ ...form, expiryDate: '2027-02-01' }).reason, 'DATE_ORDER');
  assert.equal(parseInsurancePolicyAnswer({ ...form, startDate: { precision: 'EXACT_DATE', value: '2027-02-01' } }).success, true);
  assert.equal(maskedPolicyNumber('SF-123456'), 'ending 3456');
  assert.equal(maskedPolicyNumber('AB'), '••••');
  assert.equal(insurancePolicyKindFromMessage('Delete this insurance policy.'), 'DELETE');
  assert.equal(insurancePolicyKindFromMessage('Show my insurance policies'), null);
  assert.deepEqual(insurancePolicyChanges(ok.data, { ...ok.data, premiumAmount: 2200, policyNumber: 'ZZ-111122' }).map((change) => [change.field, change.before, change.after]), [['policyNumber', 'ending 8877', 'ending 1122'], ['premiumAmount', '$2,100.00', '$2,200.00']]);
});

test('typed policy commands are classified narrowly and safely prefill parsed values', () => {
  const message = 'Add my State Farm homeowners policy ending 4321, $1,850 per year, expiring June 30, 2027.';
  assert.equal(insurancePolicyKindFromTypedMessage(message), 'ADD');
  assert.equal(insurancePolicyKindFromTypedMessage('Change my State Farm insurance policy expiration to June 30, 2027.'), 'EDIT');
  assert.equal(insurancePolicyKindFromTypedMessage('Delete my State Farm insurance policy.'), 'DELETE');
  assert.equal(insurancePolicyKindFromTypedMessage('Compare my insurance policy with alternatives.'), null);
  assert.deepEqual(insurancePolicySeedFromMessage(message), { carrierName: 'State Farm', policyNumber: '4321', premiumAmount: 1850, expiryDate: '2027-06-30' });
});

test('typed add and edit requests open the existing governed forms and resolve a named owned policy', async () => {
  const add = await insurancePolicyCommandResult('u1', 'p1', { kind: 'ADD' }, undefined, 'Add my Allstate homeowners policy ending 8877, $2,100 per year, expiring June 30, 2028.');
  assert.equal(add.reasonCode, 'INSURANCE_POLICY_ADD_INPUT_REQUIRED');
  assert.equal(add.captureRequests[0].currentAnswer.carrierName, 'Allstate');
  assert.deepEqual(add.captureRequests[0].currentAnswer.expiryDate, { precision: 'EXACT_DATE', value: '2028-06-30' });

  const edit = await insurancePolicyCommandResult('u1', 'p1', { kind: 'EDIT' }, undefined, 'Change my State Farm insurance policy expiration to June 30, 2027.');
  assert.equal(edit.reasonCode, 'INSURANCE_POLICY_EDIT_INPUT_REQUIRED');
  assert.deepEqual(edit.captureRequests[0].currentAnswer.expiryDate, { precision: 'EXACT_DATE', value: '2027-06-30' });
});

test('the list shows every policy for the home with who recorded it; Edit and Delete only on the caller\'s own, Add only to the profile that owns the home; a viewer gets no actions', async () => {
  rows = [policy({ homeownerProfileId: 'hp-1', homeownerProfile: { user: { firstName: 'Ana' } } }), policy({ id: 'pol-2', carrierName: 'Allstate', policyNumber: 'AL-555500', homeownerProfileId: 'hp-2', homeownerProfile: { user: { firstName: 'Sam' } } })];
  const result = await insurancePoliciesResult('u1', 'p1');
  assert.equal(result.status, 'ANSWERED');
  const items = result.blocks.find((block) => block.type === 'GROUPED_LIST').sections[0].items;
  assert.equal(items.length, 2);
  assert.match(items[0].description, /ending 3456/);
  assert.doesNotMatch(JSON.stringify(result), /SF-123456|AL-555500/);
  assert.ok(items[0].meta.includes('Starts Jan 1, 2026'));
  assert.ok(items[0].meta.includes('Expires Jan 1, 2027'));
  assert.ok(items[0].meta.includes('Recorded by you') && items[1].meta.includes('Recorded by Sam'));
  assert.deepEqual(items[0].actions.map((action) => action.id), ['insurance-policy-edit', 'insurance-policy-delete']);
  assert.equal(items[1].actions, undefined, 'another member\'s policy is read-only');
  assert.match(result.blocks[0].body, /1 recorded under your profile; you can change only those/);
  assert.equal(result.blocks.find((block) => block.type === 'GROUPED_LIST').actions[0].id, 'insurance-policy-add');
  role = 'VIEWER';
  const viewer = await insurancePoliciesResult('u1', 'p1');
  assert.deepEqual(viewer.blocks[0].actions, []);
  assert.ok(viewer.blocks.find((block) => block.type === 'GROUPED_LIST').sections[0].items.every((item) => item.actions === undefined));
  assert.equal(viewer.blocks.find((block) => block.type === 'GROUPED_LIST').sections[0].items.length, 2, 'a viewer still reads every policy');
});

test('policy status distinguishes future and incomplete records while preserving both recorded dates', async () => {
  rows = [
    policy({ id: 'future', startDate: new Date('2030-01-01T00:00:00.000Z'), expiryDate: new Date('2031-01-01T00:00:00.000Z'), homeownerProfileId: 'hp-1', homeownerProfile: null }),
    policy({ id: 'incomplete', startDate: null, expiryDate: new Date('2031-01-01T00:00:00.000Z'), homeownerProfileId: 'hp-1', homeownerProfile: null }),
  ];
  const result = await insurancePoliciesResult('u1', 'p1');
  const items = result.blocks.find((block) => block.type === 'GROUPED_LIST').sections[0].items;
  assert.equal(items.find((item) => item.id === 'future').status, 'STARTS_LATER');
  assert.ok(items.find((item) => item.id === 'future').meta.includes('Starts Jan 1, 2030'));
  assert.ok(items.find((item) => item.id === 'future').meta.includes('Expires Jan 1, 2031'));
  assert.equal(items.find((item) => item.id === 'incomplete').status, 'NEEDS_REVIEW');
  assert.ok(items.find((item) => item.id === 'incomplete').meta.includes('No start date recorded'));
});

test('a contributor whose profile does not own the home is never offered Add, on the list or the empty state; another member\'s policies are shown to them read-only', async () => {
  ownsHome = false;
  rows = [policy({ homeownerProfileId: 'hp-2', homeownerProfile: { user: { firstName: null } } })];
  const result = await insurancePoliciesResult('u1', 'p1');
  assert.deepEqual(result.blocks[0].actions, [], 'no Add on the answer');
  assert.match(result.blocks[0].body, /None were recorded under your profile, so they are shown for reading only/);
  const item = result.blocks.find((block) => block.type === 'GROUPED_LIST').sections[0].items[0];
  assert.equal(item.actions, undefined);
  assert.ok(item.meta.includes('Recorded by another household member'));
  rows = [];
  const none = await insurancePoliciesResult('u1', 'p1');
  assert.equal(none.reasonCode, 'INSURANCE_POLICIES_NONE');
  assert.equal(none.blocks[0].type, 'EMPTY_STATE');
  assert.deepEqual(none.blocks[0].actions, [], 'the empty state has no button that would be refused');
  assert.match(none.blocks[0].body, /Only the member whose profile owns this home record can add a policy/);
  ownsHome = true;
  const owner = await insurancePoliciesResult('u1', 'p1');
  assert.equal(owner.blocks[0].actions[0].id, 'insurance-policy-add');
  assert.equal(owner.blocks[0].actions[0].style, 'PRIMARY');
  // The answer checker must keep the buttons (an action id missing from the operation's allowlist is silently stripped).
  const { validateAskAnswerTrustPipeline } = require('../../src/services/ask/askAnswerTrustValidator.ts');
  const { attachAskAuthoritativeSourceEvidence, completedAskAuthoritativeSourceEvidence } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
  const checked = validateAskAnswerTrustPipeline({
    question: 'Show my insurance policies', operationId: 'COVERAGE_GAPS', propertyId: 'p1', householdRole: 'OWNER',
    result: attachAskAuthoritativeSourceEvidence(owner, [completedAskAuthoritativeSourceEvidence('COVERAGE_GAPS')]),
  });
  assert.deepEqual(checked.result.blocks[0].actions.map((action) => action.id), ['insurance-policy-add'], JSON.stringify(checked.trust.reasonCodes));
  role = 'VIEWER';
  const viewerNone = await insurancePoliciesResult('u1', 'p1');
  assert.deepEqual(viewerNone.blocks[0].actions, []);
});

test('add: a form first, then a review that writes nothing, then the canonical create under the caller\'s profile on confirm', async () => {
  const first = await launch('ADD');
  assert.equal(first.status, 'NEEDS_CONTEXT');
  const { fields, groups } = first.captureRequests[0].inputSchema;
  assert.deepEqual(fields.filter((f) => f.required && !f.when).map((f) => f.key), ['carrierName', 'policyNumber', 'premiumAmount', 'premiumPeriod', 'startDate', 'expiryDate', 'deductibleKind']);
  assert.deepEqual([...groups.flatMap((g) => g.fieldKeys)].sort(), fields.map((f) => f.key).sort(), 'every field has a section');
  assert.deepEqual([first.captureRequests[0].currentAnswer.premiumPeriod, first.captureRequests[0].currentAnswer.deductibleKind], ['YEAR', 'AMOUNT'], 'the two choices never start blank');
  const review = await insurancePolicyCommandResult('u1', 'p1', { kind: 'ADD' }, form);
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.equal(calls.create, undefined);
  assert.ok(!JSON.stringify(review.confirmation).includes('AL-998877'), 'the review shows the masked number');
  const done = await invoke(review.parameters);
  assert.equal(done.result.reasonCode, 'INSURANCE_POLICY_ADDED');
  const [profileId, dto, confirmedBy] = calls.create;
  assert.equal(profileId, 'hp-1'); assert.equal(confirmedBy, 'u1');
  assert.equal(dto.propertyId, 'p1'); assert.equal(dto.carrierName, 'Allstate'); assert.equal(dto.premiumAmount, 2100);
  assert.ok(dto.startDate instanceof Date && dto.expiryDate instanceof Date);
  const bad = await insurancePolicyCommandResult('u1', 'p1', { kind: 'ADD' }, { ...form, expiryDate: '2026-01-01' });
  assert.equal(bad.reasonCode, 'INSURANCE_POLICY_DATE_ORDER');
});

test('add: a profile that does not own the home record is told so and nothing is offered; a viewer is blocked', async () => {
  ownsHome = false;
  assert.equal((await launch('ADD')).reasonCode, 'INSURANCE_POLICY_NOT_HOME_OWNER');
  ownsHome = true; role = 'VIEWER';
  assert.equal((await launch('ADD')).status, 'BLOCKED');
  await assert.rejects(() => invoke({ insurancePolicy: { kind: 'ADD', input: form } }), (error) => error.code === 'ASK_PERMISSION_REQUIRED');
});

test('edit: the review lists only what changes; confirm sends only those fields; an unchanged form or a stale policy changes nothing', async () => {
  const first = await launch('EDIT', 'pol-1');
  assert.equal(first.status, 'NEEDS_CONTEXT');
  assert.equal(first.captureRequests[0].currentAnswer.carrierName, 'State Farm');
  // IP-09 (browser run 2026-12-15): the edit form shows the recorded dates in the date inputs' own shape, not blank.
  assert.deepEqual(first.captureRequests[0].currentAnswer.startDate, { precision: 'EXACT_DATE', value: '2026-01-01' });
  assert.deepEqual(first.captureRequests[0].currentAnswer.expiryDate, { precision: 'EXACT_DATE', value: '2027-01-01' });
  const answer = { carrierName: 'State Farm', policyNumber: 'SF-123456', coverageType: 'Homeowner', premiumAmount: 1900, startDate: '2026-01-01', expiryDate: '2027-06-30' };
  const review = await insurancePolicyCommandResult('u1', 'p1', { kind: 'EDIT', entityId: 'pol-1' }, answer);
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.deepEqual(Object.keys(review.parameters.insurancePolicy.patch).sort(), ['expiryDate', 'premiumAmount']);
  const done = await invoke(review.parameters);
  assert.equal(done.result.reasonCode, 'INSURANCE_POLICY_UPDATED');
  assert.equal(calls.update[0], 'pol-1'); assert.equal(calls.update[1], 'hp-1');
  assert.equal(calls.update[2].premiumAmount, 1900); assert.ok(calls.update[2].expiryDate instanceof Date); assert.equal('carrierName' in calls.update[2], false);
  const same = await insurancePolicyCommandResult('u1', 'p1', { kind: 'EDIT', entityId: 'pol-1' }, { carrierName: 'State Farm', policyNumber: 'SF-123456', coverageType: 'Homeowner', premiumAmount: 1800.5, startDate: '2026-01-01', expiryDate: '2027-01-01' });
  assert.equal(same.reasonCode, 'INSURANCE_POLICY_NO_CHANGE');
  calls.update = undefined;
  rows = [policy({ updatedAt: new Date('2026-09-09T00:00:00.000Z') })];
  await assert.rejects(() => invoke(review.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
  assert.equal(calls.update, undefined);
});

test('a monthly premium is kept by the year and a percentage deductible in dollars once the dwelling limit is known', async () => {
  const answer = { ...form, premiumAmount: 150, premiumPeriod: 'MONTH', deductibleKind: 'PERCENT', deductiblePercent: 2, dwellingLimit: 400000, liabilityLimit: 300000 };
  const parsed = parseInsurancePolicyAnswer(answer);
  assert.deepEqual([parsed.data.premiumAmount, parsed.monthlyPremium, parsed.data.deductible], [1800, 150, 8000]);
  assert.equal(parseInsurancePolicyAnswer({ ...answer, dwellingLimit: undefined }).data.deductible, null, 'no dollars are made up without the limit');
  assert.equal(parseInsurancePolicyAnswer({ ...answer, deductiblePercent: 101 }).success, false);
  assert.equal(parseInsurancePolicyAnswer({ ...answer, deductibleKind: 'AMOUNT', deductible: 1000 }).data.deductiblePercent, null, 'the hidden answer is dropped');
  assert.deepEqual(insurancePolicySeedFromMessage('Add my Allstate insurance policy, $150 a month, 2% deductible'), { carrierName: 'Allstate', deductiblePercent: 2, premiumAmount: 150, premiumPeriod: 'MONTH' });
  const review = await insurancePolicyCommandResult('u1', 'p1', { kind: 'ADD' }, answer);
  const value = (label) => review.confirmation.fields.find((f) => f.label === label)?.value;
  assert.equal(value('Annual premium'), '$1,800.00 ($150.00 a month × 12)');
  assert.equal(value('Deductible'), '2% of the dwelling limit ($8,000.00)');
  assert.equal(value('Dwelling limit'), '$400,000.00');
  assert.equal(value('Belongings limit'), undefined, 'a blank limit is not listed');
  await invoke(review.parameters);
  assert.equal(calls.create[1].deductibleCents, 800000);
  assert.deepEqual(calls.create[3].ALL_PERIL_DEDUCTIBLE_PERCENT, { text: '2%' });
  assert.deepEqual(calls.create[3].DWELLING_LIMIT, { amount: 400000 });
});

test('an edit starts from the confirmed terms, changes only what differs, and carries those terms to the comparison', async () => {
  const facts = [{ factKey: 'DWELLING_LIMIT', amountValue: '400000', textValue: null }, { factKey: 'ALL_PERIL_DEDUCTIBLE_PERCENT', amountValue: null, textValue: '2%' }];
  rows = [policy({ deductibleCents: 800000, terms: [{ verificationStatus: 'UNVERIFIED', facts: [] }, { verificationStatus: 'VERIFIED', facts }] })];
  const first = await launch('EDIT', 'pol-1');
  const start = first.captureRequests[0].currentAnswer;
  assert.deepEqual([start.deductibleKind, start.deductiblePercent, start.dwellingLimit, start.deductible], ['PERCENT', 2, 400000, undefined]);
  const same = await insurancePolicyCommandResult('u1', 'p1', { kind: 'EDIT', entityId: 'pol-1' }, start);
  assert.equal(same.reasonCode, 'INSURANCE_POLICY_NO_CHANGE');
  const review = await insurancePolicyCommandResult('u1', 'p1', { kind: 'EDIT', entityId: 'pol-1' }, { ...start, dwellingLimit: 500000 });
  assert.deepEqual(review.confirmation.fields.slice(1).map((f) => `${f.label}: ${f.value}`), ['Deductible: 2% of the dwelling limit ($8,000.00) → 2% of the dwelling limit ($10,000.00)', 'Dwelling limit: $400,000.00 → $500,000.00']);
  await invoke(review.parameters);
  assert.equal(calls.update[2].deductibleCents, 1000000);
  assert.equal('dwellingLimit' in calls.update[2], false, 'the policy row has no column for it');
  assert.deepEqual(calls.update[3].changed, { ALL_PERIL_DEDUCTIBLE: { amount: 10000 }, DWELLING_LIMIT: { amount: 500000 } });
  const list = await insurancePoliciesResult('u1', 'p1');
  const meta = list.blocks.find((b) => b.type === 'GROUPED_LIST').sections[0].items[0].meta;
  assert.ok(meta.includes('Deductible 2% of the dwelling limit ($8,000.00)') && meta.includes('Dwelling limit $400,000.00'));
});

test('saving terms: a typed value replaces what a document said, clearing removes only the homeowner’s own, and a policy with none gets one', async () => {
  const { saveHomeownerPolicyTerms } = require('../../src/services/insurancePolicyTerms.service.ts');
  const run = async (terms, changed) => {
    const log = [];
    const record = (name) => async (args) => { log.push([name, args]); return { id: 'new' }; };
    const tx = {
      insurancePolicyTerm: { findMany: async () => terms, create: record('term.create'), update: record('term.update') },
      insurancePolicyFact: { create: record('fact.create'), update: record('fact.update'), delete: record('fact.delete'), count: async ({ where }) => (where.confirmationStatus === 'PENDING' ? 0 : 3) },
      auditLog: { create: record('audit') },
    };
    await saveHomeownerPolicyTerms(tx, { id: 'pol-1', propertyId: 'p1', premiumAmount: 2000, startDate: at, expiryDate: at }, { confirmedByUserId: 'u1', changed, all: { ANNUAL_PREMIUM: { amount: 2000 }, DWELLING_LIMIT: null } });
    return log;
  };
  const fact = (id, factKey, extractionMethod) => ({ id, factKey, extractionMethod });
  const edited = await run([{ id: 'new-unverified', verificationStatus: 'UNVERIFIED', facts: [] }, { id: 't1', verificationStatus: 'VERIFIED', facts: [fact('a', 'ANNUAL_PREMIUM', 'GEMINI'), fact('b', 'LIABILITY_LIMIT', 'HOMEOWNER_ENTRY'), fact('c', 'DWELLING_LIMIT', 'GEMINI')] }],
    { ANNUAL_PREMIUM: { amount: 2000 }, LIABILITY_LIMIT: null, DWELLING_LIMIT: null, PERSONAL_PROPERTY_LIMIT: { amount: 5 } });
  const of = (name) => edited.filter(([n]) => n === name).map(([, a]) => a);
  assert.deepEqual(of('fact.update').map((a) => [a.where.id, a.data.confirmationStatus, a.data.extractionMethod]), [['a', 'CONFIRMED', 'HOMEOWNER_CORRECTION'], ['c', 'REJECTED', undefined]]);
  assert.deepEqual(of('fact.delete').map((a) => a.where.id), ['b']);
  assert.equal(of('fact.create')[0].data.policyTermId, 't1');
  assert.equal(of('term.update')[0].data.annualPremium, 2000);
  assert.equal('termStart' in of('term.update')[0].data, false, 'a document’s dates stay its own');
  const none = await run([], {});
  assert.deepEqual(none[0][1].data.facts.create.map((f) => f.factKey), ['ANNUAL_PREMIUM'], 'no fact is written for a blank');
});

test('an edited policy brings a comparison in progress up to date, its quotes included', async () => {
  const { refreshOpenComparisonsForPolicy } = require('../../src/services/coverageComparison.service.ts');
  const updates = []; let where;
  const amount = (factKey, amountValue) => ({ factKey, valueType: 'AMOUNT', amountValue, currency: 'USD', confirmationStatus: 'CONFIRMED' });
  models.coverageComparison = {
    findMany: async (args) => { where = args.where; return [{ id: 'cmp', baselinePolicyTerm: { insurancePolicy: { carrierName: 'Acme' }, facts: [amount('ANNUAL_PREMIUM', 2000), amount('DWELLING_LIMIT', 500000)] },
      options: [{ id: 'now', optionType: 'CURRENT_POLICY', normalizedFactsJson: [] }, { id: 'quote', optionType: 'QUOTE_DOCUMENT', normalizedFactsJson: [amount('DWELLING_LIMIT', 400000)] }] }]; },
    update: async () => ({}),
  };
  models.coverageComparisonOption = { update: async (args) => { updates.push(args); return {}; }, findMany: async () => [{ equivalenceStatus: 'NON_EQUIVALENT' }] };
  const base = prismaModule.prisma;
  prismaModule.prisma = new Proxy({}, { get: (_t, key) => (key === '$transaction' ? async (list) => Promise.all(list) : base[key]) });
  await refreshOpenComparisonsForPolicy('pol-1');
  assert.deepEqual([where.status, where.decisions], ['DRAFT', { none: {} }], 'a decided comparison is left alone');
  assert.equal(updates[0].data.annualPremium, 2000);
  assert.equal(updates[1].data.equivalenceStatus, 'NON_EQUIVALENT');
  assert.equal(updates[1].data.tradeoffsJson[0].factKey, 'DWELLING_LIMIT');
});

test('delete: review first, then the canonical delete scoped to the caller\'s profile; a policy that is gone or not theirs is refused', async () => {
  const review = await launch('DELETE', 'pol-1');
  assert.equal(review.status, 'NEEDS_CONFIRMATION');
  assert.equal(review.blocks[0].tone, 'CAUTION');
  assert.equal(calls.remove, undefined);
  const done = await invoke(review.parameters);
  assert.equal(done.result.reasonCode, 'INSURANCE_POLICY_DELETED');
  assert.deepEqual(calls.remove, ['pol-1', 'hp-1']);
  rows = [];
  assert.equal((await launch('DELETE', 'pol-1')).reasonCode, 'INSURANCE_POLICY_NOT_AVAILABLE');
  await assert.rejects(() => invoke(review.parameters), (error) => error.code === 'ASK_CONTEXT_VERSION_CONFLICT');
});

test('the coverage.command capability accepts typed policy commands, while refresh stays non-routable', async () => {
  const typed = await capabilityInvoke('COVERAGE_COMMAND', { userId: 'u1', propertyId: 'p1', message: 'Delete this insurance policy.' });
  assert.equal(typed.status, 'NEEDS_CONFIRMATION');
  const refresh = await capabilityInvoke('COVERAGE_COMMAND', { userId: 'u1', propertyId: 'p1', message: 'Delete this insurance policy.', launchContext: { surface: 'ASK_REFRESH', operationId: 'COVERAGE_COMMAND', entityId: 'pol-1' } });
  assert.equal(refresh.status, 'NOT_APPLICABLE');
  const launched = await capabilityInvoke('COVERAGE_COMMAND', { userId: 'u1', propertyId: 'p1', message: 'Delete this insurance policy.', launchContext: { surface: 'ASK_WORKSPACE', operationId: 'COVERAGE_COMMAND', entityType: 'INSURANCE_POLICY', entityId: 'pol-1' } });
  assert.equal(launched.status, 'NEEDS_CONFIRMATION');
});
