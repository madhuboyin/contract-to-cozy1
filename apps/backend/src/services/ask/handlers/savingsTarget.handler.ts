// Set, change and remove the home's monthly savings target for upkeep (FRD v1.696). Reached only by the declared actions on the budget answer, through
// OWNERSHIP_COST_COMMAND. Nothing is saved before a review, and the save goes through only if the target is still the one that was reviewed.
import { HouseholdRole } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { type AskCaptureRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { type ConfirmCapabilityContext, type ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { reconcileAskExecutionSideEffects } from '../execution/executeOperation';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { isSavingsTargetActionId, parseSavingsTarget, readSavingsTarget, SAVINGS_TARGET_ACTION_IDS, SAVINGS_TARGET_CAPTURE_KEY, SAVINGS_TARGET_MAX, savingsTargetVersion, targetMoney, type SavingsTargetActionId } from '../support/savingsTarget';

const stale = (message: string, code = 'ASK_CONFIRMATION_NOT_ACTIVE') => Object.assign(new Error(message), { code });
const back = { id: 'savings-target-show-budget', label: 'Show my budget', interactionType: 'START_WORKFLOW' as const, message: 'Show my budget planner', operationId: 'MAINTENANCE_BUDGET_FORECAST' as const, style: 'SECONDARY' as const };
const said = (reasonCode: string, title: string, body: string, status: AskOperationResult['status'] = 'NOT_APPLICABLE'): AskOperationResult => ({
  status, reasonCode, blocks: [{ type: 'SUMMARY', id: 'savings-target-unavailable', title, body, tone: 'DEFAULT', actions: [back] }], suggestions: [],
});
const changed = () => stale('The savings target changed while this was open. Review it and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');

function formCapture(current: number | null, contextVersion: string): AskCaptureRequest {
  return {
    requirementId: 'savings-target-inputs', captureKey: SAVINGS_TARGET_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', presentation: 'FORM', sensitivity: 'FINANCIAL', saves: 'AFTER_REVIEW',
    title: 'Monthly savings target', question: 'How much do you want to set aside each month for upkeep?',
    helpText: 'This is your plan for upkeep. It doesn’t move any money.',
    inputSchema: { type: 'GROUP', fields: [{ key: 'monthlyAmount', label: 'Each month ($)', required: true, inputSchema: { type: 'NUMBER', min: 1, max: SAVINGS_TARGET_MAX, unit: 'USD' } }] } as unknown as AskCaptureRequest['inputSchema'],
    currentAnswer: current === null ? {} : { monthlyAmount: current / 100 }, allowNotSure: false,
    destinationLabel: 'Kept with this home after you confirm', confirmationText: null, expectedContextVersion: contextVersion,
  };
}

export async function savingsTargetResult(
  userId: string, propertyId: string, launch: { actionId: SavingsTargetActionId; sourceExecutionId?: string | null }, supplied?: unknown,
): Promise<AskOperationResult> {
  if ((await ensurePropertyAccess(userId, propertyId)).role === HouseholdRole.VIEWER) {
    return said('ASK_PERMISSION_REQUIRED', 'A contributor or owner can set the savings target', 'Your role can view this home but not change it. Nothing has changed.', 'BLOCKED');
  }
  const current = await readSavingsTarget(propertyId);
  const contextVersion = savingsTargetVersion(propertyId, current);
  const savingsTargetLaunch = { actionId: launch.actionId, sourceExecutionId: launch.sourceExecutionId ?? null };
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const review = (target: number | null, title: string, description: string, confirmLabel: string, fields: Array<{ label: string; value: string }>, consentText: string): AskOperationResult => ({
    status: 'NEEDS_CONFIRMATION', reasonCode: target === null ? 'SAVINGS_TARGET_REMOVE_CONFIRMATION_REQUIRED' : 'SAVINGS_TARGET_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { savingsTarget: { actionId: launch.actionId, cents: target, was: current }, savingsTargetLaunch, sourceExecutionId: launch.sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: expiresAt },
    blocks: [{ type: 'SUMMARY', id: 'savings-target-review', title, body: 'Nothing is saved until you confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: { confirmationId: `savings-target-${contextVersion.slice(0, 12)}-${target ?? 'none'}`, version: 1, title, description, fields, editableFields: [], confirmLabel, consentText, expiresAt },
    ...(target === null ? {} : { captureRequests: [formCapture(target, contextVersion)] }), suggestions: [],
  });

  if (launch.actionId === SAVINGS_TARGET_ACTION_IDS.CLEAR) {
    if (current === null) return said('SAVINGS_TARGET_NOT_SET', 'There is no savings target to remove', 'Nothing has changed.');
    return review(null, `Remove your ${targetMoney(current)} a month target?`, 'The budget stays as it is. You can set a new target any time.', 'Remove target', [{ label: 'Savings target', value: `${targetMoney(current)} a month` }], 'I authorize removing this home’s savings target.');
  }
  if (supplied === undefined) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'SAVINGS_TARGET_INPUT_REQUIRED', contextVersion, parameters: { savingsTargetLaunch },
      blocks: [{ type: 'SUMMARY', id: 'savings-target-input', title: 'Monthly savings target', body: 'Choose the amount, then review it. Nothing is saved yet.', tone: 'DEFAULT', actions: [] }],
      captureRequests: [formCapture(current, contextVersion)], suggestions: [],
    };
  }
  const target = parseSavingsTarget(supplied);
  if (target === null) return said('SAVINGS_TARGET_INVALID', 'Check the amount', 'Enter an amount of $1 or more a month. Nothing has changed.');
  if (target === current) return said('SAVINGS_TARGET_NO_CHANGE', 'Nothing to change', `Your target is already ${targetMoney(target)} a month.`);
  return review(target, `${current === null ? 'Set' : 'Change'} your savings target to ${targetMoney(target)} a month?`, 'This keeps the amount with this home, where everyone in your household can use it. It doesn’t move any money.', 'Save target', [
    { label: 'Each month', value: current === null ? targetMoney(target) : `${targetMoney(current)} → ${targetMoney(target)}` }, { label: 'Over a year', value: targetMoney(target * 12) },
  ], 'I authorize saving this savings target for this home.');
}

export async function confirmSavingsTarget(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access } = ctx;
  if (access.role === HouseholdRole.VIEWER) throw stale('A contributor or owner is required to change the savings target.', 'ASK_PERMISSION_REQUIRED');
  const stored = parameters.savingsTarget as { actionId?: unknown; cents?: unknown; was?: unknown } | undefined;
  const propertyId = execution.propertyId;
  const clearing = stored?.actionId === SAVINGS_TARGET_ACTION_IDS.CLEAR;
  const cents = clearing ? null : typeof stored?.cents === 'number' ? parseSavingsTarget({ monthlyAmount: stored.cents / 100 }) : null;
  if (!isSavingsTargetActionId(stored?.actionId) || (!clearing && cents === null)) throw stale('The change to make is invalid.');
  const was = typeof stored?.was === 'number' ? stored.was : null;
  // Only while it is still the amount that was reviewed.
  const { count } = await prisma.property.updateMany({ where: { id: propertyId, upkeepMonthlyTargetCents: was }, data: { upkeepMonthlyTargetCents: cents } });
  if (!count) throw changed();
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode: cents === null ? 'SAVINGS_TARGET_REMOVED' : 'SAVINGS_TARGET_SAVED',
    blocks: [{
      type: 'WORKFLOW_PROGRESS', id: `savings-target-${propertyId}`, title: cents === null ? 'Savings target removed' : 'Savings target saved', status: 'COMPLETED',
      description: cents === null ? 'The budget no longer shows a target.' : 'It shows beside your upkeep budget.',
      details: cents === null ? [] : [{ label: 'Each month', value: targetMoney(cents) }], actions: [back],
    }], suggestions: [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({ type: 'LIMITATION', id: 'savings-target-refresh-failed', severity: 'CAUTION', title: 'Saved; view could not refresh', body: 'The change was saved. The answer you were viewing could not refresh automatically, so ask for it again to see it.' });
  }
  return { result, artifactType: 'PROPERTY', artifactId: propertyId, refreshedExecutions: refresh.refreshedExecutions };
}
