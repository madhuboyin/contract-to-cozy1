// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { createHash } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { type AskPresentationBlock, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { resolveAskOperation, type AskOperationId, type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { getHomeActionFeed } from '../../homeActions.service';
import { AgentRuntimeAuthorizationError, AgentRuntimeCasConflictError, AgentRuntimeDisabledError, AgentRuntimeStateError, invokeAgentRuntime } from '../../agents/agentRuntime.service';
import type { AgentRunStatusProjection, HvacSpecialistHomeActionOrigin } from '../../agents/agentRuntime.contract';
import { inventoryAddItemAction, inventoryViewItemAction } from './inventoryAskActions';
import { askContextFingerprint, durableFreeTextClarification, ensurePropertyAccess, formatOutcomeCents, outcomeSummaryBlock } from '../askHandlerSupport';
import * as decisionThreadService from '../../decisionPlatform/decisionThreadService';
import * as decisionPreferenceService from '../../decisionPlatform/decisionPreferenceService';
import { assumptionsItemsForSnapshot, decisionProgressBlock, evidenceItemsForCanonicalFacts, recommendationChangeBlock, type HvacEvidenceSourceItem, whyNowBlock } from '../decisionThreadPresentationBlocks';
import * as outcomeObservationService from '../../decisionPlatform/outcomeObservationService';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { ANSWER_WITHOUT_SAVED_PREFERENCES } from '../preferenceUsageContext';

export async function hvacDecisionStartContextVersion(propertyId: string, inventoryItemId: string): Promise<string> {
  const item = await prisma.inventoryItem.findFirst({ where: { id: inventoryItemId, propertyId }, select: { id: true, updatedAt: true } });
  return askContextFingerprint(item ? [item.id, item.updatedAt.toISOString()] : ['missing', inventoryItemId]);
}

export async function hvacDecisionThreadVersionFingerprint(threadId: string): Promise<string> {
  const thread = await prisma.decisionThread.findUnique({ where: { id: threadId }, select: { id: true, version: true, lifecycleStatus: true } });
  return askContextFingerprint(thread ? [thread.id, thread.version, thread.lifecycleStatus] : ['missing', threadId]);
}

// HvacRepairReplaceVerdict is ordinal (REPAIR < MONITOR < REPLACE), not
// binary -- comparing verdict codes directly would mislabel, e.g., a
// REPLACE-to-MONITOR shift as "favors repair" when it's really just "less
// urgent to replace." Rank the two verdicts and compare ranks instead.
export const HVAC_VERDICT_RANK: Record<string, number> = { REPAIR: 0, MONITOR: 1, REPLACE: 2 };

// D01 fix (docs/architecture/ASK_COZY_PHASE7_DECISIONS_ACCEPTANCE_VERIFICATION.md):
// a separate, wider function from preferenceReferenceBlocksForSnapshot above
// -- NOT a drop-in replacement -- because it also pushes EVIDENCE and
// ASSUMPTIONS blocks, and only HVAC_DECISION_START/CONTINUE's registry
// entries declare those (HVAC_DECISION_SCENARIO's confirm handler, the
// other consumer of the plain preference-only function, does not). Used
// only by hvacDecisionStartResult/hvacDecisionContinueResult's own 3 read
// paths below, never by a confirm handler. RecommendationSnapshot.canonicalFactReferences
// only stores {entityType, entityId, fieldPath} references, not values --
// EVIDENCE resolves them against the live, currently-passed InventoryItem
// (per "current...evidence loaded"), not what the values were at generation
// time. `item` is optional only for defensiveness -- every real call site
// has already resolved one by the time this is called.
async function hvacDecisionDisclosureBlocks(
  idPrefix: string,
  snapshot: { preferenceReferenceIds: string[]; canonicalFactReferences: unknown; engineVersion: string } | null | undefined,
  item: HvacEvidenceSourceItem | null,
): Promise<AskPresentationBlock[]> {
  if (!snapshot) return [];
  const details = await decisionPreferenceService.getPreferenceReferenceDetails(snapshot.preferenceReferenceIds);
  const blocks: AskPresentationBlock[] = details.map((detail) => ({
    type: 'PREFERENCE_REFERENCE', id: `${idPrefix}-preference-${detail.definitionId.toLowerCase().replace(/_/g, '-')}`,
    title: detail.definitionId === 'OWNERSHIP_HORIZON' ? 'Using your confirmed plan' : 'Using your confirmed preference',
    preferenceKey: detail.definitionId, summary: detail.summary, visibility: detail.visibility,
    confirmedAt: detail.confirmedAt ? detail.confirmedAt.toISOString() : null,
    expiresAt: detail.expiresAt ? detail.expiresAt.toISOString() : null,
    withoutPreferenceQuestion: ANSWER_WITHOUT_SAVED_PREFERENCES,
  }));
  if (item) {
    const evidenceItems = evidenceItemsForCanonicalFacts(snapshot.canonicalFactReferences, item);
    if (evidenceItems.length) blocks.push({ type: 'EVIDENCE', id: `${idPrefix}-evidence`, title: 'What this is based on', items: evidenceItems });
  }
  blocks.push({ type: 'ASSUMPTIONS', id: `${idPrefix}-assumptions`, title: 'Assumptions used', items: assumptionsItemsForSnapshot(details, snapshot.engineVersion) });
  return blocks;
}

async function findHvacItemForMessage(propertyId: string, message: string, focusedInventoryItemId?: string | null): Promise<{ items: { id: string; name: string }[]; item: { id: string; name: string; condition: string; installedOn: Date | null; updatedAt: Date } | null }> {
  const items = await prisma.inventoryItem.findMany({ where: { propertyId, category: 'HVAC' }, select: { id: true, name: true, condition: true, installedOn: true, updatedAt: true }, take: 50 });
  const lower = message.toLowerCase();
  const matched = focusedInventoryItemId
    ? items.find((candidate) => candidate.id === focusedInventoryItemId)
    : items.find((candidate) => lower.includes(candidate.name.toLowerCase()));
  // A system the person picked is that system or none: a pick that no longer exists is asked again, never swapped for another one.
  const item = matched ?? (!focusedInventoryItemId && items.length === 1 ? items[0] : null);
  return { items, item };
}

type HvacLaunchContext = CreateAskExecutionRequest['launchContext'];

const pickedHvacItemId = (launchContext?: HvacLaunchContext): string | null =>
  (launchContext?.entityType === 'INVENTORY_ITEM' && launchContext.entityId ? launchContext.entityId : null);

/** "Which system?" is answered by tapping one: each recorded system carries the same question, asked about that system. Nothing recorded offers adding one. */
function chooseHvacSystemResult(operationId: AskOperationId, message: string, items: readonly { id: string; name: string }[], question: string): AskOperationResult {
  if (!items.length) {
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'HVAC_DECISION_ITEM_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'hvac-decision-no-item', title: 'No HVAC system recorded', body: 'Add your heating or cooling system first, then ask again.', tone: 'CAUTION', actions: [{ ...inventoryAddItemAction(), label: 'Add HVAC system' }] }],
      suggestions: [],
    };
  }
  const asked = message.split('\nClarification:')[0].replace(/\s+/g, ' ').trim();
  const sections = [{ id: 'items', title: 'Your HVAC systems', count: items.length, items: items.slice(0, 20).map((candidate) => ({
    id: candidate.id, title: candidate.name, entityType: 'INVENTORY_ITEM', description: null, meta: [], status: null, href: null,
    actions: [{
      id: 'select-hvac-system', label: 'Choose this system', interactionType: 'CONVERSATION_CONTINUE' as const,
      message: `${candidate.name}: ${asked}`.slice(0, 300), operationId, style: 'PRIMARY' as const,
    }],
  })) }];
  return {
    status: 'NEEDS_ENTITY', reasonCode: operationId === 'HVAC_DECISION_START' ? 'HVAC_DECISION_ITEM_AMBIGUOUS' : 'HVAC_DECISION_ITEM_REQUIRED',
    ...durableFreeTextClarification(operationId, question),
    // Its own list id: the shared inventory pick list shows only the inventory buttons it knows on the website, and would hide these.
    blocks: [{
      type: 'GROUPED_LIST', filters: [], id: 'hvac-system-selection', title: question, description: 'Choose one to continue. Nothing has changed.', sections,
      collection: collectionDescriptor({ sourceTotal: items.length, fetchedCount: items.length, sections, nextPageAvailable: false }), actions: [],
    }],
    suggestions: [],
  };
}

