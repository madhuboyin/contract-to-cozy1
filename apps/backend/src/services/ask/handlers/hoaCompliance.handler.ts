// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { hoaComplianceService } from '../../hoaCompliance.service';
import { humanDate, readableCode } from '../askFormatting';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { HOA_APPROVAL_ENTITY_TYPE, HOA_COMMAND_ACTION_IDS, HOA_COMMAND_MESSAGES, HOA_PROPERTY_ENTITY_TYPE, hoaYearlyCents, type HoaCommandKind } from '../support/hoaComplianceCommand';

// HOA Compliance capability-card slice (FRD v1.66): the seventeenth new operation for a capability with none (the v1.47
// "needs a product decision" label did not hold once the page was traced). Reads HoaComplianceService getAssociation,
// listApprovalRecords and listViolations -- the three GETs the HOA Compliance page makes; the routes admit any household
// role and the service scopes by property only. The routes also attach a project-compliance envelope and emit TOOL_USED
// analytics; Ask does neither. Like the page, a status the household reported is kept apart from a decision on record,
// and a decision from an uploaded document is labelled "Documented", not "Association". Adds each approval's expiration
// date, which the page never shows. Association contact email and phone, record notes and violation descriptions stay
// on the page. Read-only.
type HoaAssociationView = Awaited<ReturnType<typeof hoaComplianceService.getAssociation>>;
type HoaApprovalView = Awaited<ReturnType<typeof hoaComplianceService.listApprovalRecords>>[number];
type HoaViolationView = Awaited<ReturnType<typeof hoaComplianceService.listViolations>>[number];
// The page's own labels (components/features/hoa/HoaUtils).
const HOA_WORK_TYPE_LABELS: Record<string, string> = {
  EXTERIOR_PAINT: 'Exterior Paint', FENCE: 'Fence', ROOFING: 'Roofing', ROOM_ADDITION: 'Room Addition', DECK_PATIO: 'Deck / Patio',
  LANDSCAPING: 'Landscaping', SOLAR: 'Solar', WINDOWS_DOORS: 'Windows & Doors', DRIVEWAY: 'Driveway', SHED_OUTBUILDING: 'Shed / Outbuilding',
  POOL: 'Pool', SATELLITE_ANTENNA: 'Satellite / Antenna', OTHER: 'Other',
};
const HOA_APPROVAL_STATUS_LABELS: Record<string, string> = {
  NOT_SUBMITTED: 'Not Submitted', SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under Review', CORRECTION_REQUESTED: 'Correction Requested',
  RESUBMITTED: 'Resubmitted', APPROVED: 'Approved', APPROVED_WITH_CONDITIONS: 'Approved (Conditions)', DENIED: 'Denied', EXPIRED: 'Expired', WITHDRAWN: 'Withdrawn',
};
const HOA_VIOLATION_STATUS_LABELS: Record<string, string> = {
  DETECTED: 'Reported', EVALUATED: 'Under Review', ACTIVE: 'Needs Attention', ACTIONED: 'Action Taken', MITIGATED: 'Mitigated',
  RESOLVED: 'Resolved', SUPPRESSED: 'Dismissed', EXPIRED: 'Expired',
};
const HOA_DUES_FREQUENCY_LABELS: Record<string, string> = { MONTHLY: 'monthly', QUARTERLY: 'quarterly', ANNUAL: 'a year' };
const HOA_OPEN_VIOLATION_STATUSES = new Set(['DETECTED', 'EVALUATED', 'ACTIVE', 'ACTIONED']);
const hoaCents = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
const hoaDate = (value: Date | string | null | undefined) => (value ? humanDate(new Date(value)) : null);

