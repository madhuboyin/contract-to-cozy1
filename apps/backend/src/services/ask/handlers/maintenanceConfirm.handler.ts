import { HOME_SERVICE_TASK_CATEGORY } from '../../ownershipCosts/ownershipCostSourceRepository';
import { MAINTENANCE_EVIDENCE_ATTACH_MESSAGE, MAINTENANCE_TASK_ENTITY_TYPE } from '../support/maintenanceEvidenceAttach';
import { logger } from '../../../lib/logger';
// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { linkMaintenanceTaskToStep, openLinkedStepIds, verifiedCompletionEvidence } from '../../maintenanceTaskJourneyOperations';
import { AskExecution, HouseholdRole, MaintenanceTaskStatus, Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { ASK_RESPONSE_SCHEMA_VERSION, type AskExecutionResponse, type EditAskConfirmation } from '../../../productFramework/ask/ask.contract';
import { PropertyMaintenanceTaskService } from '../../PropertyMaintenanceTask.service';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerConfirmCapabilityHandler, type ConfirmCapabilityContext, type ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { humanDate } from '../askFormatting';
import { asInputJson, isValidDateEditInput, MaintenanceTaskUpdateInputSchema, MaintenanceTaskWorkflowInputSchema, mapPersistedExecution, preservedExecutionHistory, propertySummary } from '../askHandlerSupport';
import { householdService } from '../handlers/homeRecordWrites.handler';
import { reconcileAskExecutionSideEffects, refreshAskSourceExecution } from '../execution/executeOperation';
import { maintenanceConflictDescription, maintenanceMoney, maintenanceTaskVersion, maintenanceUndoCandidates, maintenanceWorkflowVersion } from '../handlers/maintenance.handler';
import { receiptFollowUpAction } from '../support/receiptFollowUps';
import { maintenanceTemplateActionKey } from '../../maintenance/applicabilityPolicy';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';

async function confirmMaintenanceTaskComplete(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    if (access.role === HouseholdRole.VIEWER) {
      const error = new Error('A contributor or owner is required to complete maintenance tasks.');
      (error as Error & { code?: string }).code = 'ASK_PERMISSION_REQUIRED';
      throw error;
    }
    const taskId = parameters.maintenanceTaskId;
    if (typeof taskId !== 'string') {
      const error = new Error('The maintenance task selection is invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    const task = await prisma.propertyMaintenanceTask.findFirst({ where: { id: taskId, propertyId: execution.propertyId } });
    if (!task) {
      const error = new Error('The selected maintenance task is no longer available.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    const completionIdempotencyKey = `ask:${execution.id}:maintenance-completion`;
    const completionMetadata = task.completionMetadata && typeof task.completionMetadata === 'object' && !Array.isArray(task.completionMetadata)
      ? task.completionMetadata as Record<string, unknown>
      : {};
    const completedByThisExecution = task.status === MaintenanceTaskStatus.COMPLETED
      && completionMetadata.completionIdempotencyKey === completionIdempotencyKey;
    if (!completedByThisExecution && (task.status === MaintenanceTaskStatus.COMPLETED
      || task.status === MaintenanceTaskStatus.CANCELLED
      || parameters.maintenanceTaskVersion !== maintenanceTaskVersion(task))) {
      const error = new Error(maintenanceConflictDescription(task));
      (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
      throw error;
    }
    const actualCostUsd = parameters.maintenanceActualCostUsd;
    const outcomeHealth = parameters.maintenanceOutcomeHealth;
    if (actualCostUsd !== null && actualCostUsd !== undefined && (typeof actualCostUsd !== 'number' || actualCostUsd < 0 || actualCostUsd > 10_000_000)) {
      const error = new Error('The actual maintenance cost is invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    const projectOutcomeRequired = Boolean(task.actionKey?.match(/^project:[^:]+:follow-up$/));
    if (projectOutcomeRequired && !['CONFIRMED_HEALTHY', 'NEEDS_ATTENTION', 'FAILED'].includes(String(outcomeHealth))) {
      const error = new Error('Select the project follow-up outcome before completing this task.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    const updated = completedByThisExecution
      ? task
      : await PropertyMaintenanceTaskService.updateTaskStatus(
        userId,
        task.id,
        MaintenanceTaskStatus.COMPLETED,
        typeof actualCostUsd === 'number' ? actualCostUsd : undefined,
        projectOutcomeRequired ? outcomeHealth as 'CONFIRMED_HEALTHY' | 'NEEDS_ATTENTION' | 'FAILED' : undefined,
        completionIdempotencyKey,
      );
    // A task linked to an open journey step completes the step only with evidence attached; the receipt says so plainly when it has none.
    const openJourneyStepIds = await openLinkedStepIds(updated.id);
    const hasEvidence = (await verifiedCompletionEvidence(updated)).length > 0;
    const journeyEvidenceReceipt = hasEvidence ? 'The evidence attached to this task is recorded on the journey step.' : 'The journey step stays open until evidence is attached to this task.';
    result = {
      status: 'COMPLETED', reasonCode: 'MAINTENANCE_TASK_COMPLETED', contextVersion: maintenanceTaskVersion(updated),
      blocks: [{
        type: 'WORKFLOW_PROGRESS', id: `maintenance-completed-${updated.id}`, title: 'Maintenance task completed', status: 'COMPLETED',
        description: updated.isRecurring && updated.frequency
          ? 'This occurrence is complete and the recurring task’s next due date has been recalculated.'
          : 'Completion is recorded in this home’s Maintenance record.',
        details: [
          { label: 'Task', value: updated.title },
          { label: 'Completed', value: humanDate(updated.lastCompletedDate) ?? 'Recorded now' },
          { label: 'Actual cost', value: updated.actualCost == null ? 'Not recorded' : maintenanceMoney(updated.actualCost) ?? 'Not recorded' },
          ...(openJourneyStepIds.length > 0 ? [{ label: 'Guided journey', value: journeyEvidenceReceipt }] : []),
          ...(updated.isRecurring ? [{ label: 'Next due', value: humanDate(updated.nextDueDate) ?? 'Not scheduled' }] : []),
          ...(projectOutcomeRequired ? [{ label: 'Project outcome', value: String(outcomeHealth).toLowerCase().replace(/_/g, ' ') }] : []),
        ],
        actions: [
          ...(openJourneyStepIds.length > 0 && !hasEvidence ? [{ id: 'maintenance-attach-evidence', label: 'Attach evidence', interactionType: 'START_WORKFLOW' as const, message: MAINTENANCE_EVIDENCE_ATTACH_MESSAGE, operationId: 'MAINTENANCE_EVIDENCE_ATTACH' as const, entityType: MAINTENANCE_TASK_ENTITY_TYPE, entityId: updated.id, style: 'PRIMARY' as const }] : []),
          receiptFollowUpAction('MAINTENANCE'),
        ],
      }],
      confirmation: null,
      suggestions: [],
    };
    artifactType = 'PROPERTY_MAINTENANCE_TASK_COMPLETION';
    artifactId = updated.id;
    const refresh = await refreshAskSourceExecution(userId, execution.id, parameters);
    // CONF-005: a refresh failure must never look like the mutation itself
    // failed or invite a repeat -- the completion above already succeeded
    // and is not touched. Disclose the stale list honestly with a concrete,
    // non-repeating way to see current state, exactly the required
    // "Saved; list could not refresh" shape.
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `maintenance-list-refresh-failed-${updated.id}`, title: 'Saved; list could not refresh',
        body: 'This completion was saved to the Maintenance record. The pending list you were viewing could not refresh automatically -- ask "What maintenance is pending?" to see its current state.',
        severity: 'CAUTION',
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmMaintenanceTaskCreate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    if (access.role === HouseholdRole.VIEWER) {
      const error = new Error('A contributor or owner is required to create maintenance tasks.');
      (error as Error & { code?: string }).code = 'ASK_PERMISSION_REQUIRED';
      throw error;
    }
    const expectedMaintenanceVersion = parameters.maintenanceWorkflowVersion;
    const currentMaintenanceVersion = await maintenanceWorkflowVersion(execution.propertyId);
    const candidate = MaintenanceTaskWorkflowInputSchema.safeParse({
      title: parameters.maintenanceTitle,
      description: parameters.maintenanceDescription ?? undefined,
      priority: parameters.maintenancePriority,
      nextDueDate: parameters.maintenanceNextDueDate ?? undefined,
      estimatedCostUsd: parameters.maintenanceEstimatedCostUsd ?? undefined,
      isRecurring: parameters.maintenanceIsRecurring,
      frequency: parameters.maintenanceFrequency ?? undefined,
    });
    if (!candidate.success || expectedMaintenanceVersion !== currentMaintenanceVersion) {
      const error = new Error(expectedMaintenanceVersion !== currentMaintenanceVersion
        ? 'Maintenance tasks changed while this confirmation was open. Review the current record and try again.'
        : 'The maintenance task details are invalid.');
      (error as Error & { code?: string }).code = expectedMaintenanceVersion !== currentMaintenanceVersion
        ? 'ASK_CONTEXT_VERSION_CONFLICT'
        : 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    // A task added from a recommended template is written under the template's own key (the service enforces applicability and reuses or reactivates
    // that task), so the same write twice is the same task and no execution-scoped pre-check is needed.
    const templateId = typeof parameters.maintenanceTemplateId === 'string' ? parameters.maintenanceTemplateId : null;
    const template = templateId
      ? await prisma.maintenanceTaskTemplate.findFirst({ where: { id: templateId, isActive: true }, select: { serviceCategory: true } })
      : null;
    if (templateId && !template) {
      throw Object.assign(new Error('That recommended task is no longer available. Nothing was added.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
    }
    const actionKey = `ask:${execution.id}:maintenance-task`;
    let task = templateId ? null : await prisma.propertyMaintenanceTask.findUnique({
      where: { propertyId_actionKey: { propertyId: execution.propertyId, actionKey } },
    });
    if (!task) {
      const rawInventoryItemId = parameters.inventoryItemId;
      let inventoryItemId: string | undefined;
      if (rawInventoryItemId !== undefined && rawInventoryItemId !== null) {
        if (typeof rawInventoryItemId !== 'string' || !rawInventoryItemId.trim()) {
          throw Object.assign(new Error('The selected inventory item is invalid.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
        }
        const visibleItem = await prisma.inventoryItem.findFirst({
          where: { id: rawInventoryItemId, propertyId: execution.propertyId, ...visibleInventoryItemWhere() },
          select: { id: true },
        });
        if (!visibleItem) {
          throw Object.assign(new Error('The selected inventory item is no longer available. Nothing was added.'), { code: 'ASK_CONFIRMATION_NOT_ACTIVE' });
        }
        inventoryItemId = visibleItem.id;
      }
      try {
        task = await PropertyMaintenanceTaskService.createUserTask(userId, execution.propertyId, {
          title: candidate.data.title,
          description: candidate.data.description,
          priority: candidate.data.priority,
          estimatedCost: candidate.data.estimatedCostUsd,
          isRecurring: candidate.data.isRecurring,
          frequency: candidate.data.isRecurring ? candidate.data.frequency : undefined,
          nextDueDate: candidate.data.nextDueDate,
          ...(inventoryItemId ? { inventoryItemId } : {}),
          ...(parameters.maintenanceHomeService === true ? { category: HOME_SERVICE_TASK_CATEGORY } : {}),
          ...(typeof parameters.maintenanceForecastRule === 'string' ? { forecastRule: parameters.maintenanceForecastRule } : {}),
          ...(templateId ? { templateId, serviceCategory: template?.serviceCategory ?? undefined } : { actionKey }),
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
        task = await prisma.propertyMaintenanceTask.findUnique({
          where: { propertyId_actionKey: { propertyId: execution.propertyId, actionKey: templateId ? maintenanceTemplateActionKey(templateId) : actionKey } },
        });
        if (!task) throw error;
      }
    }
    // The journey step this was created for: re-read now, and the task is linked to it only if it still fits. A refused link never undoes the task.
    const journeyStepId = typeof parameters.maintenanceGuidanceStepId === 'string' ? parameters.maintenanceGuidanceStepId : null;
    let journeyNote: string | null = null;
    if (journeyStepId) {
      try {
        await linkMaintenanceTaskToStep(execution.propertyId, userId, task.id, journeyStepId, 'ASK');
        journeyNote = 'Linked to the journey step. The step completes when this task is completed with evidence attached.';
      } catch (linkError) {
        logger.warn({ linkError, taskId: task.id }, '[GUIDANCE] maintenance task link at creation failed');
        journeyNote = 'The journey step is no longer open, so the task was not linked to it.';
      }
    }
    result = {
      status: 'COMPLETED', reasonCode: 'MAINTENANCE_TASK_CREATED', contextVersion: await maintenanceWorkflowVersion(execution.propertyId),
      blocks: [{
        type: 'WORKFLOW_PROGRESS', id: `maintenance-task-${task.id}`, title: 'Maintenance task created', status: 'COMPLETED',
        description: 'The task is now part of this home’s Maintenance record.',
        details: [
          { label: 'Task', value: task.title },
          { label: 'Status', value: 'Pending' },
          { label: 'Priority', value: task.priority.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase()) },
          { label: 'Due', value: task.nextDueDate ? humanDate(task.nextDueDate) ?? task.nextDueDate.toISOString() : 'Not scheduled' },
          { label: 'Recurrence', value: task.isRecurring && task.frequency ? task.frequency.toLowerCase().replace(/_/g, ' ') : 'One-time' },
          ...(task.estimatedCost != null ? [{ label: 'Estimated cost', value: maintenanceMoney(task.estimatedCost) ?? 'Not recorded' }] : []),
          ...(journeyNote ? [{ label: 'Guided journey', value: journeyNote }] : []),
        ],
        actions: [receiptFollowUpAction('MAINTENANCE')],
      }, {
        type: 'OUTPUT_ARTIFACTS', id: `maintenance-output-${task.id}`, title: 'Created record',
        items: [{
          artifactType: 'PROPERTY_MAINTENANCE_TASK', artifactId: task.id, relationship: 'CREATED',
          label: task.title, status: task.status, createdAt: task.createdAt.toISOString(),
          navigation: null,
        }],
      }],
      confirmation: null,
      suggestions: [],
    };
    artifactType = 'PROPERTY_MAINTENANCE_TASK';
    artifactId = task.id;
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({
      type: 'BOUNDARY', id: 'maintenance-create-refresh-limitation', title: 'Task saved; list could not refresh',
      body: 'The maintenance task was created successfully, but the earlier Ask Cozy list could not be refreshed. Refresh that result or ask for pending maintenance again.',
      severity: 'CAUTION', suggestions: ['What maintenance is still pending?'],
    });
  }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

async function confirmMaintenanceTaskUpdate(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult> {
  const { execution, userId, parameters, access, command } = ctx;
  let result: AskOperationResult;
  let artifactType: string;
  let artifactId: string;
    const candidate = MaintenanceTaskUpdateInputSchema.safeParse(parameters.maintenanceUpdate);
    if (!candidate.success) {
      const error = new Error('The maintenance update is invalid.');
      (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
      throw error;
    }
    if (candidate.data.action === 'RESCHEDULE' && !candidate.data.nextDueDate) {
      const error = new Error('Choose a new due date before confirming.');
      (error as Error & { code?: string }).code = 'ASK_INVALID_CONFIRMATION_EDIT';
      throw error;
    }
    const current = await prisma.propertyMaintenanceTask.findFirst({ where: { id: candidate.data.taskId, propertyId: execution.propertyId } });
    if (!current) {
      const error = new Error('This task is no longer available. It may have been deleted.');
      (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
      throw error;
    }
    const isFieldPatchAction = candidate.data.action !== 'ASSIGN' && candidate.data.action !== 'UNASSIGN'
      && candidate.data.action !== 'ARCHIVE' && candidate.data.action !== 'REOPEN';
    // External review [P2] follow-up: a recovery retry of THIS SAME
    // execution (its confirmation receipt reclaimed after a crash between
    // the write below committing and the receipt being marked COMPLETED)
    // re-runs this whole handler with the ORIGINAL, pre-update
    // maintenanceTaskVersion -- current now reflects that already-applied
    // write, so the version check below would otherwise misreport the
    // execution's own prior success as "changed in another session."
    // Recognizing this execution's own idempotency key on the row (set by
    // updateTask below on the write that already succeeded) short-circuits
    // both the version check and the write itself, mirroring
    // confirmMaintenanceTaskComplete's completedByThisExecution.
    const updateIdempotencyKey = `ask:${execution.id}:maintenance-update`;
    const appliedByThisExecution = isFieldPatchAction && current.lastUpdateIdempotencyKey === updateIdempotencyKey;
    if (!appliedByThisExecution && parameters.maintenanceTaskVersion !== maintenanceTaskVersion(current)) {
      const error = new Error(maintenanceConflictDescription(current));
      (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
      throw error;
    }
    if (candidate.data.action === 'DELETE') {
      await PropertyMaintenanceTaskService.deleteTask(userId, current.id);
      const removedResult: AskOperationResult = {
        status: 'COMPLETED', reasonCode: 'MAINTENANCE_TASK_REMOVED',
        blocks: [{ type: 'WORKFLOW_PROGRESS', id: `maintenance-update-${current.id}`, title: 'Maintenance task removed', status: 'COMPLETED', description: 'The task was permanently removed from the shared Maintenance record.', details: [{ label: 'Task', value: current.title }, { label: 'Action', value: 'remove' }], actions: [] }],
        confirmation: null, suggestions: [],
      };
      const removedRefresh = await refreshAskSourceExecution(userId, execution.id, parameters);
      if (removedRefresh.attemptedAndFailed) {
        removedResult.blocks.push({
          type: 'LIMITATION', id: `maintenance-list-refresh-failed-${current.id}`, title: 'Removed; list could not refresh',
          body: 'The task was removed from the Maintenance record. The list you were viewing could not refresh automatically -- ask "What maintenance is pending?" to see its current state.',
          severity: 'CAUTION',
        });
      }
      return { result: removedResult, artifactType: command.artifactType, artifactId: current.id, refreshedExecutions: removedRefresh.refreshedExecutions };
    }
    if (candidate.data.action === 'ASSIGN' || candidate.data.action === 'UNASSIGN') {
      await householdService.assignTask(execution.propertyId, current.id, 'MAINTENANCE', candidate.data.assigneeUserId ?? null, userId);
    } else if (candidate.data.action === 'ARCHIVE') {
      await PropertyMaintenanceTaskService.updateTaskStatus(userId, current.id, MaintenanceTaskStatus.CANCELLED);
    } else if (candidate.data.action === 'REOPEN') {
      await PropertyMaintenanceTaskService.updateTaskStatus(userId, current.id, MaintenanceTaskStatus.PENDING);
    } else if (!appliedByThisExecution) {
      try {
        // External review [P1] follow-up: passing current.updatedAt through
        // as expectedUpdatedAt pins updateTask's own compare-and-swap to the
        // version this handler already validated at the check above, instead
        // of letting updateTask re-derive its own baseline from a fresh
        // getTask() call. Without this, a write landing between the check
        // above and updateTask's internal read was silently adopted as
        // updateTask's own baseline and succeeded against it -- overwriting
        // a version nobody actually reviewed instead of tripping the CAS.
        await PropertyMaintenanceTaskService.updateTask(userId, current.id, {
          ...(candidate.data.priority ? { priority: candidate.data.priority } : {}),
          ...(candidate.data.nextDueDate !== undefined ? { nextDueDate: candidate.data.nextDueDate } : {}),
          ...(candidate.data.title ? { title: candidate.data.title } : {}),
          ...(candidate.data.isRecurring !== undefined ? { isRecurring: candidate.data.isRecurring } : {}),
          ...(candidate.data.frequency !== undefined ? { frequency: candidate.data.frequency } : {}),
          ...(candidate.data.serviceCategory !== undefined ? { serviceCategory: candidate.data.serviceCategory } : {}),
          ...(candidate.data.estimatedCostUsd !== undefined ? { estimatedCost: candidate.data.estimatedCostUsd } : {}),
          ...(candidate.data.actualCostUsd !== undefined ? { actualCost: candidate.data.actualCostUsd } : {}),
          ...(candidate.data.snoozedUntil !== undefined ? { snoozedUntil: candidate.data.snoozedUntil } : {}),
        }, { expectedUpdatedAt: current.updatedAt, idempotencyKey: updateIdempotencyKey });
      } catch (raceError) {
        // The version check above rejects a change that already committed
        // BEFORE this handler ran; updateTask's own compare-and-swap, now
        // pinned to the same current.updatedAt via expectedUpdatedAt, catches
        // one that lands in the gap between that check and this write.
        // Re-fetching current state gives the same rich conflict description
        // rather than a raw "concurrent update" error.
        if (raceError instanceof Error && (raceError as Error & { code?: string }).code === 'CONCURRENT_TASK_UPDATE') {
          const raceCurrent = await prisma.propertyMaintenanceTask.findFirst({ where: { id: current.id, propertyId: execution.propertyId } });
          const error = new Error(raceCurrent ? maintenanceConflictDescription(raceCurrent) : 'This task is no longer available. It may have been deleted.');
          (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
          throw error;
        }
        throw raceError;
      }
    }
    const updated = await prisma.propertyMaintenanceTask.findUniqueOrThrow({ where: { id: current.id }, include: { assignedTo: { select: { email: true } } } });
    result = {
      status: 'COMPLETED', reasonCode: 'MAINTENANCE_TASK_UPDATED', contextVersion: maintenanceTaskVersion(updated),
      blocks: [{ type: 'WORKFLOW_PROGRESS', id: `maintenance-update-${updated.id}`, title: 'Maintenance task updated', status: candidate.data.action === 'ARCHIVE' ? 'CANCELLED' : 'COMPLETED', description: 'The Maintenance record and its downstream work state were updated.', details: [{ label: 'Task', value: updated.title }, { label: 'Action', value: candidate.data.action.toLowerCase() }, { label: 'Status', value: updated.status.toLowerCase().replace(/_/g, ' ') }, { label: 'Due', value: humanDate(updated.nextDueDate) ?? 'Not scheduled' },
        ...(candidate.data.isRecurring !== undefined || candidate.data.frequency !== undefined ? [{ label: 'Recurrence', value: updated.isRecurring && updated.frequency ? updated.frequency.toLowerCase().replace(/_/g, ' ') : 'One-time' }] : []),
        ...(candidate.data.serviceCategory !== undefined ? [{ label: 'Service category', value: updated.serviceCategory?.toLowerCase().replace(/_/g, ' ') ?? 'Not set' }] : []),
        ...(candidate.data.estimatedCostUsd !== undefined ? [{ label: 'Estimated cost', value: maintenanceMoney(updated.estimatedCost) ?? 'Not recorded' }] : []),
        ...(candidate.data.actualCostUsd !== undefined ? [{ label: 'Actual cost', value: maintenanceMoney(updated.actualCost) ?? 'Not recorded' }] : []),
        ...(candidate.data.action === 'SNOOZE' || candidate.data.action === 'UNSNOOZE' ? [{ label: 'Reminders', value: updated.snoozedUntil ? `Snoozed until ${humanDate(updated.snoozedUntil)}` : 'Active' }] : []),
        { label: 'Assignee', value: updated.assignedTo?.email ?? 'Unassigned' }], actions: [] }],
      confirmation: null, suggestions: [],
      // Undo of what this receipt just did, as a typed action on the exact task (the plain fallback above shows when there is none).
      suggestedNextActionCandidates: candidate.data.action === 'ARCHIVE' ? maintenanceUndoCandidates(updated, { propertyId: execution.propertyId, undo: 'REOPEN' })
        : candidate.data.action === 'SNOOZE' ? maintenanceUndoCandidates(updated, { propertyId: execution.propertyId, undo: 'UNSNOOZE' }) : [],
    };
    artifactType = command.artifactType;
    artifactId = updated.id;
    const refresh = await refreshAskSourceExecution(userId, execution.id, parameters);
    if (refresh.attemptedAndFailed) {
      result.blocks.push({
        type: 'LIMITATION', id: `maintenance-list-refresh-failed-${updated.id}`, title: 'Saved; list could not refresh',
        body: 'This change was saved to the Maintenance record. The list you were viewing could not refresh automatically -- ask "What maintenance is pending?" to see its current state.',
        severity: 'CAUTION',
      });
    }
  return { result, artifactType, artifactId, refreshedExecutions: refresh.refreshedExecutions };
}

registerConfirmCapabilityHandler('maintenance.complete', confirmMaintenanceTaskComplete);

registerConfirmCapabilityHandler('maintenance.create', confirmMaintenanceTaskCreate);

registerConfirmCapabilityHandler('maintenance.update', confirmMaintenanceTaskUpdate);

export async function editMaintenanceTaskUpdateConfirmation(
  execution: AskExecution,
  parameters: Record<string, unknown>,
  input: EditAskConfirmation,
): Promise<AskExecutionResponse> {
  const existingUpdate = MaintenanceTaskUpdateInputSchema.safeParse(parameters.maintenanceUpdate);
  if (!existingUpdate.success || existingUpdate.data.action !== 'RESCHEDULE') {
    const error = new Error('Editing is only available for a reschedule proposal.');
    (error as Error & { code?: string }).code = 'ASK_EDIT_NOT_SUPPORTED';
    throw error;
  }
  const nextDueDateEdit = input.edits.nextDueDate;
  if (!isValidDateEditInput(nextDueDateEdit)) {
    const error = new Error('Enter a valid date.');
    (error as Error & { code?: string }).code = 'ASK_INVALID_CONFIRMATION_EDIT';
    throw error;
  }
  const task = await prisma.propertyMaintenanceTask.findFirst({ where: { id: existingUpdate.data.taskId, propertyId: execution.propertyId! } });
  if (!task) {
    const error = new Error('The selected maintenance task is no longer available.');
    (error as Error & { code?: string }).code = 'ASK_CONTEXT_VERSION_CONFLICT';
    throw error;
  }
  const updatedInput = MaintenanceTaskUpdateInputSchema.parse({ ...existingUpdate.data, nextDueDate: nextDueDateEdit });
  const nextVersion = input.confirmationVersion + 1;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const newConfirmation = {
    confirmationId: `maintenance-update-${task.id}-${nextVersion}`, version: nextVersion, title: `Reschedule ${task.title}?`,
    description: 'This updates your maintenance task and related plans.',
    fields: [
      { label: 'Task', value: task.title }, { label: 'Action', value: 'reschedule' },
      { label: 'Current due date', value: humanDate(task.nextDueDate) ?? 'Not scheduled' },
      ...(task.isRecurring && task.frequency ? [{ label: 'Recurrence', value: `Repeats ${task.frequency.toLowerCase().replace(/_/g, ' ')}; only this next due date changes` }] : []),
    ],
    editableFields: [{ key: 'nextDueDate', label: 'New due date', type: 'DATE' as const, value: nextDueDateEdit }],
    confirmLabel: 'Confirm reschedule', consentText: 'I authorize this reschedule of the shared Maintenance record.', expiresAt: expiresAt.toISOString(),
  };
  // External review finding: this was an unconditional update-by-id. Two
  // concurrent edits (a double-click, two tabs) could both read version N,
  // both compute nextVersion N+1, and both write -- the loser's response
  // would then claim "saved as version N+1" while the winner's edit is what
  // actually persisted. Guard the write itself on the version still
  // matching (same JSON-path pattern already used elsewhere in this
  // codebase, e.g. adminWorkerJobs.service.ts's metadataJson filter), so a
  // losing concurrent edit fails loudly instead of silently.
  //
  // External review finding (2nd pass): guarding on version alone was
  // still not enough. confirmAskExecution's claim transaction moves status
  // to RUNNING without touching parametersJson.confirmationVersion at all
  // -- so once a confirm has claimed this execution, this edit's version
  // guard would still match (the version genuinely hasn't changed) and
  // silently overwrite parametersJson/resultJson out from under a
  // confirmation that is actively executing or has already completed.
  // Guarding on status too closes that: any status transition away from
  // NEEDS_CONFIRMATION (claimed, completed, expired) now makes this write
  // match nothing, exactly like an already-superseded version does.
  const editWrite = await prisma.askExecution.updateMany({
    where: { id: execution.id, status: 'NEEDS_CONFIRMATION', parametersJson: { path: ['confirmationVersion'], equals: input.confirmationVersion } },
    data: {
      parametersJson: asInputJson({ ...parameters, maintenanceUpdate: updatedInput, confirmationVersion: nextVersion, confirmationExpiresAt: expiresAt.toISOString() }),
      resultJson: asInputJson({
        schemaVersion: ASK_RESPONSE_SCHEMA_VERSION,
        blocks: [{ type: 'SUMMARY', id: 'maintenance-update-review', title: 'Review this reschedule', body: 'Nothing has changed yet.', tone: 'DEFAULT', actions: [] }],
        captureRequests: [], confirmation: newConfirmation, clarification: null, suggestions: [],
        ...preservedExecutionHistory(execution.resultJson, [{ type: 'SUMMARY', id: 'maintenance-update-review', title: 'Review this reschedule', body: 'Nothing has changed yet.', tone: 'DEFAULT', actions: [] }]),
      }),
    },
  });
  if (editWrite.count !== 1) {
    const error = new Error('This confirmation changed before your edit was applied. Review the current proposal and try again.');
    (error as Error & { code?: string }).code = 'ASK_CONFIRMATION_NOT_ACTIVE';
    throw error;
  }
  await prisma.askExecutionEvent.create({
    data: { executionId: execution.id, eventType: 'CONFIRMATION_EDITED', metadataJson: asInputJson({ previousVersion: input.confirmationVersion, newVersion: nextVersion, editedFields: Object.keys(input.edits) }) },
  });
  const saved = await prisma.askExecution.findUniqueOrThrow({ where: { id: execution.id } });
  return mapPersistedExecution(saved, await propertySummary(execution.propertyId));
}