/**
 * A chip launched from a specific decision thread carries that thread as `launchContext`. Resolve it to the thread's HVAC item so the
 * destination operates on that system instead of re-resolving from the message text. `null` = no thread focus; `INACTIVE` = the
 * focused thread is no longer an active HVAC decision on this property (never substitute a different one). A system picked from the
 * "which system?" list arrives as `INVENTORY_ITEM` and is that system.
 */
export async function focusedHvacThreadItem(propertyId: string, launchContext?: HvacLaunchContext): Promise<{ inventoryItemId: string } | 'INACTIVE' | null> {
  const picked = pickedHvacItemId(launchContext);
  if (picked) return { inventoryItemId: picked };
  if (launchContext?.entityType !== 'DECISION_THREAD' || !launchContext.entityId) return null;
  const thread = await prisma.decisionThread.findFirst({
    where: {
      id: launchContext.entityId, propertyId, decisionDefinitionId: 'HVAC_REPAIR_REPLACE', primaryEntityType: 'InventoryItem',
      lifecycleStatus: { in: [...decisionThreadService.ACTIVE_LIFECYCLE_STATUSES] },
    },
    select: { primaryEntityId: true },
  });
  return thread?.primaryEntityId ? { inventoryItemId: thread.primaryEntityId } : 'INACTIVE';
}

function hvacFocusedThreadInactiveResult(): AskOperationResult {
  return {
    status: 'NOT_APPLICABLE',
    reasonCode: 'HVAC_DECISION_SUBJECT_NOT_ACTIVE',
    blocks: [{
      type: 'EMPTY_STATE',
      id: 'hvac-decision-subject-not-active',
      title: 'This decision is no longer active',
      body: 'It was finished or stopped. You can start a new one whenever you like.',
      actions: [hvacStartDecisionAction('my HVAC system')],
    }],
    suggestions: [],
  };
}

export function hvacDecisionThreadAmbiguousResult(operationId: AskOperationId, candidates: { id: string; title: string; lifecycleStatus: string }[]): AskOperationResult {
  const sections = [{ id: 'threads', title: 'Open decisions', count: candidates.length, items: candidates.map((candidate) => ({
    id: candidate.id, title: candidate.title, entityType: 'DECISION_THREAD', description: null, meta: [], status: candidate.lifecycleStatus, href: null,
    actions: [{ id: 'continue-hvac-decision', label: 'Open this decision', interactionType: 'CONVERSATION_CONTINUE' as const, message: `Continue this HVAC decision: ${candidate.title}`.slice(0, 300), operationId: 'HVAC_DECISION_CONTINUE' as const, style: 'PRIMARY' as const }],
  })) }];
  return {
    status: 'NEEDS_ENTITY', reasonCode: 'HVAC_DECISION_THREAD_AMBIGUOUS',
    ...durableFreeTextClarification(operationId, 'This HVAC system has more than one open decision. Which one do you mean?'),
    blocks: [{
      type: 'GROUPED_LIST', filters: [], id: 'hvac-decision-thread-candidates', title: 'Which decision do you mean?',
      description: 'This system has more than one open repair-or-replace decision.',
      sections,
      collection: collectionDescriptor({ sourceTotal: candidates.length, fetchedCount: candidates.length, sections, nextPageAvailable: false }),
      actions: [],
    }],
    suggestions: [],
  };
}