export function hoaComplianceFromView(
  view: { association: HoaAssociationView; approvals: readonly HoaApprovalView[]; violations: readonly HoaViolationView[]; noHoaConfirmedAt?: Date | null },
  propertyId: string,
  now: Date = new Date(),
  canChange = false,
): AskOperationResult {
  const summaryAction = (kind: Extract<HoaCommandKind, 'ASSOCIATION' | 'APPROVAL_ADD' | 'VIOLATION' | 'NONE'>, label: string, style: 'PRIMARY' | 'SECONDARY') => ({
    id: HOA_COMMAND_ACTION_IDS[kind], label, interactionType: 'START_WORKFLOW' as const, message: HOA_COMMAND_MESSAGES[kind], operationId: 'HOA_COMPLIANCE_COMMAND' as const,
    entityType: HOA_PROPERTY_ENTITY_TYPE, entityId: propertyId, style,
  });
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'hoa-compliance-boundary', title: 'A reported status is not an approval',
    body: 'Statuses marked "You reported" are what the household entered. Only a decision on record from the association (or its documents) shows what was approved, and the association\'s own records control. Confirm with the association before starting work.',
    severity: 'INFO', suggestions: [],
  };
  const { association, approvals, violations } = view;
  if (!association && !approvals.length && !violations.length) {
    return {
      status: 'ANSWERED', reasonCode: 'HOA_COMPLIANCE_EMPTY',
      blocks: [{
        type: 'SUMMARY', id: 'hoa-compliance-summary', title: view.noHoaConfirmedAt ? 'You said this home has no HOA' : 'No HOA recorded for this home',
        body: view.noHoaConfirmedAt ? 'HOA dues are left out of your ownership costs. If that changes, add your HOA here.' : canChange
          ? 'HOA Compliance keeps your association, dues, approval requests, and violation notices in one place. Use Set up my HOA below to get started.'
          : 'HOA Compliance keeps your association, dues, approval requests, and violation notices in one place. Ask a homeowner or contributor to add your HOA details.',
        tone: 'DEFAULT', actions: canChange ? view.noHoaConfirmedAt ? [summaryAction('ASSOCIATION', 'Set up my HOA', 'SECONDARY')] : [summaryAction('ASSOCIATION', 'Set up my HOA', 'PRIMARY'), summaryAction('NONE', 'I don’t have an HOA', 'SECONDARY')] : [],
      }, boundary],
      suggestions: [],
    };
  }
  const open = violations.filter((violation) => HOA_OPEN_VIOLATION_STATUSES.has(String(violation.status)));
  const past = violations.filter((violation) => !HOA_OPEN_VIOLATION_STATUSES.has(String(violation.status)));
  const decided = (record: HoaApprovalView) => Boolean(record.decisionStatus) && record.decisionTruthLayer !== 'DOCUMENTED';
  const associationApproved = approvals.filter((record) => decided(record) && ['APPROVED', 'APPROVED_WITH_CONDITIONS'].includes(String(record.decisionStatus))).length;
  const awaiting = approvals.filter((record) => !record.decisionStatus && ['SUBMITTED', 'UNDER_REVIEW', 'RESUBMITTED', 'CORRECTION_REQUESTED'].includes(String(record.reportedStatus))).length;
  const violationRow = (violation: HoaViolationView) => ({
    id: violation.id,
    title: violation.summary || violation.title,
    description: `Opened ${hoaDate(violation.openedAt) ?? 'on an unknown date'}`,
    meta: [
      violation.cureDeadline ? `Cure by ${hoaDate(violation.cureDeadline)}` : null,
      violation.fineAmountCents != null ? `Fine ${hoaCents(violation.fineAmountCents)}` : null,
      violation.resolvedAt ? `Resolved ${hoaDate(violation.resolvedAt)}` : null,
    ].filter((value): value is string => Boolean(value)),
    status: HOA_VIOLATION_STATUS_LABELS[String(violation.status)] ?? readableCode(String(violation.status)),
    href: null,
  });
  const approvalRow = (record: HoaApprovalView) => {
    const expired = record.expirationDate && new Date(record.expirationDate).getTime() <= now.getTime();
    return {
      id: record.id,
      title: HOA_WORK_TYPE_LABELS[String(record.workType)] ?? readableCode(String(record.workType)),
      description: record.description ?? null,
      meta: [
        `You reported: ${HOA_APPROVAL_STATUS_LABELS[String(record.reportedStatus)] ?? readableCode(String(record.reportedStatus))}`,
        record.decisionStatus
          ? `${record.decisionTruthLayer === 'DOCUMENTED' ? 'Documented (association not confirmed)' : 'Association'}: ${HOA_APPROVAL_STATUS_LABELS[String(record.decisionStatus)] ?? readableCode(String(record.decisionStatus))}`
          : 'No association decision on record',
        record.submittedDate ? `Submitted ${hoaDate(record.submittedDate)}` : null,
        record.approvalConditions ? `Conditions: ${record.approvalConditions}` : null,
        record.expirationDate ? `${expired ? 'Expired' : 'Expires'} ${hoaDate(record.expirationDate)}` : null,
      ].filter((value): value is string => Boolean(value)),
      status: record.decisionStatus && record.decisionTruthLayer !== 'DOCUMENTED'
        ? HOA_APPROVAL_STATUS_LABELS[String(record.decisionStatus)] ?? readableCode(String(record.decisionStatus))
        : 'Not confirmed',
      href: null,
      // FRD v1.328: the household's own reported status is theirs to change; an association decision is not changed here.
      entityType: HOA_APPROVAL_ENTITY_TYPE,
      actions: canChange ? (['APPROVAL_EDIT', 'APPROVAL_REMOVE'] as const).map((kind) => ({
        id: HOA_COMMAND_ACTION_IDS[kind], label: kind === 'APPROVAL_EDIT' ? 'Change' : 'Remove', message: HOA_COMMAND_MESSAGES[kind], operationId: 'HOA_COMPLIANCE_COMMAND' as const,
        interactionType: 'MUTATE_RECORD' as const, style: kind === 'APPROVAL_EDIT' ? 'SECONDARY' as const : 'QUIET' as const,
      })) : [],
    };
  };
  const yearly = hoaYearlyCents(association?.duesAmountCents, association?.duesFrequency as string | null | undefined);
  const dues = association?.duesAmountCents != null
    ? `Dues are ${hoaCents(association.duesAmountCents)} ${HOA_DUES_FREQUENCY_LABELS[String(association.duesFrequency)] ?? ''}`.trim() + (yearly === null ? '' : ` (${hoaCents(yearly)} a year)`)
      + (association.nextDueDate ? `, next due ${hoaDate(association.nextDueDate)}.` : '.')
    : null;
  const sections = [
    open.length ? { id: 'hoa-open-violations', title: 'Open violations', count: open.length, items: open.map(violationRow) } : null,
    approvals.length ? { id: 'hoa-approvals', title: 'Approval requests', count: approvals.length, items: approvals.map(approvalRow) } : null,
    past.length ? { id: 'hoa-past-violations', title: 'Past violations', count: past.length, items: past.map(violationRow) } : null,
  ].filter((section): section is NonNullable<typeof section> => Boolean(section));
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'hoa-compliance-summary',
    title: association ? association.name : 'HOA records',
    body: [
      association?.managementCompany ? `Managed by ${association.managementCompany}.` : null,
      association ? dues : 'No association details are recorded yet.',
      approvals.length ? `${approvals.length} approval request${approvals.length === 1 ? '' : 's'}: ${associationApproved} approved by the association, ${awaiting} awaiting a decision.` : null,
      open.length ? `${open.length} open violation${open.length === 1 ? '' : 's'}.` : 'No open violations.',
    ].filter(Boolean).join(' '),
    tone: open.length ? 'CAUTION' : 'DEFAULT',
    actions: canChange ? [
      summaryAction('ASSOCIATION', association ? 'Update HOA details' : 'Set up my HOA', 'SECONDARY'),
      ...(association ? [summaryAction('APPROVAL_ADD', 'Add an approval request', 'SECONDARY')] : []),
      summaryAction('VIOLATION', 'Report a violation', 'SECONDARY'),
    ] : [],
  }];
  if (sections.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'hoa-compliance-items', title: 'HOA records',
      description: 'Each approval shows what you reported and, separately, what the association decided.',
      sections, actions: [],
    });
  }
  blocks.push(boundary);
  return { status: 'ANSWERED', reasonCode: 'HOA_COMPLIANCE_READY', blocks, suggestions: [] };
}

async function hoaComplianceResult(propertyId: string, canChange: boolean): Promise<AskOperationResult> {
  const [association, approvals, violations] = await Promise.all([
    hoaComplianceService.getAssociation(propertyId),
    hoaComplianceService.listApprovalRecords(propertyId),
    hoaComplianceService.listViolations(propertyId),
  ]);
  const noHoaConfirmedAt = association ? null : await hoaComplianceService.noHoaConfirmedAt(propertyId);
  return hoaComplianceFromView({ association, approvals, violations, noHoaConfirmedAt }, propertyId, new Date(), canChange);
}

registerCapabilityHandler('hoa-compliance.status', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return hoaComplianceResult(envelope.propertyId!, access.role !== 'VIEWER');
});
