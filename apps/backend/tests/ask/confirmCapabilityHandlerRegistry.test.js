const test = require('node:test');
const { readAskOrchestratorSources } = require('../helpers/askOrchestratorSources.js');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

require('ts-node/register');

const { ASK_DOMAIN_COMMAND_REGISTRY } = require('../../src/services/ask/askDomainCommandRegistry.ts');
const { validateConfirmCapabilityHandlerRegistry } = require('../../src/services/ask/confirmCapabilityHandlerRegistry.ts');
// Side-effect import: askOrchestrator.service.ts registers its 38 confirm
// handlers against the confirm capability registry at module load, exactly
// as index.ts's own production bootstrap does before running
// validateConfirmCapabilityHandlerRegistry.
require('../../src/services/ask/askOrchestrator.service.ts');

test('every one of the confirmation-required Ask commands resolves to a registered confirm capability handler', () => {
  const commandIds = Object.keys(ASK_DOMAIN_COMMAND_REGISTRY);
  // 25 from Phase 2's original if/else-chain migration + CAPTURE_FACT_CONFIRM/
  // CAPTURE_EVENT_CONFIRM (this revision; implementation plan §8; FRD §19/§20)
  // + CAPTURE_WARRANTY_CONFIRM (Phase 3 warranty capture writer, §9/§22)
  // + SELLER_PREP_ITEM_DECISION (Phase 7 write-path slice, §13; FRD §31)
  // + CAPTURE_EVIDENCE_CONFIRM (Phase 2 external review, §8/§4.2; FRD §23).
  // + HOME_EVENT_RADAR_MARK_DONE/FEEDBACK (FRD v1.40).
  // + HOME_EVENT_RADAR_TASK/PREFERENCES (FRD v1.41).
  // + RECALL_MATCH_UPDATE (Group B recall-mutation follow-up, gap audit §17; FRD v1.163).
  // + HOME_HABIT_UPDATE (Home Habit Coach review actions).
  // + SEASONAL_CHECKLIST_SETUP (Add these to my tasks on the seasonal answer).
  // + DIY_STEP_UPDATE (DIY step command, step 6 of the stateful GUIDE).
  // + DIY_PROJECT_COMPLETE and DIY_PROJECT_ABANDON (DIY project commands, step 7B).
  // + DIY_COMPLETION_RECOVER (DIY completion recovery, step 7C).
  // + DIY_PROJECT_START (step 8, project creation from Ask).
  // Derived, not counted: validateConfirmCapabilityHandlerRegistry() reports any confirmation-required command without a handler.
  assert.ok(commandIds.length > 0);
  assert.deepEqual(validateConfirmCapabilityHandlerRegistry(), []);
});

test('confirmAskExecution no longer branches on operationId for its write dispatch (Test G, implementation plan §4.9)', () => {
  const orchestrator = readAskOrchestratorSources();
  const confirmStart = orchestrator.indexOf('export async function confirmAskExecution(');
  assert.ok(confirmStart >= 0);
  const confirmEnd = orchestrator.indexOf('\nexport async function cancelAskExecution(', confirmStart);
  assert.ok(confirmEnd > confirmStart);
  const confirmBody = orchestrator.slice(confirmStart, confirmEnd);
  assert.equal(/execution\.operationId === '[A-Z_]+'/.test(confirmBody), false);
  assert.match(confirmBody, /await confirmCapabilityInvoke\(execution\.operationId as AskOperationId, \{/);
});

test('every confirmation command\'s adapterKey is registered exactly once, by the orchestrator or a handler file, as a named function or an inline one', () => {
  const sources = readAskOrchestratorSources(); // the orchestrator plus every file under support/, handlers/ and execution/
  for (const definition of Object.values(ASK_DOMAIN_COMMAND_REGISTRY)) {
    const escapedKey = definition.adapterKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const registrations = sources.match(new RegExp(`registerConfirmCapabilityHandler\\('${escapedKey}',`, 'g')) ?? [];
    assert.equal(registrations.length, 1, `expected exactly one confirm handler registration for adapter "${definition.adapterKey}" (${definition.id}), found ${registrations.length}`);
  }
});