export async function hvacDecisionStartResult(userId: string, propertyId: string, message: string, executionId: string, focusedInventoryItemId?: string | null): Promise<AskOperationResult> {
  const { items, item } = await findHvacItemForMessage(propertyId, message, focusedInventoryItemId);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_START', message, items, 'Which HVAC system is this about?');

  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'UNIQUE') {
    const { thread, change, triggerReasonCodes } = await decisionThreadService.continueHvacDecisionThread(selection.thread.id, propertyId, executionId);
    // Presentation Quality 5: the same typed, item-carrying warranty follow-up the generic repair-or-replace answer offers.
    const warrantyAction = {
      id: 'repair-replace-check-warranty', label: 'Is it under warranty?', interactionType: 'START_WORKFLOW' as const,
      message: `Is ${item.name} still under warranty?`, operationId: 'WARRANTY_LOOKUP', entityType: 'INVENTORY_ITEM', entityId: item.id, style: 'SECONDARY' as const,
    };
    const blocks: AskPresentationBlock[] = [decisionProgressBlock('hvac-decision-progress', `Repair or replace: ${item.name}`, thread, thread.currentRecommendationSnapshot, [warrantyAction])];
    if (change && thread.currentRecommendationSnapshot) {
      blocks.push(whyNowBlock('hvac-decision-why-now', thread.currentRecommendationSnapshot, triggerReasonCodes));
      blocks.push(recommendationChangeBlock('hvac-decision-change', thread.id, change));
    }
    blocks.push(...await hvacDecisionDisclosureBlocks('hvac-decision', thread.currentRecommendationSnapshot, item));
    return {
      status: 'ANSWERED', reasonCode: 'HVAC_DECISION_ALREADY_ACTIVE',
      blocks,
      suggestions: [],
    };
  }
  if (selection.kind === 'AMBIGUOUS') {
    return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_START', selection.candidates);
  }

  const contextVersion = await hvacDecisionStartContextVersion(propertyId, item.id);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_DECISION_START_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { hvacDecisionStart: { inventoryItemId: item.id }, hvacDecisionContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'hvac-decision-review', title: `Start a repair-or-replace decision for ${item.name}?`, body: 'This starts a repair-or-replace decision that you can stop and come back to. Nothing is bought and no provider is chosen.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `hvac-decision-start-${item.id}-1`, version: 1, title: `Start a repair-or-replace decision for ${item.name}?`,
      description: 'Ask looks at the condition, age, repair history and warranty you have recorded, then explains whether repairing or replacing makes more sense. You can come back to it any time.',
      fields: [{ label: 'System', value: item.name }],
      editableFields: [], confirmLabel: 'Start decision', consentText: 'Save this decision to the shared home record.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

/** "No active decision yet" is a dead end unless it can start one: the same question the homeowner would ask, sent as the declared action. */
const hvacStartDecisionAction = (itemName: string) => {
  const message = `Should I repair or replace ${itemName}?`;
  return { id: 'hvac-decision-start', label: 'Start a repair-or-replace decision', message, style: 'PRIMARY' as const, interactionType: 'START_WORKFLOW' as const, operationId: resolveAskOperation(message).operationId };
};

async function hvacDecisionContinueResult(userId: string, propertyId: string, message: string, executionId: string, focusedDecisionThreadId?: string | null, focusedInventoryItemId?: string | null): Promise<AskOperationResult> {
  if (focusedDecisionThreadId) {
    const focusedThread = await prisma.decisionThread.findFirst({
      where: {
        id: focusedDecisionThreadId,
        propertyId,
        decisionDefinitionId: 'HVAC_REPAIR_REPLACE',
        primaryEntityType: 'InventoryItem',
        lifecycleStatus: { in: [...decisionThreadService.ACTIVE_LIFECYCLE_STATUSES] },
      },
      select: { id: true, primaryEntityId: true },
    });
    if (!focusedThread?.primaryEntityId) {
      return {
        status: 'NOT_APPLICABLE',
        reasonCode: 'HVAC_DECISION_SUBJECT_NOT_ACTIVE',
        blocks: [{
          type: 'EMPTY_STATE',
          id: 'hvac-decision-subject-not-active',
          title: 'This decision is no longer active',
          body: 'It was finished or stopped. You can start a new one whenever you like.',
          actions: [hvacStartDecisionAction('my HVAC system')],
        }],
        suggestions: [],
      };
    }
    const focusedItem = await prisma.inventoryItem.findFirst({
      where: { id: focusedThread.primaryEntityId, propertyId, category: 'HVAC' },
      select: { id: true, name: true, condition: true, installedOn: true, updatedAt: true },
    });
    if (!focusedItem) {
      return {
        status: 'READY_WITH_LIMITATIONS',
        reasonCode: 'HVAC_DECISION_ITEM_UNAVAILABLE',
        blocks: [{
          type: 'EMPTY_STATE',
          id: 'hvac-decision-item-unavailable',
          title: 'That HVAC system is no longer in your inventory',
          body: 'The decision is still saved, but the system it was about can’t be found, so it can’t be continued.',
          actions: [hvacStartDecisionAction('my HVAC system')],
        }],
        suggestions: [],
      };
    }
    const { thread, change, triggerReasonCodes } = await decisionThreadService.continueHvacDecisionThread(focusedThread.id, propertyId, executionId);
    const blocks: AskPresentationBlock[] = [decisionProgressBlock('hvac-decision-progress', `Repair or replace: ${focusedItem.name}`, thread, thread.currentRecommendationSnapshot, [])];
    if (change && thread.currentRecommendationSnapshot) {
      blocks.push(whyNowBlock('hvac-decision-why-now', thread.currentRecommendationSnapshot, triggerReasonCodes));
      blocks.push(recommendationChangeBlock('hvac-decision-change', thread.id, change));
    }
    blocks.push(...await hvacDecisionDisclosureBlocks('hvac-decision', thread.currentRecommendationSnapshot, focusedItem));
    return {
      status: 'ANSWERED',
      reasonCode: 'HVAC_DECISION_RESUMED',
      parameters: { focusedDecisionThreadId: focusedThread.id },
      blocks,
      suggestions: [],
    };
  }
  const { items, item } = await findHvacItemForMessage(propertyId, message, focusedInventoryItemId);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_CONTINUE', message, items, 'Which HVAC system’s decision do you want to continue?');
  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'NONE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_NOT_STARTED',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-decision-none', title: 'No active decision for this system yet', body: `You haven’t started a repair-or-replace decision for ${item.name}.`, actions: [hvacStartDecisionAction(item.name), inventoryViewItemAction(item.name, 'SECONDARY')] }],
      suggestions: [],
    };
  }
  if (selection.kind === 'AMBIGUOUS') {
    return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_CONTINUE', selection.candidates);
  }
  const { thread, change, triggerReasonCodes } = await decisionThreadService.continueHvacDecisionThread(selection.thread.id, propertyId, executionId);
  const blocks: AskPresentationBlock[] = [decisionProgressBlock('hvac-decision-progress', `Repair or replace: ${item.name}`, thread, thread.currentRecommendationSnapshot, [])];
  if (change && thread.currentRecommendationSnapshot) {
    blocks.push(whyNowBlock('hvac-decision-why-now', thread.currentRecommendationSnapshot, triggerReasonCodes));
    blocks.push(recommendationChangeBlock('hvac-decision-change', thread.id, change));
  }
  blocks.push(...await hvacDecisionDisclosureBlocks('hvac-decision', thread.currentRecommendationSnapshot, item));
  return {
    status: 'ANSWERED', reasonCode: 'HVAC_DECISION_RESUMED',
    // selectHvacDecisionThread returned UNIQUE for this item, so this result resolved exactly one thread.
    parameters: { focusedDecisionThreadId: thread.id },
    blocks,
    suggestions: [],
  };
}

