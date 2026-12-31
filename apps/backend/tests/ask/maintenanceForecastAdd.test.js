const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

// "Add to maintenance" on a forecast row (FRD v1.670), from the list through the form and review to the saved task. The registered handlers run; prisma,
// the access check, the forecast and the task writer are fakes.
const prismaModule = require('../../src/lib/prisma.ts');
const forecast = require('../../src/services/maintenancePrediction.service.ts');
const propertyAccess = require('../../src/services/propertyAccess.service.ts');
const { PropertyMaintenanceTaskService } = require('../../src/services/PropertyMaintenanceTask.service.ts');
require('../../src/services/ask/askOrchestrator.service.ts');
const { capabilityInvoke } = require('../../src/services/ask/capabilityHandlerRegistry.ts');
const { confirmCapabilityInvoke } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
const { getAskDomainCommandByOperation } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { maintenanceTaskCreateResult } = require('../../src/services/ask/handlers/maintenance.handler.ts');
const { isAskActionApplicable } = require('../../src/services/ask/askAnswerTrustPolicy.ts');
const { AskPresentationBlockSchema, AskCaptureRequestSchema } = require('../../src/productFramework/ask/ask.contract.ts');
const { MAINTENANCE_FORECAST_ADD_ACTION: ADD } = require('../../src/services/ask/support/maintenanceForecastAdd.ts');

const real = { prisma: prismaModule.prisma, access: propertyAccess.resolvePropertyAccess, list: forecast.listForecast, reconcile: forecast.reconcileForecast, create: PropertyMaintenanceTaskService.createUserTask };
const furnace = { id: 'i1', name: 'Furnace', category: 'HVAC', isVerified: true, lastServicedOn: null };
const need = { id: 'f1', propertyId: 'p1', inventoryItemId: 'i1', taskName: 'Filter Change', predictedDate: new Date('2030-03-01T00:00:00Z'), priority: 3, status: 'PENDING', reasoning: 'Filters every three months.', confidenceScore: 1, updatedAt: new Date('2026-12-01T00:00:00Z'), inventoryItem: furnace, booking: null };
let role; let tasks; let items; let created;

test.beforeEach(() => {
  role = 'CONTRIBUTOR'; tasks = []; created = [];
  items = [{ id: 'i1', name: 'Furnace', room: { name: 'Basement' } }, { id: 'i2', name: 'Dryer', room: null }];
  const models = {
    propertyMaintenanceTask: { findMany: async (args) => (args.where.inventoryItemId ? tasks : []), findUnique: async () => null },
    property: { findUnique: async () => ({ timezone: 'America/Chicago' }) },
    inventoryItem: { findMany: async () => items, findFirst: async ({ where }) => items.find((item) => item.id === where.id) ?? null },
    askExecution: { findMany: async () => [] },
  };
  prismaModule.prisma = new Proxy({}, { get: (_t, model) => (model === 'then' ? undefined : new Proxy({}, { get(_u, method) { if (!models[model]?.[method]) throw new Error(`Unexpected prisma.${String(model)}.${String(method)}`); return models[model][method]; } })) });
  propertyAccess.resolvePropertyAccess = async () => ({ role, userId: 'u1', propertyId: 'p1' });
  forecast.listForecast = async () => [need]; forecast.reconcileForecast = async () => [need];
  PropertyMaintenanceTaskService.createUserTask = async (...args) => { created.push(args[2]); return { id: 't1', title: args[2].title, status: 'PENDING', priority: 'MEDIUM', isRecurring: true, frequency: 'QUARTERLY', nextDueDate: null, createdAt: new Date() }; };
});
test.after(() => { prismaModule.prisma = real.prisma; propertyAccess.resolvePropertyAccess = real.access; forecast.listForecast = real.list; forecast.reconcileForecast = real.reconcile; PropertyMaintenanceTaskService.createUserTask = real.create; });

const list = async () => {
  const result = await capabilityInvoke('MAINTENANCE_FORECAST', { userId: 'u1', propertyId: 'p1', message: 'What maintenance is coming up for my home?' });
  for (const block of result.blocks) AskPresentationBlockSchema.parse(block);
  return result.blocks.find((block) => block.id === 'maintenance-forecast-items').sections[0].items[0];
};
const add = (over = {}) => capabilityInvoke('MAINTENANCE_TASK_CREATE', { userId: 'u1', propertyId: 'p1', message: ADD.message, launchContext: { surface: 'ASK_WORKSPACE', operationId: 'MAINTENANCE_TASK_CREATE', entityType: 'MAINTENANCE_FORECAST', entityId: 'f1', ...over } });

test('a row offers the add to someone who can add, and not when the task is already there', async () => {
  const [action] = (await list()).actions;
  assert.equal(action.label, 'Add to maintenance');
  assert.equal(isAskActionApplicable({ action, operationId: 'MAINTENANCE_FORECAST', propertyId: 'p1', householdRole: 'CONTRIBUTOR', authoritativeSourceAvailable: true }), true, 'the answer check keeps it');
  tasks = [{ title: 'Filter Change for Furnace', inventoryItemId: 'i1' }];
  const has = await list();
  assert.equal(has.actions, undefined);
  assert.ok(has.meta.includes('Already in your tasks'));
  tasks = []; role = 'VIEWER';
  assert.equal((await list()).actions, undefined);
});

