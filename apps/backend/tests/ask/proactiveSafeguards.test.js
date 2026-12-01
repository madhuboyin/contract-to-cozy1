require('ts-node/register');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { AskPresentationBlockSchema } = require('../../src/productFramework/ask/ask.contract');

test('proactive insight contract carries source, subject, freshness, why-now, and dispositions', () => {
  const block = AskPresentationBlockSchema.parse({
    type: 'PROACTIVE_INSIGHT', id: 'signal-1', title: 'Review this change', body: 'A monitored fact changed.', tone: 'CAUTION',
    triggerSource: 'MAINTENANCE_DEADLINE_MONITOR',
    source: { label: 'Recorded maintenance due date', observedAt: '2026-12-01T12:00:00.000Z' },
    affectedSubject: { kind: 'PROPERTY', id: 'property-1', label: 'This home' },
    whyNow: 'The task entered its reminder window.',
    availableDispositions: ['DISMISS', 'REMIND_LATER', 'ALREADY_HANDLED'], actions: [],
  });
  assert.equal(block.type, 'PROACTIVE_INSIGHT');
  assert.equal(block.source.observedAt, '2026-12-01T12:00:00.000Z');
  assert.equal(AskPresentationBlockSchema.safeParse({ ...block, source: { label: 'Source', observedAt: 'not-a-date' } }).success, false);
});

test('all proactive producers supply the complete explainability envelope', () => {
  for (const relative of [
    '../../src/services/maintenanceReminder.service.ts',
    '../../src/refinanceRadar/refinanceRateMonitor.service.ts',
    '../../src/modules/homeEventRadar/services/radarNotificationDelivery.service.ts',
  ]) {
    const source = fs.readFileSync(path.join(__dirname, relative), 'utf8');
    for (const field of ['source:', 'affectedSubject:', 'whyNow:', 'availableDispositions:']) assert.match(source, new RegExp(field));
  }
});

test('proactive creation rejects command operations and non-local review destinations before persistence', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/services/ask/askNotificationContinuation.service.ts'), 'utf8');
  const commandGuard = source.indexOf("definition.family === 'COMMAND'");
  const destinationGuard = source.indexOf("input.domainAction.href.startsWith('/dashboard')");
  const transaction = source.indexOf('prisma.$transaction');
  assert.ok(commandGuard > 0 && commandGuard < transaction);
  assert.ok(destinationGuard > 0 && destinationGuard < transaction);
  assert.match(source, /A proactive continuation cannot directly invoke a consequential command/);
});

