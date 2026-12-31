const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// ASK_COZY_INLINE_WORKSPACE_FRD v1.53: HOME_HABITS (Home Habit Coach), the fifth new Ask operation for a capability the
// Appendix D audit found with none. The service is stubbed; the fake prisma throws on any model.

const prismaModule = require('../../src/lib/prisma.ts');
const { homeHabitsFromView, HOME_HABITS_ASK_LIMIT } = require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { validateAskAnswerTrust } = require('../../src/services/ask/askAnswerTrustValidator.ts');
const { capabilityCardLaunch } = require('../../src/services/ask/askCapabilityCardLaunch.ts');
const { resolveAskRoutingCascade } = require('../../src/services/ask/askRoutingCascade.ts');
const { getSkillForOperation } = require('../../src/services/skills/skillRegistry.ts');
const { ASK_OPERATION_CAPABILITY } = require('../../src/services/intelligence/capabilitySkillGuidanceBridge.registry.ts');
const { HomeHabitCoachService } = require('../../src/services/homeHabitCoach/homeHabitCoachService.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');

const NOW = new Date('2026-09-23T12:00:00.000Z');
const PAGE = '/dashboard/properties/p1/tools/home-habit-coach';
const originals = { prisma: prismaModule.prisma, list: HomeHabitCoachService.prototype.listActiveHabits, generate: HomeHabitCoachService.prototype.generateHabits, resolveAccess: propertyAccess.resolvePropertyAccess };
let calls;

const habit = (id, overrides = {}) => ({
  id, status: 'ACTIVE', titleOverride: null, descriptionOverride: null, reasonSummary: `Why ${id}`,
  dueAt: null, snoozedUntil: null, linkedMaintenanceTaskId: null, routineAdherence: null,
  reminderSchedule: { channel: 'IN_APP', nextReminderAt: null, cadenceLabel: 'Monthly' },
  habitTemplate: { title: `Habit ${id}`, shortDescription: `Short ${id}`, category: 'HVAC', cadence: 'MONTHLY', difficulty: 'EASY', estimatedMinutes: 10 },
  ...overrides,
});
const view = (overrides = {}) => ({
  habits: [
    habit('due', { dueAt: new Date('2026-09-20T00:00:00.000Z') }),
    habit('next'),
    habit('routine', { linkedMaintenanceTaskId: 't1', routineAdherence: { linkedTaskId: 't1', linkedTaskStatus: 'PENDING', lastCompletedDate: '2026-09-01T00:00:00.000Z', nextDueDate: '2026-10-01T00:00:00.000Z' } }),
    habit('snoozed', { status: 'SNOOZED', snoozedUntil: new Date('2026-10-05T00:00:00.000Z') }),
    habit('woke', { status: 'SNOOZED', snoozedUntil: new Date('2026-09-01T00:00:00.000Z') }),
  ],
  hasMore: false, nextCursor: null,
  ...overrides,
});

function install() {
  calls = [];
  prismaModule.prisma = new Proxy({}, {
    get(_target, model) {
      if (model === 'then') return undefined;
      throw new Error(`Unexpected prisma.${String(model)} access`);
    },
  });
  HomeHabitCoachService.prototype.listActiveHabits = async function (...args) { calls.push(args); return view(); };
  propertyAccess.resolvePropertyAccess = async () => ({ role: 'VIEWER', userId: 'u1', propertyId: 'p1' });
}

function restore() {
  prismaModule.prisma = originals.prisma;
  HomeHabitCoachService.prototype.listActiveHabits = originals.list;
  HomeHabitCoachService.prototype.generateHabits = originals.generate;
  propertyAccess.resolvePropertyAccess = originals.resolveAccess;
}

test.beforeEach(install);
test.afterEach(restore);

test('the operation reads listActiveHabits with the page\'s own options and never generates habits', async () => {
  let generated = false;
  HomeHabitCoachService.prototype.generateHabits = async () => { generated = true; };
  await capabilityInvoke('HOME_HABITS', { userId: 'u1', propertyId: 'p1', message: 'Show my home habits' });
  assert.deepEqual(calls, [['p1', { includeSnoozed: true, limit: HOME_HABITS_ASK_LIMIT }]]);
  assert.equal(HOME_HABITS_ASK_LIMIT, 50);
  assert.equal(generated, false);
});

