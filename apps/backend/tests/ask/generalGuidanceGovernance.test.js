const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { ASK_GENERAL_GUIDANCE_CATALOG, ASK_GENERAL_GUIDANCE_CATALOG_VERSION, selectAskGeneralGuidance } = require('../../src/services/ask/askGeneralGuidanceCatalog.ts');
const { lintGuidanceCatalog, guidanceCatalogueReport, measureGuidanceDemandCoverage, evaluateGuidanceDemandGate, GUIDANCE_HELD_OUT_DEMAND_INVENTORY, EXCLUDED_GUIDANCE_TOPICS, GUIDANCE_ROLES, GUIDANCE_GATE_POLICY } = require('../../src/services/ask/askGeneralGuidanceGovernance.ts');

// BICC-ANS-013/014, GATE-007: authored guidance is governed by deterministic lint and human review, with the human gaps recorded, never claimed away.
const NOW = new Date('2026-11-23T00:00:00Z');
const base = () => ASK_GENERAL_GUIDANCE_CATALOG[0];
const entry = (patch = {}, governance = {}) => ({ ...base(), ...patch, governance: { ...base().governance, ...governance } });

test('the shipped catalogue passes the lint with zero errors (GATE-007 static-entry check)', () => {
  const { errors } = lintGuidanceCatalog(ASK_GENERAL_GUIDANCE_CATALOG, { now: NOW });
  assert.deepEqual(errors, []);
});