export async function hvacDecisionScenarioResult(userId: string, propertyId: string, message: string, launchContext?: HvacLaunchContext): Promise<AskOperationResult> {
  const focus = await focusedHvacThreadItem(propertyId, launchContext);
  if (focus === 'INACTIVE') return hvacFocusedThreadInactiveResult();
  const { items, item } = await findHvacItemForMessage(propertyId, message, focus?.inventoryItemId ?? null);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_SCENARIO', message, items, 'Which HVAC system is this quote for?');
  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'AMBIGUOUS') return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_SCENARIO', selection.candidates);
  if (selection.kind !== 'UNIQUE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_NOT_STARTED',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-scenario-no-thread', title: 'No open decision to compare against', body: `Start a repair-or-replace decision for ${item.name} first.`, actions: [hvacStartDecisionAction(item.name)] }],
      suggestions: [],
    };
  }

  const amountMatch = message.match(/\$\s*([\d][\d,]*(?:\.\d{2})?)/) ?? message.match(/([\d][\d,]*(?:\.\d{2})?)\s*dollars/i);
  const vendorMatch = message.match(/from\s+([A-Z][\w&' -]{1,60})/);
  if (!amountMatch) {
    // Not a captureRequests/inline-capture flow: submitAskCapture (this
    // file) only resumes a fixed allowlist of operationIds, and a scenario
    // quote amount isn't a canonical-record patch like the capture flows in
    // that allowlist -- it's a one-time input for this evaluation only. The
    // free-text clarification path (already proven for "which item" above)
    // re-resolves and re-executes this same operation with the answer, so
    // reuse it instead of a capture form with no working submission path.
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'HVAC_DECISION_SCENARIO_QUOTE_REQUIRED',
      ...durableFreeTextClarification('HVAC_DECISION_SCENARIO', 'What was the quoted replacement amount, and from which vendor?'),
      blocks: [{ type: 'SUMMARY', id: 'hvac-scenario-quote-required', title: 'What was the quote amount?', body: 'Tell Ask the amount and who quoted it, for example "$8,500 from Acme HVAC". It is only used to compare; your saved decision does not change.', tone: 'DEFAULT', actions: [] }],
      suggestions: [],
    };
  }
  const quoteAmountCents = Math.round(Number(amountMatch[1].replace(/,/g, '')) * 100);
  const vendorLabel = vendorMatch?.[1]?.trim() || 'the quoted vendor';

  const contextVersion = await hvacDecisionThreadVersionFingerprint(selection.thread.id);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_DECISION_SCENARIO_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { hvacDecisionScenario: { decisionThreadId: selection.thread.id, quoteAmountCents, vendorLabel }, hvacDecisionContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'hvac-scenario-review', title: `Compare a ${vendorLabel} quote?`, body: `Evaluate a $${(quoteAmountCents / 100).toFixed(2)} quote from ${vendorLabel} against the current recommendation. Your saved decision does not change.`, tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `hvac-decision-scenario-${selection.thread.id}-1`, version: 1, title: `Compare this ${vendorLabel} quote?`,
      description: 'Ask works out what this quote would mean for repairing or replacing. Your saved decision stays as it is.',
      fields: [{ label: 'Vendor', value: vendorLabel }, { label: 'Amount', value: `$${(quoteAmountCents / 100).toFixed(2)}` }],
      editableFields: [], confirmLabel: 'Compare quote', consentText: 'Compare this quote with my saved decision.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function hvacDecisionAbandonResult(userId: string, propertyId: string, message: string, launchContext?: HvacLaunchContext): Promise<AskOperationResult> {
  const focus = await focusedHvacThreadItem(propertyId, launchContext);
  if (focus === 'INACTIVE') return hvacFocusedThreadInactiveResult();
  const { items, item } = await findHvacItemForMessage(propertyId, message, focus?.inventoryItemId ?? null);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_ABANDON', message, items, 'Which HVAC system’s decision do you want to stop?');
  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'AMBIGUOUS') return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_ABANDON', selection.candidates);
  if (selection.kind !== 'UNIQUE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_NOT_STARTED',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-abandon-no-thread', title: 'No open decision to stop', body: `There is no active repair-or-replace decision for ${item.name}.`, actions: [inventoryViewItemAction(item.name, 'SECONDARY')] }],
      suggestions: [],
    };
  }

  const contextVersion = await hvacDecisionThreadVersionFingerprint(selection.thread.id);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_DECISION_ABANDON_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { hvacDecisionAbandon: { decisionThreadId: selection.thread.id }, hvacDecisionContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'hvac-abandon-review', title: `Stop the decision for ${item.name}?`, body: 'You can still look back at it, but it will no longer be open. Your record of the system does not change.', tone: 'CAUTION', actions: [] }],
    confirmation: {
      confirmationId: `hvac-decision-abandon-${selection.thread.id}-1`, version: 1, title: 'Stop this decision?',
      description: 'You can start a new decision for this system at any time.',
      fields: [{ label: 'System', value: item.name }],
      editableFields: [], confirmLabel: 'Stop decision', consentText: 'Stop this decision.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

// Ask Intelligence FRD Phase 10A (§19.2's fourth allowed source: "an
// explicit homeowner report marked REPORTED, not VERIFIED"). Recording an
// outcome never derives verificationStatus from the message -- see
// outcomeObservationService.recordHomeownerReportedOutcome, which always
// writes REPORTED regardless of what this function parses.
async function hvacDecisionOutcomeReportResult(userId: string, propertyId: string, message: string, launchContext?: HvacLaunchContext): Promise<AskOperationResult> {
  const focus = await focusedHvacThreadItem(propertyId, launchContext);
  if (focus === 'INACTIVE') return hvacFocusedThreadInactiveResult();
  const { items, item } = await findHvacItemForMessage(propertyId, message, focus?.inventoryItemId ?? null);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_OUTCOME_REPORT', message, items, 'Which HVAC system did this happen to?');
  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'AMBIGUOUS') return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_OUTCOME_REPORT', selection.candidates);
  if (selection.kind !== 'UNIQUE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_NOT_STARTED',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-outcome-report-no-thread', title: 'No open decision to record this against', body: `Start a repair-or-replace decision for ${item.name} first.`, actions: [hvacStartDecisionAction(item.name)] }],
      suggestions: [],
    };
  }

  const actionState: outcomeObservationService.ReportedOutcomeActionState =
    /\bstarted\b/i.test(message) && !/\b(?:completed|finished|done|already)\b/i.test(message) ? 'STARTED' : 'COMPLETED';
  const amountMatch = message.match(/\$\s*([\d][\d,]*(?:\.\d{2})?)/) ?? message.match(/([\d][\d,]*(?:\.\d{2})?)\s*dollars/i);
  const costCents = amountMatch ? Math.round(Number(amountMatch[1].replace(/,/g, '')) * 100) : null;

  const contextVersion = await hvacDecisionThreadVersionFingerprint(selection.thread.id);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const actionLabel = actionState === 'COMPLETED' ? 'completed' : 'started';
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_DECISION_OUTCOME_REPORT_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      hvacDecisionOutcomeReport: { decisionThreadId: selection.thread.id, actionState, costCents, note: message.slice(0, 500) },
      hvacDecisionContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{
      type: 'SUMMARY', id: 'hvac-outcome-report-review', title: `Record that ${item.name} was ${actionLabel}?`,
      body: `This records a homeowner-reported outcome${costCents != null ? ` (${formatOutcomeCents(costCents)})` : ''}. It is marked as reported, not independently verified, and does not change the recorded recommendation.`,
      tone: 'DEFAULT', actions: [],
    }],
    confirmation: {
      confirmationId: `hvac-decision-outcome-report-${selection.thread.id}-1`, version: 1, title: `Record this outcome for ${item.name}?`,
      description: 'Ask records this as a homeowner-reported outcome. It is never automatically treated as verified, and it never changes the existing recommendation.',
      fields: [
        { label: 'System', value: item.name }, { label: 'Status', value: actionLabel },
        ...(costCents != null ? [{ label: 'Cost', value: formatOutcomeCents(costCents)! }] : []),
      ],
      editableFields: [], confirmLabel: 'Record outcome', consentText: 'I confirm this reported outcome is accurate to the best of my knowledge.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

export async function hvacDecisionOutcomeViewResult(userId: string, propertyId: string, message: string, launchContext?: HvacLaunchContext): Promise<AskOperationResult> {
  const focus = await focusedHvacThreadItem(propertyId, launchContext);
  if (focus === 'INACTIVE') return hvacFocusedThreadInactiveResult();
  const { items, item } = await findHvacItemForMessage(propertyId, message, focus?.inventoryItemId ?? null);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_OUTCOME_VIEW', message, items, 'Which HVAC system do you want the result for?');
  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'AMBIGUOUS') return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_OUTCOME_VIEW', selection.candidates);
  if (selection.kind !== 'UNIQUE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_NOT_STARTED',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-outcome-view-no-thread', title: 'No active decision for this system yet', body: `You haven’t started a repair-or-replace decision for ${item.name}.`, actions: [hvacStartDecisionAction(item.name)] }],
      suggestions: [],
    };
  }
  const rows = await outcomeObservationService.getOutcomeSummaryForThread(selection.thread.id, propertyId);
  if (!rows.length) {
    return {
      status: 'ANSWERED', reasonCode: 'HVAC_DECISION_OUTCOME_NONE',
      parameters: { focusedDecisionThreadId: selection.thread.id },
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-outcome-view-empty', title: 'No result recorded yet', body: `Once ${item.name} is repaired or replaced, tell Ask what happened and it will be saved here.`, actions: [] }],
      suggestions: [],
    };
  }
  const disputable = rows.some((row) => (['REPORTED', 'CORROBORATED', 'VERIFIED'] as string[]).includes(row.observation.verificationStatus));
  return {
    status: 'ANSWERED', reasonCode: 'HVAC_DECISION_OUTCOME_FOUND',
    parameters: { focusedDecisionThreadId: selection.thread.id },
    blocks: [outcomeSummaryBlock('hvac-outcome-summary', selection.thread.id, rows)],
    suggestions: [],
  };
}

