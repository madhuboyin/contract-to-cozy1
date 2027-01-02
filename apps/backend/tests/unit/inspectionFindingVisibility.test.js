const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// Home Buyer second review, step 2 (2027-01-01): the inspector's words and the costs, for each role, on every endpoint that reads findings.
const { prisma } = require('../../src/lib/prisma.ts');
const hub = require('../../src/services/inspectionHub.service.ts');
const controller = require('../../src/controllers/inspectionHub.controller.ts');
const { findingFor, readsFindingText, INSPECTOR_NOTE_PRIVATE } = require('../../src/services/inspectionFindingVisibility.ts');
const { scenarioCost } = require('../../src/services/ask/buyer/candidateComparison.ts');
const costCases = require('../../../mobile/src/__tests__/homeCostCases.json');

const row = { id: 'f1', homeSystem: 'ROOF', subsystem: 'Flashing', location: 'SECRET place', severity: 'MAJOR', status: 'OPEN', workDisposition: 'ACCEPTED', inspectorDescription: 'SECRET words', inspectorRecommendation: 'SECRET advice',
  aiInterpretation: 'SECRET meaning', estimatedCostCentsLow: 777, estimatedCostCentsHigh: 888, resolutionNotes: 'SECRET note', resolutionCostCents: 999, workDispositionNotes: 'SECRET', photoKeys: ['SECRET.jpg'] };
const call = async (name, role, query = {}) => {
  let body; let failed;
  await controller[name]({ params: { propertyId: 'p1', reportId: 'r1' }, query, user: { userId: 'u1' }, householdRole: role }, { json: (value) => { body = value; } }, (error) => { failed = error; });
  if (failed) throw failed;
  return JSON.stringify(body.data);
};
test.beforeEach(() => {
  prisma.inspectionReport.findUnique = async () => ({ propertyId: 'p1', status: 'CONFIRMED', reportType: 'PRE_LISTING' });
  prisma.inspectionFinding.findMany = async () => [{ ...row }];
});

test('viewers never get the words or the costs; the owner does; a contributor does except on Ask', async () => {
  for (const [name, query] of [['listFindings', {}], ['listFindings', { grouped: 'true' }], ['listFindings', { surface: 'ask' }], ['getFixDisclosureDecisions', {}]]) {
    const owner = await call(name, 'OWNER', query);
    assert.match(owner, /SECRET words/); assert.match(owner, /777/); assert.match(owner, /"private":false/);
    const viewer = await call(name, 'VIEWER', query);
    assert.doesNotMatch(viewer, /SECRET|777|888|999/, `${name} ${JSON.stringify(query)}`);
    assert.match(viewer, /"homeSystem":"ROOF"/); assert.match(viewer, /"severity":"MAJOR"/); assert.match(viewer, /"private":true/);
    const contributor = await call(name, 'CONTRIBUTOR', query);
    if (query.surface === 'ask') assert.doesNotMatch(contributor, /SECRET|777/); else assert.match(contributor, /SECRET words/);
    // No role attached is no permission.
    assert.doesNotMatch(await call(name, undefined, query), /SECRET|777/);
  }
});

test('what is held back is said, and a column the row does not have is not added', () => {
  const held = findingFor({ id: 'f', inspectorDescription: 'x', severity: 'MINOR' }, false);
  assert.deepEqual(held, { id: 'f', inspectorDescription: INSPECTOR_NOTE_PRIVATE, severity: 'MINOR', private: true });
  assert.equal(readsFindingText('VIEWER'), false);
  assert.equal(readsFindingText('CONTRIBUTOR', 'ask'), false);
});

test('every other read of findings applies the same rule', () => {
  const { readFileSync } = require('node:fs'); const { join } = require('node:path');
  for (const [file, pattern] of [
    ['controllers/inspectionHub.controller.ts', /result\.findings\.map\(\(finding\) => findingFor\(finding, readsFindingText\(req\.householdRole\)\)\)/],
    ['services/buyerAcquisition.service.ts', /readsFindingText\(access\.role\)/], ['services/buyerWalkthrough.service.ts', /readsFindingText\(role\)/],
    ['services/propertySaleCase.service.ts', /readsFindingText\(access\.role\)/], ['controllers/negotiationShield.controller.ts', /readsFindingText\(req\.householdRole\)/],
  ]) assert.match(readFileSync(join(__dirname, '../../src', file), 'utf8'), pattern, file);
});

test('the app works out a considered home with the same sums (homeCostCases.json)', () => {
  for (const { name, home, cost } of costCases) assert.deepEqual(scenarioCost({ id: 'x', label: 'x', ...home }), cost, name);
});