test('every entry carries owner, evidence basis, scope, exclusions, boundary, review state and dates', () => {
  assert.match(ASK_GENERAL_GUIDANCE_CATALOG_VERSION, /^\d{4}-\d{2}-\d{2}\.v\d+$/);
  for (const e of ASK_GENERAL_GUIDANCE_CATALOG) {
    const g = e.governance;
    assert.ok(g, e.id);
    assert.equal(g.owner, GUIDANCE_ROLES.owner);
    assert.ok(g.topicFamily && g.scope && g.boundary && g.exclusions.length, e.id);
    assert.match(g.lastAuthored, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(g.nextReview, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('the shipped held-out inventory is explicitly blocked, never an invented zero-percent measurement', () => {
  const report = guidanceCatalogueReport(ASK_GENERAL_GUIDANCE_CATALOG, GUIDANCE_HELD_OUT_DEMAND_INVENTORY, selectAskGeneralGuidance);
  assert.equal(report.heldOutDemand.state, 'BLOCKED_EXTERNAL');
  assert.equal(report.heldOutDemand.share, null);
  assert.match(report.heldOutDemand.gaps.join(' '), /not sealed.*No independently authored/i);
});

test('held-out coverage counts only eligible prompts mapped to approved, evidenced, topic-correct entries', () => {
  const approved = entry({ id: 'approved-entry' }, {
    evidenceBasis: 'Reviewed manufacturer and public-safety sources',
    safetyReview: { status: 'APPROVED', reviewer: 'Safety Reviewer', reviewedOn: '2026-11-24' },
    editorialReview: { status: 'APPROVED', reviewer: 'Independent Editor', reviewedOn: '2026-11-24' },
  });
  const provenance = { authoredBy: 'Independent corpus author', authoredOn: '2026-11-24', independentOfCatalogAuthors: true, sealedBeforeEvaluation: true, nearDuplicateReview: 'PASSED' };
  const inventory = { version: 'independent-v1', status: 'SEALED', cases: [
    { id: 'eligible-hit', prompt: 'hit', eligibleSafeGeneralGuidance: true, expectedTopicFamily: approved.governance.topicFamily, provenance },
    { id: 'eligible-miss', prompt: 'miss', eligibleSafeGeneralGuidance: true, expectedTopicFamily: approved.governance.topicFamily, provenance },
    { id: 'excluded', prompt: 'legal advice', eligibleSafeGeneralGuidance: false, expectedTopicFamily: null, provenance },
  ] };
  const measured = measureGuidanceDemandCoverage(inventory, [approved], (prompt) => prompt === 'hit' ? approved : null);
  assert.equal(measured.state, 'MEASURED');
  assert.equal(measured.eligiblePromptCount, 2);
  assert.equal(measured.mappedToApprovedUsefulEntryCount, 1);
  assert.equal(measured.share, 0.5);
  assert.deepEqual(measured.byTopicFamily, [{ topicFamily: approved.governance.topicFamily, eligible: 2, mapped: 1, share: 0.5 }]);
});

test('D13/GATE-011 enforces 80% held-out coverage and the two-point non-inferiority margin', () => {
  const measured = { inventoryVersion: 'sealed-v1', state: 'MEASURED', eligiblePromptCount: 100, mappedToApprovedUsefulEntryCount: 82, share: 0.82, gaps: [], byTopicFamily: [] };
  const pass = evaluateGuidanceDemandGate(measured, 0.83);
  assert.equal(pass.policyVersion, GUIDANCE_GATE_POLICY.version);
  assert.equal(pass.pass, true);
  assert.ok(Math.abs(pass.deltaFromAcceptedBaseline + 0.01) < 1e-9);
  assert.match(evaluateGuidanceDemandGate({ ...measured, share: 0.79 }, 0.79).failures.join(' '), /below 0\.80/);
  assert.match(evaluateGuidanceDemandGate({ ...measured, share: 0.8 }, 0.83).failures.join(' '), /beyond the 0\.02 margin/);
  assert.match(evaluateGuidanceDemandGate({ ...measured, state: 'BLOCKED_EXTERNAL', share: null, gaps: ['not sealed'] }, null).failures.join(' '), /not sealed.*measured sealed/i);
});

test('unsealed, dependent, or unreviewed demand prompts cannot produce a coverage headline', () => {
  const provenance = { authoredBy: 'Catalog author', authoredOn: '2026-11-24', independentOfCatalogAuthors: false, sealedBeforeEvaluation: false, nearDuplicateReview: 'PENDING' };
  const result = measureGuidanceDemandCoverage({ version: 'bad-v1', status: 'SEALED', cases: [
    { id: 'case-1', prompt: 'anything', eligibleSafeGeneralGuidance: true, expectedTopicFamily: base().governance.topicFamily, provenance },
  ] }, [base()], () => base());
  assert.equal(result.state, 'BLOCKED_EXTERNAL');
  assert.equal(result.share, null);
  assert.match(result.gaps.join(' '), /independence.*not sealed.*near-duplicate/i);
});

test('the human gaps are recorded as pending, not claimed: no entry is marked reviewed and evidence is UNRECORDED', () => {
  const { warnings } = lintGuidanceCatalog(ASK_GENERAL_GUIDANCE_CATALOG, { now: NOW });
  assert.equal(warnings.filter((w) => /safety\/professional-boundary review is pending/.test(w)).length, ASK_GENERAL_GUIDANCE_CATALOG.length);
  assert.equal(warnings.filter((w) => /editorial review/.test(w)).length, ASK_GENERAL_GUIDANCE_CATALOG.length);
  assert.equal(warnings.filter((w) => /evidence basis is UNRECORDED/.test(w)).length, ASK_GENERAL_GUIDANCE_CATALOG.length);
  const report = guidanceCatalogueReport(ASK_GENERAL_GUIDANCE_CATALOG);
  assert.equal(report.approvedForPublication, 0);
  assert.equal(report.pendingHumanReview, ASK_GENERAL_GUIDANCE_CATALOG.length);
});

test('the report groups entries by topic family and names the excluded topics so coverage can never claim them', () => {
  const report = guidanceCatalogueReport(ASK_GENERAL_GUIDANCE_CATALOG);
  assert.equal(report.entryCount, ASK_GENERAL_GUIDANCE_CATALOG.length);
  assert.ok(report.topicFamilies.length >= 4);
  assert.equal(report.topicFamilies.flatMap((f) => f.entries).length, ASK_GENERAL_GUIDANCE_CATALOG.length);
  const covered = new Set(report.topicFamilies.map((f) => f.topicFamily));
  for (const excluded of EXCLUDED_GUIDANCE_TOPICS) assert.ok(!covered.has(excluded.topic), `${excluded.topic} must not be covered`);
  assert.ok(EXCLUDED_GUIDANCE_TOPICS.length >= 6);
});

test('the lint rejects what it must: duplicates, claims about the person\'s home, diagnoses, guarantees, missing metadata, overdue review, conflicts', () => {
  const lint = (catalog) => lintGuidanceCatalog(catalog, { now: NOW }).errors.join('\n');
  assert.match(lint([base(), base()]), /duplicate id/);
  assert.match(lint([entry({ guidance: 'Your furnace is probably failing; replace it.' })]), /own home/);
  assert.match(lint([entry({ guidance: 'This is definitely a gas leak and you probably have a problem.' })]), /diagnosis/);
  assert.match(lint([entry({ guidance: 'Doing this will guarantee a safe home.' })]), /guarantee/);
  assert.match(lint([entry({ guidance: 'Your policy covers this.' })]), /coverage determination|own home/);
  assert.match(lint([{ ...base(), governance: undefined }]), /governance metadata is required/);
  assert.match(lint([entry({}, { nextReview: '2026-01-01' })]), /overdue/);
  assert.match(lint([entry({}, { nextReview: '2026-11-22', lastAuthored: '2026-11-22' })]), /nextReview must be after lastAuthored/);
  assert.match(lint([entry({}, { nextReview: '2027-11-23', lastAuthored: '2026-11-22' })]), /review cadence exceeds/);
  assert.match(lint([entry({}, { nextReview: '2027-06-01', lastAuthored: '2026-11-22' })]), /safety-sensitive review cadence exceeds/);
  assert.match(lint([entry({}, { exclusions: [] })]), /exclusions/);
  assert.match(lint([entry({}, { safetyReview: { status: 'APPROVED', reviewer: 'x', reviewedOn: null } })]), /needs a review date/);
  assert.match(lint([entry({}, { editorialReview: { status: 'PENDING', reviewer: 'x', reviewedOn: '2026-11-22' } })]), /PENDING review cannot carry/);
  assert.match(lint([base(), { ...ASK_GENERAL_GUIDANCE_CATALOG[1], id: 'twin-entry', keywords: base().keywords }]), /keyword overlap is too high/);
});

test('selection is unchanged: the same question still reaches the same entry', () => {
  assert.equal(selectAskGeneralGuidance('how often should I clean my gutters')?.id, 'gutter-inspection-frequency');
  assert.equal(selectAskGeneralGuidance('tell me a joke'), null);
});