async function hvacDecisionOutcomeUnlinkResult(userId: string, propertyId: string, message: string, launchContext?: HvacLaunchContext): Promise<AskOperationResult> {
  const focus = await focusedHvacThreadItem(propertyId, launchContext);
  if (focus === 'INACTIVE') return hvacFocusedThreadInactiveResult();
  const { items, item } = await findHvacItemForMessage(propertyId, message, focus?.inventoryItemId ?? null);
  if (!item) return chooseHvacSystemResult('HVAC_DECISION_OUTCOME_UNLINK', message, items, 'Which HVAC system has the wrong result?');
  const selection = await decisionThreadService.selectHvacDecisionThread(propertyId, item.id);
  if (selection.kind === 'AMBIGUOUS') return hvacDecisionThreadAmbiguousResult('HVAC_DECISION_OUTCOME_UNLINK', selection.candidates);
  if (selection.kind !== 'UNIQUE') {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_NOT_STARTED',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-outcome-unlink-no-thread', title: 'No active decision for this system', body: `There is no active decision for ${item.name}.`, actions: [inventoryViewItemAction(item.name, 'SECONDARY')] }],
      suggestions: [],
    };
  }
  const rows = await outcomeObservationService.getOutcomeSummaryForThread(selection.thread.id, propertyId);
  const disputable = rows.find((row) => (['REPORTED', 'CORROBORATED', 'VERIFIED'] as string[]).includes(row.observation.verificationStatus));
  if (!disputable) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_DECISION_OUTCOME_NONE',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-outcome-unlink-empty', title: 'No recorded result to correct', body: `Nothing has been recorded about what happened to ${item.name}.`, actions: [inventoryViewItemAction(item.name, 'SECONDARY')] }],
      suggestions: [],
    };
  }

  const contextVersion = await hvacDecisionThreadVersionFingerprint(selection.thread.id);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_DECISION_OUTCOME_UNLINK_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { hvacDecisionOutcomeUnlink: { decisionThreadId: selection.thread.id, outcomeObservationId: disputable.observation.id }, hvacDecisionContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'hvac-outcome-unlink-review', title: `Dispute this reported outcome for ${item.name}?`, body: 'This marks the recorded outcome as disputed. It does not change the recorded recommendation.', tone: 'CAUTION', actions: [] }],
    confirmation: {
      confirmationId: `hvac-decision-outcome-unlink-${disputable.observation.id}-1`, version: 1, title: 'Dispute this outcome?',
      description: 'The disputed outcome remains visible with its status changed; it is never permanently deleted.',
      fields: [{ label: 'System', value: item.name }],
      editableFields: [], confirmLabel: 'Dispute outcome', consentText: 'I confirm this reported outcome is incorrect.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

// Ask Intelligence FRD Phase 8B §11.3 capture experience. No contextVersion
// conflict check here (unlike the other HVAC commands): unlike a thread or
// an inventory item, there is no mutable external row this depends on
// between propose and confirm -- the value being saved is entirely the
// homeowner's own just-typed statement, captured in `parameters`. The one
// real dependency (an enabled household profile for OWNERSHIP_HORIZON) is
// checked live at confirm time and surfaced as a clear error, not silently
// bypassed (see HouseholdProfileNotEnabledError below).
// Browser run 2026-12-13: "remember that i prefer a heat pump" and "note that i want a quiet furnace" dead-ended. Only two HVAC preferences can be saved
// (how long you plan to stay, and which cost or reliability approach to favour); say so, and say plainly when the stated one is not one of them.
const HVAC_UNSUPPORTED_PREFERENCE_PATTERN = /\b(?:heat pump|gas|electric|quiet|noise|brand|efficien\w*|seer|eco|green|smart thermostat|ductless|mini[- ]split)\b/i;
const HVAC_AMBIGUOUS_COST_PATTERN = /\b(?:low|lower|lowest|cheap|cheapest|minimi[sz]e)\b.{0,20}\b(?:cost|price|expense)s?\b/i;

export function hvacPreferenceSaveDetailsResult(message: string): AskOperationResult {
  const examples = 'how long you plan to stay (“remember we plan to sell in about 3 years”), or whether to favour the lowest upfront cost, the lowest cost over time, or the most reliable option';
  const unsupported = HVAC_UNSUPPORTED_PREFERENCE_PATTERN.exec(message)?.[0];
  const ambiguousCost = !unsupported && HVAC_AMBIGUOUS_COST_PATTERN.test(message);
  const title = unsupported ? 'I can’t save that preference yet' : ambiguousCost ? 'Upfront cost, or cost over time?' : 'What should I remember for HVAC decisions?';
  const body = unsupported
    ? `Your HVAC decisions can remember two things: ${examples}. A preference about ${unsupported.toLowerCase()} isn’t one of them yet, so nothing was saved. Mention it when you start a repair-or-replace decision and I’ll keep it in that conversation.`
    : ambiguousCost
      ? 'I can favour the lowest upfront cost or the lowest cost over the system’s life. Which should I remember?'
      : `Your HVAC decisions can remember two things: ${examples}.`;
  return {
    status: 'NEEDS_ENTITY', reasonCode: unsupported ? 'HVAC_PREFERENCE_SAVE_UNSUPPORTED_PREFERENCE' : 'HVAC_PREFERENCE_SAVE_DETAILS_REQUIRED',
    ...durableFreeTextClarification('HVAC_PREFERENCE_SAVE', ambiguousCost ? 'Should I favour the lowest upfront cost or the lowest cost over time?' : 'What would you like me to remember for future HVAC decisions?'),
    blocks: [{ type: 'SUMMARY', id: 'hvac-preference-save-details-required', title, body, tone: 'DEFAULT', actions: [] }],
    suggestions: [],
  };
}

async function hvacPreferenceSaveResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const ownership = decisionPreferenceService.parseOwnershipHorizonFromMessage(message, { routedAsSaveCommand: true });
  const approach = decisionPreferenceService.parseRepairReplaceApproachFromMessage(message, { routedAsSaveCommand: true });
  if (!ownership && !approach) return hvacPreferenceSaveDetailsResult(message);

  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const fields: { label: string; value: string }[] = [];
  if (ownership) fields.push({ label: 'Plan', value: `Sell in about ${ownership.horizonMonths} months` });
  if (approach) fields.push({ label: 'Approach', value: approach.approach.replace(/_/g, ' ').toLowerCase() });
  fields.push(
    { label: 'Who can see this', value: 'Household summary' },
    { label: 'Used for', value: 'HVAC repair/replace decisions' },
    { label: 'Expires', value: 'In 12 months, or when you update or forget it' },
  );

  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_PREFERENCE_SAVE_CONFIRMATION_REQUIRED',
    parameters: { hvacPreferenceSave: { ownership, approach }, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'hvac-preference-save-review', title: 'Save this for future HVAC decisions?', body: 'You can change or forget this at any time.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `hvac-preference-save-${propertyId}-1`, version: 1, title: 'Save this for future HVAC decisions?',
      description: 'Ask will reuse this confirmed preference for repair-vs-replace recommendations on this home until it expires or you change it.',
      fields,
      editableFields: [], confirmLabel: 'Save', consentText: 'I confirm this is accurate and authorize saving it for future HVAC decisions.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function hvacPreferenceForgetResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const preferences = await decisionPreferenceService.getActiveHvacPreferences(propertyId, userId);
  const active: { key: 'OWNERSHIP_HORIZON' | 'REPAIR_REPLACE_APPROACH'; preferenceValueId: string; label: string }[] = [];
  if (preferences.ownershipHorizonPreferenceId) {
    active.push({ key: 'OWNERSHIP_HORIZON', preferenceValueId: preferences.ownershipHorizonPreferenceId, label: `your plan to sell in about ${preferences.ownershipHorizonMonths} months` });
  }
  if (preferences.repairReplaceApproachPreferenceId) {
    active.push({ key: 'REPAIR_REPLACE_APPROACH', preferenceValueId: preferences.repairReplaceApproachPreferenceId, label: 'your repair/replace approach' });
  }

  if (!active.length) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'HVAC_PREFERENCE_NONE_ACTIVE',
      blocks: [{ type: 'EMPTY_STATE', id: 'hvac-preference-forget-none', title: 'Nothing to forget', body: 'No confirmed HVAC decision preference is currently saved.', actions: [] }],
      suggestions: [],
    };
  }

  let target = active[0];
  if (active.length > 1) {
    const mentionsApproach = /\bapproach\b/i.test(message);
    const mentionsOwnership = /\b(?:ownership|sell(?:ing)?)\b/i.test(message);
    const matched = active.find((candidate) => (candidate.key === 'REPAIR_REPLACE_APPROACH' && mentionsApproach) || (candidate.key === 'OWNERSHIP_HORIZON' && mentionsOwnership));
    if (!matched) {
      return {
        status: 'NEEDS_ENTITY', reasonCode: 'HVAC_PREFERENCE_FORGET_AMBIGUOUS',
        ...durableFreeTextClarification('HVAC_PREFERENCE_FORGET', 'Which saved preference should Ask forget — the ownership horizon or the repair/replace approach?'),
        blocks: [{ type: 'GROUPED_LIST', filters: [], id: 'hvac-preference-forget-candidates', title: 'Saved preferences', description: 'Use the exact name in your next message.', sections: [{ id: 'preferences', title: 'Active', count: active.length, items: active.map((candidate) => ({ id: candidate.key, title: candidate.label, description: null, meta: [], status: null, href: null })) }], actions: [] }],
        suggestions: [],
      };
    }
    target = matched;
  }

  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HVAC_PREFERENCE_FORGET_CONFIRMATION_REQUIRED',
    parameters: { hvacPreferenceForget: { preferenceValueId: target.preferenceValueId }, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'hvac-preference-forget-review', title: `Forget ${target.label}?`, body: 'Ask will no longer use this for HVAC repair/replace recommendations. Any decision that used it will be recalculated.', tone: 'CAUTION', actions: [] }],
    confirmation: {
      confirmationId: `hvac-preference-forget-${target.preferenceValueId}-1`, version: 1, title: `Forget ${target.label}?`,
      description: 'This does not delete any decision history — it only stops this preference from being reused.',
      fields: [{ label: 'Preference', value: target.label }],
      editableFields: [], confirmLabel: 'Forget it', consentText: 'I authorize forgetting this preference.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

// C2C Intelligence & Agentic Evolution Phase 3 / PR 12b. Routes an Ask "help me
// decide / why / walk me through" question that references an already-delivered
// HVAC repair-or-replace Home Action to the bounded Phase 2 Specialist Agent
// runtime, sharing the AgentRun idempotency ledger and canonical DecisionThread
// with the in-app HomeActionDecisionDetail panel (§7.4). This adapter never
// ranks, never promotes, and never creates a Home Action or coverage record --
// it resolves exactly one already-ranked action from getHomeActionFeed() and
// hands it to invokeAgentRuntime. It surfaces only the bounded run-status
// projection + decisionThreadId, never raw AgentRun / AgentState rows.
const REQUESTING_AGENT_ID = 'ask.orchestrator.hvac-specialist-engage';

const RESTART_INTENT = /\b(?:start|restart|re[- ]?run|begin|kick off|redo)\b/i;

const RESUME_INTENT = /\b(?:resume|continue|pick up|carry on|keep going)\b/i;

function currentSpecialistTurn(message: string): string {
  return message.split('Homeowner follow-up:').at(-1)?.trim() || message;
}

function parseSpecialistContextIntake(message: string, outstanding: AgentRunStatusProjection['outstanding']): Record<string, unknown> {
  const turn = currentSpecialistTurn(message);
  const requested = new Set(outstanding.filter((item) => item.kind === 'FACT').map((item) => item.key));
  const intake: Record<string, unknown> = {};
  if (requested.has('hvac.installDate')) {
    const year = /\b(19\d{2}|20\d{2})\b/.exec(turn)?.[1];
    if (year) intake['hvac.installDate'] = Number(year);
  }
  if (requested.has('hvac.condition')) {
    const condition = /\b(new|good|fair|poor|unknown)\b/i.exec(turn)?.[1];
    if (condition) intake['hvac.condition'] = condition.toUpperCase();
  }
  if (requested.has('hvac.replacementCost') && /\b(?:replacement|replace|cost|estimate|quote|price)\b|\$/i.test(turn)) {
    const amountMatch = /\$\s*([\d,]+(?:\.\d{1,2})?)|\b([\d,]+(?:\.\d{1,2})?)\s*(k|thousand)\b|\b(?:cost|estimate|quote|price)(?:\s+(?:is|was|about|around))?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(turn);
    const raw = amountMatch?.[1] ?? amountMatch?.[2] ?? amountMatch?.[4];
    if (raw) {
      const parsed = Number(raw.replace(/,/g, '')) * (amountMatch?.[3] ? 1_000 : 1);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1_000_000) intake['hvac.replacementCost'] = parsed;
    }
  }
  return intake;
}

