require('ts-node/register');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const usage = require('../../src/services/ask/preferenceUsageContext');

test('only an explicit answer-without-saved-preferences request suppresses one turn', async () => {
  assert.equal(usage.shouldUseSavedPreferences('Should I replace the furnace?'), true);
  assert.equal(usage.shouldUseSavedPreferences('Answer this again without my saved preferences.'), false);
  assert.equal(usage.savedPreferenceUseEnabled(), true);
  await usage.withSavedPreferenceUsage(false, async () => assert.equal(usage.savedPreferenceUseEnabled(), false));
  assert.equal(usage.savedPreferenceUseEnabled(), true);
});

test('preference suppression is async-request scoped, not a process-global toggle', async () => {
  const [without, withPreferences] = await Promise.all([
    usage.withSavedPreferenceUsage(false, async () => { await Promise.resolve(); return usage.savedPreferenceUseEnabled(); }),
    usage.withSavedPreferenceUsage(true, async () => { await Promise.resolve(); return usage.savedPreferenceUseEnabled(); }),
  ]);
  assert.deepEqual([without, withPreferences], [false, true]);
});

test('both durable preference readers fail closed inside a suppressed turn', () => {
  const askMemory = fs.readFileSync(path.join(__dirname, '../../src/services/ask/preferenceMemory.service.ts'), 'utf8');
  const decisionMemory = fs.readFileSync(path.join(__dirname, '../../src/services/decisionPlatform/decisionPreferenceService.ts'), 'utf8');
  const execution = fs.readFileSync(path.join(__dirname, '../../src/services/ask/execution/createAskExecution.ts'), 'utf8');
  assert.match(askMemory, /if \(!savedPreferenceUseEnabled\(\)\) return \[\]/);
  assert.match(decisionMemory, /if \(!savedPreferenceUseEnabled\(\)\) return \{/);
  assert.match(execution, /withSavedPreferenceUsage\(shouldUseSavedPreferences\(routingMessage\)/);
});

