const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { ProjectTrackerCreateInputSchema } = require('../../src/services/ask/support/projectTrackerInputs');
const { PROJECT_MILESTONE_IDEAS } = require('../../src/services/ask/support/projectMilestoneIdeas');
const { projectCaptureRequest } = require('../../src/services/ask/handlers/projectTracker.handler');
const { AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract');
const { hoaYearlyCents } = require('../../src/services/ask/support/hoaComplianceCommand');
const { skillReviewRows } = require('../../src/services/ask/handlers/diyCommands.handler');
const { formCapture } = require('../../src/services/ask/handlers/hoaComplianceCommands.handler');

const base = { name: 'Deck', projectType: 'DECK_PATIO', fulfillmentMode: 'PROVIDER', startDate: '2027-03-01' };
const messages = (input) => Object.fromEntries(ProjectTrackerCreateInputSchema.safeParse({ ...base, ...input }).error.issues.map((issue) => [issue.path[0], issue.message]));

test('a project needs only a name, a kind of work, who does it and a planned start', () => {
  const parsed = ProjectTrackerCreateInputSchema.parse(base);
  assert.equal(parsed.contractAmountDollars, null, 'a blank budget is unknown, never $0');
  assert.equal(parsed.contractorName, null);
  assert.equal(parsed.initialMilestoneName, null);
  assert.equal(parsed.permitApplicability, 'UNKNOWN');
  assert.equal(ProjectTrackerCreateInputSchema.parse({ ...base, contractAmountDollars: '' }).contractAmountDollars, null);
  assert.equal(ProjectTrackerCreateInputSchema.parse({ ...base, contractAmountDollars: null }).contractAmountDollars, null);
  assert.equal(ProjectTrackerCreateInputSchema.parse({ ...base, contractAmountDollars: 0 }).contractAmountDollars, 0);
});

test('dates that do not fit are named', () => {
  assert.match(messages({ expectedEndDate: '2027-02-01' }).expectedEndDate, /before the start/);
  assert.equal(ProjectTrackerCreateInputSchema.safeParse({ ...base, expectedEndDate: '2027-03-01' }).success, true, 'one-day work is fine');
  assert.match(messages({ initialMilestoneDate: '2027-03-02' }).initialMilestoneName, /Name the first milestone/);
  assert.match(messages({ permitApplicability: 'REQUIRED' }).permitApplicabilityBasis, /permit/);
});

test('every kind of project has milestone ideas, and the form is one the contract accepts', () => {
  const form = projectCaptureRequest('v1');
  AskCaptureRequestSchema.parse(form);
  const types = form.inputSchema.fields.find((f) => f.key === 'projectType').inputSchema.options.map((o) => o.value);
  for (const type of types) assert.ok(PROJECT_MILESTONE_IDEAS[type]?.length >= 3, type);
  const grouped = form.inputSchema.groups.flatMap((g) => g.fieldKeys);
  assert.deepEqual([...grouped].sort(), form.inputSchema.fields.map((f) => f.key).sort(), 'every field has a place');
});

test('dues are worked out over a year', () => {
  assert.equal(hoaYearlyCents(37550, 'QUARTERLY'), 150200);
  assert.equal(hoaYearlyCents(25000, 'MONTHLY'), 300000);
  assert.equal(hoaYearlyCents(25000, 'ANNUAL'), null);
  assert.equal(hoaYearlyCents(25000, null), null);
  assert.equal(hoaYearlyCents(null, 'MONTHLY'), null);
  const editor = formCapture('ASSOCIATION', 'v1', {});
  assert.deepEqual(editor.editor.sections.map((s) => s.id).slice(0, 2), ['association', 'dues']);
});

test('a few skill changes show before and after; many are gathered by level', () => {
  const area = (key, label) => ({ key, label });
  const few = [area('plumbing', 'Plumbing')];
  assert.deepEqual(skillReviewRows(few, { plumbing: 'ADVANCED' }, {}).length, 1);
  assert.match(skillReviewRows(few, { plumbing: 'ADVANCED' }, {})[0].value, /→ Advanced/);
  const many = ['a', 'b', 'c', 'd', 'e'].map((k) => area(k, k.toUpperCase()));
  const rows = skillReviewRows(many, { a: 'BEGINNER', b: 'BEGINNER', c: 'BEGINNER', d: 'ADVANCED', e: 'BEGINNER' }, {});
  assert.deepEqual(rows, [{ label: 'Beginner', value: 'A, B, C, E' }, { label: 'Advanced', value: 'D' }]);
});