test('habits keep the coach\'s ranked order, split into my routine, suggested and snoozed', () => {
  const result = homeHabitsFromView(view(), 'p1', NOW);
  assert.equal(result.status, 'ANSWERED');
  assert.equal(result.reasonCode, 'HOME_HABITS_OVERDUE');
  assert.equal(result.blocks[0].title, '3 habits to work on, 1 past their suggested date');
  assert.match(result.blocks[0].body, /1 already in your maintenance routine; 1 snoozed/);
  const list = result.blocks.find((block) => block.id === 'home-habits-items');
  // What is already looked after comes first; among the suggestions, those past their date lead.
  assert.deepEqual(list.sections.map((section) => [section.title, section.items.map((row) => row.id)]), [
    ['My routine', ['routine']],
    ['Suggested for me', ['due', 'next', 'woke']],
    ['Snoozed', ['snoozed']],
  ]);
  assert.deepEqual(list.sections.flatMap((section) => section.items.map((row) => row.countLabel)), ['1', '2', '3', '4', '5'], 'numbered across groups');
  assert.equal(list.sections[1].items[0].tone, 'CAUTION');
  assert.equal(list.sections[1].items[1].tone, 'DEFAULT');
  const [due] = list.sections[1].items;
  assert.equal(due.title, 'Habit due');
  assert.equal(due.description, 'Why due');
  assert.deepEqual(due.meta, ['Monthly', 'Easy', 'About 10 min', 'Suggested for Sep 20, 2026']);
  assert.doesNotMatch(due.detail, /Why it was suggested/, 'the reason is already on the card');
  assert.match(due.detail, /How often: Monthly/);
  // The review opens inside Ask (see homeHabitReviewWrites.test.js); a row never links to the desktop page.
  assert.equal(due.href, undefined);
  const [routine] = list.sections[0].items;
  assert.equal(routine.status, 'In your maintenance routine');
  assert.ok(routine.meta.includes('Next due Oct 1, 2026'), routine.meta.join('|'));
  assert.match(routine.detail, /Last done: Sep 1, 2026/);
  assert.ok(list.sections[2].items[0].meta.includes('Snoozed until Oct 5, 2026'));
  const next = result.blocks.find((block) => block.id === 'home-habits-next');
  assert.deepEqual(next.actions.map((action) => [action.id, action.operationId, action.entityId ?? null]), [['habits-review-first', 'HOME_HABITS', 'due'], ['habits-show-maintenance', 'MAINTENANCE_STATUS', null]]);
  assert.equal(JSON.stringify(result).includes('/tools/home-habit-coach'), false);
});

test('more habits than shown are disclosed; an empty coach is not an all-clear', () => {
  const big = homeHabitsFromView(view({ hasMore: true }), 'p1', NOW);
  assert.equal(big.status, 'READY_WITH_LIMITATIONS');
  assert.match(big.blocks.find((block) => block.type === 'LIMITATION').body, /first 5 habits/);
  const empty = homeHabitsFromView(view({ habits: [] }), 'p1', NOW);
  assert.equal(empty.reasonCode, 'HOME_HABITS_EMPTY');
  assert.equal(empty.blocks[0].title, 'No home habits are suggested yet');
  assert.match(empty.blocks[0].body, /does not mean nothing needs care/);
  assert.equal(empty.blocks.some((block) => block.type === 'GROUPED_LIST'), false);
});

test('every block and the boundary survive the answer-trust validator, and the empty state offers no link out of Ask', () => {
  const raw = homeHabitsFromView(view({ hasMore: true }), 'p1', NOW);
  const result = { ...raw, parameters: { answerTrustEvidence: { schemaVersion: '1.0', sources: [{ sourceId: 'home-habits.read', operationId: 'HOME_HABITS', status: 'COMPLETE', scope: 'FULL', freshness: 'CURRENT', observedAt: '2026-09-23T00:00:00.000Z' }] } } };
  const { result: validated } = validateAskAnswerTrust({ question: 'Show my home habits', operationId: 'HOME_HABITS', result, propertyId: 'p1' });
  assert.deepEqual(validated.blocks.map((block) => block.id), result.blocks.map((block) => block.id));
  // The listed summary carries no action. The empty one offers Suggest habits to someone who can change the home (and says who can, to a viewer), never a page.
  assert.deepEqual(result.blocks[0].actions, []);
  const viewer = homeHabitsFromView(view({ habits: [] }), 'p1', NOW, false).blocks[0];
  assert.deepEqual(viewer.actions, []);
  assert.match(viewer.body, /contributor or owner of this home can ask for some/);
  const contributor = homeHabitsFromView(view({ habits: [] }), 'p1', NOW, true).blocks[0];
  assert.deepEqual(contributor.actions.map((action) => [action.id, action.interactionType, action.operationId, action.href]),
    [['generate-home-habits', 'START_WORKFLOW', 'HOME_HABITS_GENERATE', undefined], ['home-habit-coach-settings', 'START_WORKFLOW', 'HOME_HABIT_PREFERENCES_COMMAND', undefined]]);
  assert.match(contributor.body, /nothing is added until you confirm/);
  assert.doesNotMatch(contributor.body, /open it/i);
  assert.deepEqual(homeHabitsFromView(view({ habits: [{ ...view().habits?.[0] }].filter(Boolean) }), 'p1', NOW, true).blocks[0].actions.filter((action) => action.id === 'generate-home-habits'), [], 'with habits listed there is nothing to generate here');
});

test('habit phrasing routes here; maintenance due, next actions and the status board do not', () => {
  const route = (message) => resolveAskRoutingCascade(message, { localRoutingEnabled: true }).operation.operationId;
  for (const message of ['Show my home habits', 'What habits should I build for my home?', 'Open my habit coach', 'Which home care habits should I pick up?']) {
    assert.equal(route(message), 'HOME_HABITS', message);
  }
  assert.equal(route('What maintenance is due?'), 'MAINTENANCE_STATUS');
  assert.equal(route('What should I do next for my home?'), 'HOME_ACTIONS');
  assert.equal(route('Show my status board'), 'HOME_STATUS_BOARD');
});

test('the operation is fully registered: its own skill, the bridge, and the card launch', () => {
  assert.equal(getSkillForOperation('HOME_HABITS').id, 'home-habit-coach');
  assert.equal(ASK_OPERATION_CAPABILITY.HOME_HABITS, 'home-habit-coach');
  const launch = capabilityCardLaunch('home-habit-coach').inlineLaunch;
  assert.equal(resolveAskRoutingCascade(launch.message, { localRoutingEnabled: true }).operation.operationId, 'HOME_HABITS');
});