function parseSpecialistDispute(message: string): { key: string; note?: string } | null {
  const turn = currentSpecialistTurn(message);
  if (!/\b(?:wrong|incorrect|not right|dispute|challenge|do not agree|don't agree)\b/i.test(turn)) return null;
  const key = /\b(?:install|installed|installation|age|year)\b/i.test(turn)
    ? 'hvac.installDate'
    : /\bcondition\b/i.test(turn)
      ? 'hvac.condition'
      : /\b(?:replacement|replace|cost|estimate|price)\b/i.test(turn)
        ? 'hvac.replacementCost'
        : /\b(?:technician|assessment|quote|document|report)\b/i.test(turn)
          ? 'hvac.technicianAssessment'
          : null;
  return key ? { key, note: turn.slice(0, 500) } : null;
}

function specialistUnavailableRedirect(propertyId: string, reason: string): AskOperationResult {
  return {
    status: 'NOT_APPLICABLE',
    reasonCode: 'HVAC_SPECIALIST_NO_DELIVERED_ACTION',
    blocks: [{
      type: 'EMPTY_STATE',
      id: 'hvac-specialist-no-action',
      title: 'Nothing about your HVAC is flagged right now',
      body: `${reason} You can still work through repairing or replacing it.`,
      actions: [hvacStartDecisionAction('my HVAC system')],
    }],
    suggestions: [],
  };
}

export function specialistProjectionBlocks(
  headline: string,
  projection: AgentRunStatusProjection,
): AskPresentationBlock[] {
  const blocks: AskPresentationBlock[] = [];
  const verdictLabel = projection.verdict
    ? { REPAIR: 'Repair', REPLACE: 'Replace', MONITOR: 'Monitor' }[projection.verdict]
    : null;

  if (projection.phase === 'RECOMMENDATION_READY' && verdictLabel) {
    blocks.push({
      type: 'SUMMARY', id: 'hvac-specialist-recommendation', tone: 'DEFAULT',
      title: `Repair or replace: ${headline}`,
      body: `Ask’s current recommendation is to ${verdictLabel.toLowerCase()}${projection.confidenceLabel ? ` (${projection.confidenceLabel.toLowerCase()} confidence)` : ''}. Nothing is bought and no provider is chosen.`,
      actions: [],
    });
    if (projection.explanation.length) {
      blocks.push({
        type: 'ASSUMPTIONS', id: 'hvac-specialist-explanation',
        title: 'Why Ask recommends this',
        items: projection.explanation.map((claim) => claim.text).slice(0, 20),
      });
    }
    if (projection.recommendationGeneratedAt && projection.recommendationEngineVersion) {
      blocks.push({
        type: 'EVIDENCE', id: 'hvac-specialist-evidence', title: 'What this is based on',
        items: [{
          label: 'HVAC recommendation',
          source: `Decision Platform engine ${projection.recommendationEngineVersion}`,
          observedAt: projection.recommendationGeneratedAt,
        }],
      });
    }
    blocks.push({
      type: 'LIMITATION', id: 'hvac-specialist-boundary', severity: 'INFO',
      title: 'This is not a diagnosis',
      body: 'It uses what you have recorded about the system. It does not inspect the equipment, verify a quote, choose a provider or authorize work, and it does not replace advice from a qualified HVAC professional.',
    });
  } else if (projection.phase === 'NEEDS_CONTEXT' || projection.phase === 'NEEDS_DOCUMENT') {
    blocks.push({
      type: 'SUMMARY', id: 'hvac-specialist-needs-input', tone: 'CAUTION',
      title: `Ask needs a little more about ${headline}`,
      body: 'Reply with the details below and Ask will carry on from here.',
      actions: [],
    });
    if (projection.outstanding.length) {
      blocks.push({
        type: 'GROUPED_LIST', filters: [], id: 'hvac-specialist-outstanding',
        title: 'Still needed', description: 'Ask needs these before it can continue.',
        sections: [{
          id: 'outstanding', title: 'Details needed', count: projection.outstanding.length,
          items: projection.outstanding.map((item) => ({
            id: item.key, title: item.label, description: item.kind === 'DOCUMENT' ? 'Document' : 'Detail',
            meta: [], status: null, href: null,
          })),
        }],
        actions: [],
      });
    }
  } else if (projection.phase === 'ABSTAINED') {
    blocks.push({
      type: 'LIMITATION', id: 'hvac-specialist-abstained', severity: 'CAUTION',
      title: `Ask couldn’t reach a recommendation for ${headline}`,
      body: `The review stopped without a recommendation${projection.abstentionReason ? ` (${projection.abstentionReason.replace(/_/g, ' ').toLowerCase()})` : ''}. Your decision is unchanged.`,
    });
  } else {
    blocks.push({
      type: 'SUMMARY', id: 'hvac-specialist-working', tone: 'DEFAULT',
      title: `Ask is still reviewing ${headline}`,
      body: 'This is still in progress. Check back shortly.',
      actions: [],
    });
  }
  return blocks;
}

export interface HvacSpecialistEngageDependencies {
  authorize: typeof ensurePropertyAccess;
  loadHomeActionFeed: typeof getHomeActionFeed;
  invokeRuntime: typeof invokeAgentRuntime;
}

const DEFAULT_HVAC_SPECIALIST_ENGAGE_DEPENDENCIES: HvacSpecialistEngageDependencies = {
  authorize: ensurePropertyAccess,
  loadHomeActionFeed: getHomeActionFeed,
  invokeRuntime: invokeAgentRuntime,
};

export async function hvacSpecialistEngageResult(
  userId: string,
  propertyId: string,
  message: string,
  executionId: string,
  launchContext?: CreateAskExecutionRequest['launchContext'],
  dependencies: HvacSpecialistEngageDependencies = DEFAULT_HVAC_SPECIALIST_ENGAGE_DEPENDENCIES,
): Promise<AskOperationResult> {
  await dependencies.authorize(userId, propertyId);

  let feed: Awaited<ReturnType<typeof getHomeActionFeed>>;
  try {
    feed = await dependencies.loadHomeActionFeed(propertyId, userId);
  } catch {
    return {
      status: 'UNAVAILABLE', reasonCode: 'HOME_ACTION_FEED_UNAVAILABLE',
      blocks: [{
        type: 'SUMMARY', id: 'hvac-specialist-feed-unavailable', tone: 'CAUTION',
        title: 'Home Actions are temporarily unavailable',
        body: 'Ask couldn’t load what is flagged for this home, so it can’t give a reliable recommendation yet. Try again in a moment.',
        actions: [],
      }],
      suggestions: [],
    };
  }

  const hvacActions = feed.actions.filter((action) =>
    action.decisionLineage?.decisionDefinitionId === 'HVAC_REPAIR_REPLACE'
    && Boolean(action.decisionLineage.primaryEntityId));

  const focusedActionId = launchContext?.entityType === 'HOME_ACTION'
    ? launchContext.actionId ?? launchContext.entityId ?? null
    : null;

  let action = focusedActionId
    ? hvacActions.find((candidate) => candidate.id === focusedActionId) ?? null
    : null;
  if (!action) {
    if (focusedActionId) {
      return specialistUnavailableRedirect(propertyId, 'That HVAC suggestion is no longer active.');
    }
    if (hvacActions.length === 1) {
      action = hvacActions[0];
    } else if (hvacActions.length > 1) {
      const lower = message.toLowerCase();
      action = hvacActions.find((candidate) => {
        const name = candidate.presentation?.headline?.toLowerCase() ?? '';
        return name && lower.includes(name);
      }) ?? null;
      if (!action) {
        const generic = new Set(['about', 'action', 'decide', 'decision', 'flagged', 'help', 'home', 'hvac', 'item', 'one', 'recommendation', 'repair', 'replace', 'system', 'the', 'this', 'through', 'with']);
        const messageTokens = new Set(lower.split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !generic.has(token)));
        let best: { candidate: typeof hvacActions[number]; score: number } | null = null;
        let tied = false;
        for (const candidate of hvacActions) {
          const headline = (candidate.presentation?.headline ?? candidate.recommendedAction).toLowerCase();
          const tokens = new Set(headline.split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !generic.has(token)));
          const score = [...tokens].filter((token) => messageTokens.has(token)).length;
          if (!best || score > best.score) {
            best = { candidate, score };
            tied = false;
          } else if (score > 0 && score === best.score) {
            tied = true;
          }
        }
        if (best && best.score > 0 && !tied) action = best.candidate;
      }
      if (!action) {
        return {
          status: 'NEEDS_ENTITY', reasonCode: 'HVAC_SPECIALIST_ACTION_AMBIGUOUS',
          blocks: [{
            type: 'GROUPED_LIST', filters: [], id: 'hvac-specialist-action-candidates',
            title: 'Which HVAC decision do you mean?',
            description: 'More than one HVAC system is flagged. Choose one to continue.',
            sections: [{
              id: 'candidates', title: 'Flagged HVAC systems', count: hvacActions.length,
              items: hvacActions.map((candidate) => ({
                id: candidate.id, title: candidate.presentation?.headline ?? candidate.recommendedAction,
                entityType: 'HOME_ACTION', description: candidate.signal, meta: [], status: null,
                href: null,
                actions: [{
                  id: 'select-hvac-system', label: 'Choose this system', interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'HVAC_SPECIALIST_ENGAGE' as const, style: 'PRIMARY' as const,
                  message: `Help me decide: ${candidate.presentation?.headline ?? candidate.recommendedAction}`.slice(0, 300),
                }],
              })),
            }],
            actions: [],
          }],
          suggestions: [],
        };
      }
    } else {
      return specialistUnavailableRedirect(propertyId, 'Ask has not flagged your HVAC for repair or replacement.');
    }
  }

  const inventoryItemId = action.decisionLineage?.primaryEntityId;
  if (!inventoryItemId) {
    return specialistUnavailableRedirect(propertyId, 'The flagged HVAC suggestion is not linked to a recorded system yet.');
  }
  const headline = action.presentation?.headline ?? action.recommendedAction;
  const origin: HvacSpecialistHomeActionOrigin = {
    homeActionId: action.id,
    lineageId: action.lineageId,
    sourceEntityId: action.source.entityId,
    sourceVersion: action.source.version,
    contextVersion: launchContext?.contextVersion ?? null,
    // Stable for retries of one Ask turn; a new homeowner engagement (new
    // execution) gets a new nonce. Matches the contract's stated semantics.
    engagementNonce: createHash('sha256').update(`ask-engage:${executionId}:${action.id}`).digest('hex').slice(0, 32),
  };

  const runOperation = async (): Promise<AskOperationResult> => {
    const status = await dependencies.invokeRuntime({
      operation: 'GET_STATUS',
      principalUserId: userId,
      propertyId,
      inventoryItemId,
      requestingAgentId: REQUESTING_AGENT_ID,
      homeActionOrigin: origin,
      askExecutionId: executionId,
    });

    const wantsRestart = RESTART_INTENT.test(currentSpecialistTurn(message));
    const wantsResume = RESUME_INTENT.test(message);
    const noRunYet = status.status.runId === null;
    const paused = status.status.paused;

    let projection = status.status;
    let mutated = false;

    const dispute = parseSpecialistDispute(message);
    const contextIntake = paused ? parseSpecialistContextIntake(message, status.status.outstanding) : {};

    if (dispute) {
      const advanced = await dependencies.invokeRuntime({
        operation: 'DISPUTE_INPUT',
        principalUserId: userId,
        propertyId,
        inventoryItemId,
        requestingAgentId: REQUESTING_AGENT_ID,
        homeActionOrigin: origin,
        askExecutionId: executionId,
        dispute,
        ...(paused && status.status.casVersion !== null ? { expectedCasVersion: status.status.casVersion } : {}),
      });
      projection = advanced.status;
      mutated = advanced.mutated;
    } else if (paused && Object.keys(contextIntake).length > 0 && status.status.casVersion !== null) {
      const advanced = await dependencies.invokeRuntime({
        operation: 'SUBMIT_CONTEXT',
        principalUserId: userId,
        propertyId,
        inventoryItemId,
        requestingAgentId: REQUESTING_AGENT_ID,
        homeActionOrigin: origin,
        askExecutionId: executionId,
        contextIntake,
        expectedCasVersion: status.status.casVersion,
      });
      projection = advanced.status;
      mutated = advanced.mutated;
    } else if (noRunYet || wantsRestart || (paused && wantsResume)) {
      const advanced = await dependencies.invokeRuntime({
        operation: 'START_OR_RESUME',
        principalUserId: userId,
        propertyId,
        inventoryItemId,
        requestingAgentId: REQUESTING_AGENT_ID,
        homeActionOrigin: origin,
        askExecutionId: executionId,
        ...(paused && status.status.casVersion !== null ? { expectedCasVersion: status.status.casVersion } : {}),
      });
      projection = advanced.status;
      mutated = advanced.mutated;
    }

    const blocks = specialistProjectionBlocks(headline, projection);
    const answered = projection.phase === 'RECOMMENDATION_READY';
    return {
      status: answered ? 'ANSWERED' : 'READY_WITH_LIMITATIONS',
      reasonCode: answered
        ? (mutated ? 'HVAC_SPECIALIST_RECOMMENDATION_READY' : 'HVAC_SPECIALIST_RECOMMENDATION_EXISTING')
        : `HVAC_SPECIALIST_${projection.phase}`,
      contextVersion: origin.contextVersion,
      // The runtime's own decision thread for the flagged action; `focusedDecisionThreadId` is the key the continuation producer binds on.
      parameters: projection.decisionThreadId ? { decisionThreadId: projection.decisionThreadId, focusedDecisionThreadId: projection.decisionThreadId } : undefined,
      blocks,
      suggestions: [],
    };
  };

  try {
    return await runOperation();
  } catch (error) {
    if (error instanceof AgentRuntimeAuthorizationError) {
      return specialistUnavailableRedirect(propertyId, 'Ask could not check your access to this home’s HVAC decision.');
    }
    if (error instanceof AgentRuntimeDisabledError) {
      return {
        status: 'READY_WITH_LIMITATIONS', reasonCode: 'HVAC_SPECIALIST_DISABLED',
        blocks: [{
          type: 'LIMITATION', id: 'hvac-specialist-disabled', severity: 'INFO',
          title: 'This guided review isn’t available right now',
          body: 'You can still ask “Should I repair or replace my HVAC system?” and Ask will work through it with you.',
        }],
        suggestions: [],
      };
    }
    if (error instanceof AgentRuntimeCasConflictError) {
      return {
        status: 'READY_WITH_LIMITATIONS', reasonCode: 'HVAC_SPECIALIST_STATE_CONFLICT',
        blocks: [{
          type: 'LIMITATION', id: 'hvac-specialist-conflict', severity: 'CAUTION',
          title: 'This HVAC decision was updated elsewhere',
          body: 'Something changed while Ask was reading it. Ask again to see where it stands.',
        }],
        suggestions: [],
      };
    }
    if (error instanceof AgentRuntimeStateError) {
      return {
        status: 'READY_WITH_LIMITATIONS', reasonCode: 'HVAC_SPECIALIST_STATE_INVALID',
        blocks: [{
          type: 'LIMITATION', id: 'hvac-specialist-state', severity: 'CAUTION',
          title: 'Ask couldn’t continue this HVAC review',
          body: 'Nothing has changed. Ask again to pick up where it stands now.',
        }],
        suggestions: [],
      };
    }
    throw error;
  }
}