test('it opens the form filled in, saves nothing, and the confirmed task belongs to the item', async () => {
  const opened = await add();
  assert.equal(opened.status, 'NEEDS_CONTEXT');
  const [form] = opened.captureRequests;
  assert.deepEqual(form.inputSchema.fields.map((field) => field.key), ['title', 'priority', 'isRecurring', 'frequency', 'nextDueDate', 'estimatedCostUsd', 'inventoryItemId', 'description']);
  assert.equal(form.inputSchema.fields.at(-1).inputSchema.type, 'LONG_TEXT');
  assert.deepEqual(form.currentAnswer, { title: 'Filter Change for Furnace', priority: 'MEDIUM', nextDueDate: { precision: 'EXACT_DATE', value: '2030-03-01' }, isRecurring: true, frequency: 'QUARTERLY', inventoryItemId: 'i1', description: 'Filters every three months.' });
  const review = await maintenanceTaskCreateResult('u1', 'p1', ADD.message, { title: 'Filter Change for Furnace', priority: 'MEDIUM', nextDueDate: '2030-03-01', isRecurring: true, frequency: 'QUARTERLY', inventoryItemId: 'i1' });
  assert.equal(review.confirmation.fields.find((field) => field.label === 'For').value, 'Furnace (Basement)');
  assert.equal(created.length, 0);
  await confirmCapabilityInvoke('MAINTENANCE_TASK_CREATE', { userId: 'u1', execution: { id: 'e1', propertyId: 'p1' }, parameters: review.parameters, access: { role }, command: getAskDomainCommandByOperation('MAINTENANCE_TASK_CREATE') });
  assert.equal(created[0].inventoryItemId, 'i1');
  assert.equal(created[0].templateId, undefined);
});

test('a need that is gone adds nothing, and an item that is gone is asked for again', async () => {
  assert.equal((await add({ entityId: 'gone' })).reasonCode, 'MAINTENANCE_FORECAST_NEED_UNAVAILABLE');
  const again = await maintenanceTaskCreateResult('u1', 'p1', ADD.message, { title: 'Filter Change', priority: 'MEDIUM', isRecurring: false, inventoryItemId: 'sold' });
  assert.equal(again.status, 'NEEDS_CONTEXT');
  assert.match(again.blocks[0].body, /no longer recorded/);
  assert.equal(again.captureRequests[0].currentAnswer.inventoryItemId, undefined);
  assert.equal(again.captureRequests[0].currentAnswer.title, 'Filter Change');
});

test('the task stays tied to its forecast when it is renamed in the form, through the review to the saved task', async () => {
  const opened = await add();
  assert.equal(opened.parameters.maintenanceForecastRule, 'HVAC_FILTER_CHANGE');
  const review = await maintenanceTaskCreateResult('u1', 'p1', ADD.message, { title: 'Swap the furnace filter', priority: 'MEDIUM', isRecurring: false, inventoryItemId: 'i1' }, null, { forecastRule: opened.parameters.maintenanceForecastRule });
  await confirmCapabilityInvoke('MAINTENANCE_TASK_CREATE', { userId: 'u1', execution: { id: 'e1', propertyId: 'p1' }, parameters: review.parameters, access: { role }, command: getAskDomainCommandByOperation('MAINTENANCE_TASK_CREATE') });
  assert.equal(created[0].title, 'Swap the furnace filter');
  assert.equal(created[0].forecastRule, 'HVAC_FILTER_CHANGE');
  tasks = [{ title: 'Swap the furnace filter', forecastRule: 'HVAC_FILTER_CHANGE', inventoryItemId: 'i1' }];
  assert.equal((await list()).actions, undefined, 'not offered twice');
  tasks = [{ title: 'Filter Change for Furnace', forecastRule: 'HVAC_TUNE_UP', inventoryItemId: 'i1' }];
  assert.equal((await list()).actions.length, 1, 'the saved rule decides over the title');
});

test('a home with hundreds of items offers all of them, and an unreadable list is said so', async () => {
  items = [...Array.from({ length: 450 }, (_, n) => ({ id: `n${n}`, name: `Appliance ${n}`, room: null })), items[0]];
  let asked; const read = prismaModule.prisma.inventoryItem.findMany;
  const swap = (findMany) => { const models = prismaModule.prisma; prismaModule.prisma = new Proxy({}, { get: (_t, model) => (model === 'inventoryItem' ? { findMany } : models[model]) }); };
  swap(async (args) => { asked = args; return read(args); });
  const [form] = (await add()).captureRequests;
  AskCaptureRequestSchema.parse(form);
  assert.equal(asked.take, undefined);
  assert.equal(form.inputSchema.fields.find((field) => field.key === 'inventoryItemId').inputSchema.options.length, 451);
  assert.equal(form.currentAnswer.inventoryItemId, 'i1');
  swap(async () => { throw new Error('down'); });
  const failed = await add();
  assert.match(failed.blocks[0].body, /could not be loaded/);
  assert.doesNotMatch(failed.blocks[0].body, /no longer recorded/);
  assert.equal(failed.captureRequests[0].inputSchema.fields.some((field) => field.key === 'inventoryItemId'), false);
});