registerCapabilityHandler('decision-platform.hvac.start', async (envelope) => hvacDecisionStartResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.executionId, pickedHvacItemId(envelope.launchContext)));

// Passthrough category (FRD §16): receives the whole launchContext object
// rather than a derived field; confirmation is self-managed inside the
// specialist-agent runtime (implementation plan §4.7, resolved -- by
// design, not a gap).
registerCapabilityHandler('decision-platform.hvac.specialist-engage', async (envelope) => hvacSpecialistEngageResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.executionId, envelope.launchContext));

registerCapabilityHandler('decision-platform.hvac.continue', async (envelope) => hvacDecisionContinueResult(
  envelope.userId,
  envelope.propertyId!,
  envelope.message,
  envelope.executionId,
  envelope.launchContext?.entityType === 'DECISION_THREAD' ? envelope.launchContext.entityId : null,
  pickedHvacItemId(envelope.launchContext),
));

registerCapabilityHandler('decision-platform.hvac.scenario', async (envelope) => hvacDecisionScenarioResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('decision-platform.hvac.abandon', async (envelope) => hvacDecisionAbandonResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('decision-platform.hvac.preference.save', async (envelope) => hvacPreferenceSaveResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('decision-platform.hvac.preference.forget', async (envelope) => hvacPreferenceForgetResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('decision-platform.hvac.outcome.report', async (envelope) => hvacDecisionOutcomeReportResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('decision-platform.hvac.outcome.view', async (envelope) => hvacDecisionOutcomeViewResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('decision-platform.hvac.outcome.unlink', async (envelope) => hvacDecisionOutcomeUnlinkResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));
