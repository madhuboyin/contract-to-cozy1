// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { findingLabel, isFindingOwner, reduceFindingRow } from '../support/inspectionOwnerOnly';
import { HouseholdRole, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { type CorrectionOption } from '../askCorrectionFields';
import { humanDate } from '../askFormatting';
import { ensurePropertyAccess, exactEntityMatch, InspectionResolution } from '../askHandlerSupport';
import { namedEntityMatch } from '../support/domainHelpers';
import { inspectionFindingFilters } from '../support/inspectionFindingDecisionCommand';
import { collectionDescriptor } from '../support/collectionDescriptor';

// Inspection-hub capability-card slice (FRD v1.43). The three confirmed INSPECTION_FINDING_UPDATE actions, declared on
// each finding row; the inline detail (InspectionFindingResultList) shows only those the finding's LIVE state allows.
// inspectionFindingAction parses each message back to exactly its own action.
export const INSPECTION_FINDING_ACTIONS = [
  { id: 'finding-accept', label: 'Accept as work', message: 'Accept this inspection finding as work.', action: 'ACCEPT' },
  { id: 'finding-dismiss', label: 'Dismiss', message: 'Dismiss this inspection finding.', action: 'DISMISS' },
  { id: 'finding-resolve', label: 'Mark resolved', message: 'Mark this inspection finding resolved.', action: 'RESOLVE' },
] as const;

export function inspectionFindingItemActions(role: HouseholdRole) {
  if (role === HouseholdRole.VIEWER) return [];
  return INSPECTION_FINDING_ACTIONS.map(({ id, label, message }) => ({ id, label, message, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'INSPECTION_FINDING_UPDATE' }));
}

// The actions a finding's recorded state allows, mirroring inspectionHub.service and the inline detail's
// findingActionsForLiveState: accepting as work needs an OPEN finding not already accepted; a dismissed or resolved
// finding cannot be dismissed or resolved again. Every confirm re-checks against the live record.
export function inspectionFindingActionAllowed(action: 'ACCEPT' | 'DISMISS' | 'RESOLVE', finding: { status: string; workDisposition: string }): boolean {
  if (action === 'ACCEPT') return finding.status === 'OPEN' && finding.workDisposition !== 'ACCEPTED';
  return finding.status !== 'DISMISSED' && finding.status !== 'RESOLVED';
}

// ASK_COZY_INLINE_WORKSPACE_FRD §11.10 (IW-PRES-015, FRD v1.75): each finding declares only the actions its state allows.
export function inspectionFindingItemActionsFor(role: HouseholdRole, finding: { status: string; workDisposition: string }) {
  const allowed = new Set(INSPECTION_FINDING_ACTIONS.filter(({ action }) => inspectionFindingActionAllowed(action, finding)).map(({ id }) => id));
  return inspectionFindingItemActions(role).filter((action) => allowed.has(action.id));
}

// Accept as work and Dismiss are collected in the deck and confirmed together; Mark resolved asks how the finding was
// fixed, so it keeps its own confirmation.
export const INSPECTION_FINDING_BATCH_ACTIONS: Readonly<Record<string, 'ACCEPT' | 'DISMISS'>> = { 'finding-accept': 'ACCEPT', 'finding-dismiss': 'DISMISS' };

export const INSPECTION_FINDING_DECK_PRESENTATION = {
  pattern: 'DECK' as const,
  swipeRightActionId: 'finding-accept',
  swipeLeftActionId: 'finding-dismiss',
  batch: { operationId: 'INSPECTION_FINDING_UPDATE', entityType: 'INSPECTION_FINDING', actionIds: Object.keys(INSPECTION_FINDING_BATCH_ACTIONS), message: 'Review my inspection finding decisions.' },
};

const INSPECTION_SEVERITY_LABELS: Record<string, string> = { SAFETY: 'Safety', MAJOR: 'Major', MINOR: 'Minor', MONITOR: 'Monitor', INFORMATIONAL: 'Informational' };

export function inspectionFindingDeckFacts(finding: { severity: string; estimatedCostCentsLow: number | null; estimatedCostCentsHigh: number | null }, inspectionDate: string | null) {
  const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
  const low = finding.estimatedCostCentsLow;
  const high = finding.estimatedCostCentsHigh;
  return {
    tone: finding.severity === 'SAFETY' ? 'CRITICAL' as const : finding.severity === 'MAJOR' ? 'CAUTION' as const : 'DEFAULT' as const,
    badgeLabel: INSPECTION_SEVERITY_LABELS[finding.severity] ?? String(finding.severity).toLowerCase(),
    timingLabel: inspectionDate ? `Inspected ${inspectionDate}` : null,
    amountLabel: low && high && low !== high ? `Est. ${dollars(low)}–${dollars(high)}` : low || high ? `Est. ${dollars((low || high)!)}` : null,
  };
}

async function inspectionFindingsResult(userId: string, propertyId: string, message = ''): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const filters = inspectionFindingFilters(message);
  const where: Prisma.InspectionFindingWhereInput = {
      propertyId, status: { in: ['OPEN', 'ACCEPTED_AS_IS'] }, report: { status: 'CONFIRMED' },
      ...(filters.severity ? { severity: filters.severity as never } : {}), ...(filters.homeSystem ? { homeSystem: filters.homeSystem as never } : {}),
  };
  const isOwner = isFindingOwner(access.role);
  const [rawFindings, sourceTotal] = await Promise.all([
    prisma.inspectionFinding.findMany({
      where, orderBy: [{ severity: 'asc' }, { updatedAt: 'desc' }], take: 50,
      include: { report: { select: { inspectionDate: true, inspectorName: true } } },
    }),
    prisma.inspectionFinding.count({ where }),
  ]);
  // Owner audience policy 2026-11-13: description, interpretation, recommendation, notes and cost figures are blanked for non-owners before any row, label or amount is built.
  const findings = rawFindings.map((finding) => reduceFindingRow(finding, isOwner));
  const findingActions = inspectionFindingItemActions(access.role);
  // Contributors and owners can add a report (the upload endpoint needs CONTRIBUTOR); viewers get no upload action.
  const uploadActions = access.role === HouseholdRole.VIEWER ? [] : [{ id: 'inspection-report-upload', label: 'Upload inspection report', interactionType: 'OPEN_FILE_INTAKE' as const, style: 'PRIMARY' as const }];
  if (findings.length === 0) {
    const [reports, unfilteredOpen] = await Promise.all([
      prisma.inspectionReport.findMany({ where: { propertyId, status: { not: 'ARCHIVED' } }, select: { status: true } }),
      filters.label ? prisma.inspectionFinding.count({ where: { propertyId, status: { in: ['OPEN', 'ACCEPTED_AS_IS'] }, report: { status: 'CONFIRMED' } } }) : Promise.resolve(0),
    ]);
    const has = (status: string) => reports.some((report) => report.status === status);
    const filtered = Boolean(filters.label) && unfilteredOpen > 0;
    const seeReports = (style: 'PRIMARY' | 'SECONDARY', label = 'Review inspection reports') => ({ id: 'inspection-reports-open', label, interactionType: 'START_WORKFLOW' as const, message: 'Show my inspection reports', operationId: 'INSPECTION_REPORTS' as const, style });
    const clearFilters = { id: 'inspection-findings-clear-filters', label: 'Clear filters', interactionType: 'START_WORKFLOW' as const, message: 'Show my open inspection findings', operationId: 'INSPECTION_FINDINGS' as const, style: 'PRIMARY' as const };
    const upload = (style: 'PRIMARY' | 'SECONDARY') => uploadActions.map((action) => ({ ...action, style }));
    let title: string; let body: string; let actions: Array<Record<string, unknown>>;
    if (filtered) {
      title = `No open ${filters.label} inspection findings`;
      body = `Your other open findings are not ${filters.label}. Clear the filter to see all ${unfilteredOpen}.`;
      actions = [clearFilters];
    } else if (reports.length === 0) {
      title = 'No inspection report yet';
      body = access.role === HouseholdRole.VIEWER ? 'No inspection report has been added for this home. A contributor or owner can upload one.' : 'No inspection report has been added for this home. Upload a PDF (up to 10 MB), review what Cozy reads from it, and the findings you accept are listed here.';
      actions = upload('PRIMARY');
    } else if (has('PROCESSING') && !has('CONFIRMED') && !has('REVIEW_PENDING')) {
      title = 'Your report is still processing';
      body = 'Findings are listed here once the report has been read and you have confirmed it.';
      actions = [seeReports('PRIMARY')];
    } else if (has('REVIEW_PENDING') && !has('CONFIRMED')) {
      title = 'A report is waiting for your review';
      body = 'Findings are listed here after you confirm the report. Nothing from it is counted until then.';
      actions = [seeReports('PRIMARY'), ...upload('SECONDARY')];
    } else {
      title = filters.label ? `No open ${filters.label} inspection findings` : 'No open findings';
      body = filters.label ? `Ask found no unresolved ${filters.label} findings from a homeowner-confirmed inspection report.` : 'Every finding from your confirmed inspection reports is resolved or dismissed.';
      actions = [seeReports('SECONDARY', 'See my inspection reports'), ...upload('SECONDARY')];
    }
    return { status: 'ANSWERED', reasonCode: 'NO_OPEN_INSPECTION_FINDINGS', blocks: [{ type: 'EMPTY_STATE', id: 'inspection-findings-empty', title, body, actions: actions as never }], suggestions: [] };
  }
  return {
    status: 'ANSWERED', reasonCode: 'INSPECTION_FINDINGS_FOUND',
    blocks: [{ type: 'GROUPED_LIST', filters: [], ...(findingActions.length ? { presentation: INSPECTION_FINDING_DECK_PRESENTATION } : {}), id: 'inspection-findings', title: filters.label ? `Open ${filters.label} inspection findings` : 'Open inspection findings', description: 'These findings come only from confirmed inspection reports. Open a finding to accept it as work, dismiss it, or mark it resolved.', sections: [{ id: 'open', title: 'Needs review', count: sourceTotal, items: findings.map((finding) => ({ id: finding.id, title: findingLabel(finding, isOwner), description: `${String(finding.severity).toLowerCase()} · ${finding.report.inspectorName ?? 'Inspector'} · ${humanDate(finding.report.inspectionDate) ?? 'date unavailable'}`, meta: [`Disposition: ${String(finding.workDisposition).toLowerCase().replace(/_/g, ' ')}`], status: String(finding.status), href: null, entityType: 'INSPECTION_FINDING', parentId: finding.reportId, actions: inspectionFindingItemActionsFor(access.role, finding), ...inspectionFindingDeckFacts(finding, humanDate(finding.report.inspectionDate) ?? null) })) }], collection: collectionDescriptor({ sourceTotal, fetchedCount: findings.length, sections: [{ items: findings }], nextPageAvailable: false }), actions: uploadActions.map((action) => ({ ...action, style: 'SECONDARY' as const })) }],
    // No chips: the deck's own Accept / Dismiss / Resolve controls are the actions, and a chip here showed a raw finding id and reached viewers.
    suggestions: [],
  };
}

function inspectionFindingAction(message: string): 'ACCEPT' | 'DISMISS' | 'RESOLVE' | null {
  if (/\baccept|track|make (?:this )?work\b/i.test(message)) return 'ACCEPT';
  if (/\bdismiss|not applicable|ignore\b/i.test(message)) return 'DISMISS';
  if (/\bresolve|already (?:fixed|resolved)|completed\b/i.test(message)) return 'RESOLVE';
  return null;
}

// Resolving asks what the traditional "Mark as Resolved" dialog asks: how it was resolved (the same five methods,
// defaulting to contractor work), optional notes and an optional cost. FRD v1.43: Ask previously wrote the method
// 'HOMEOWNER_CONFIRMED', which is not an InspectionResolutionMethod value, so every Ask resolve would have been
// rejected by the database.
const INSPECTION_RESOLUTION_METHOD_OPTIONS: readonly CorrectionOption[] = [
  { label: 'Contractor work', value: 'CONTRACTOR_WORK' },
  { label: 'DIY repair', value: 'DIY' },
  { label: 'Seller repair', value: 'SELLER_REPAIR' },
  { label: 'Credited at closing', value: 'CREDITED_AT_CLOSING' },
  { label: 'Dismissed / not applicable', value: 'DISMISSED' },
];

export const INSPECTION_RESOLUTION_DEFAULT: InspectionResolution = { method: 'CONTRACTOR_WORK', notes: null, costCents: null };

export function inspectionResolutionEditableFields(resolution: InspectionResolution) {
  return [
    { key: 'method', label: 'How was this resolved?', type: 'SELECT' as const, value: resolution.method, options: [...INSPECTION_RESOLUTION_METHOD_OPTIONS] },
    { key: 'notes', label: 'Notes (optional)', type: 'TEXTAREA' as const, value: resolution.notes ?? '' },
    { key: 'costCents', label: 'Cost in dollars (optional)', type: 'MONEY' as const, value: resolution.costCents === null ? '' : (resolution.costCents / 100).toFixed(2) },
  ];
}

export const inspectionFindingVersion = (finding: { id: string; status: string; workDisposition: string; updatedAt: Date }) =>
  createHash('sha256').update(`${finding.id}:${finding.status}:${finding.workDisposition}:${finding.updatedAt.toISOString()}`).digest('hex');

// IW-PRES-015 (FRD v1.75): the card deck's collected decisions, proposed together for ONE confirmation. Only Accept as
// work and Dismiss can be batched. A decision whose finding is gone, closed or not in an allowed state is left out and
// named; nothing is written here.
async function inspectionFindingBatchProposal(propertyId: string, decisions: Array<{ entityId: string; actionId: string }>, isOwner: boolean): Promise<AskOperationResult> {
  const latest = new Map<string, string>();
  decisions.forEach((decision) => latest.set(decision.entityId, decision.actionId));
  const findings = await prisma.inspectionFinding.findMany({
    where: { propertyId, id: { in: [...latest.keys()] }, status: { in: ['OPEN', 'ACCEPTED_AS_IS'] }, report: { status: 'CONFIRMED' } },
    select: { id: true, reportId: true, homeSystem: true, subsystem: true, severity: true, status: true, workDisposition: true, updatedAt: true, ...(isOwner ? { inspectorDescription: true } : {}) },
  });
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  const included: Array<{ finding: typeof findings[number]; action: 'ACCEPT' | 'DISMISS' }> = [];
  const leftOut: string[] = [];
  latest.forEach((actionId, findingId) => {
    const finding = byId.get(findingId);
    const action = INSPECTION_FINDING_BATCH_ACTIONS[actionId];
    const title = finding ? findingLabel(finding as never, isOwner) : 'A finding';
    if (!finding) leftOut.push(`${title} is no longer open, or is no longer on a confirmed report for this home.`);
    else if (!action) leftOut.push(`${title}: that action needs its own confirmation.`);
    else if (!inspectionFindingActionAllowed(action, finding)) leftOut.push(`${title} can no longer be ${action === 'ACCEPT' ? 'accepted as work' : 'dismissed'}.`);
    else included.push({ finding, action });
  });
  const leftOutBlock = leftOut.length ? [{ type: 'LIMITATION' as const, id: 'inspection-finding-batch-left-out', title: `${leftOut.length} decision${leftOut.length === 1 ? ' was' : 's were'} left out`, body: leftOut.slice(0, 10).join(' '), severity: 'CAUTION' as const }] : [];
  if (included.length === 0) return {
    status: 'BLOCKED', reasonCode: 'INSPECTION_FINDING_BATCH_EMPTY',
    blocks: [{ type: 'SUMMARY', id: 'inspection-finding-batch-empty', title: 'Nothing to confirm', body: 'None of these decisions can be applied to the findings as they are now. Nothing was changed.', tone: 'CAUTION', actions: [] }, ...leftOutBlock],
    suggestions: [],
  };
  const entries = included.map(({ finding, action }) => ({ findingId: finding.id, reportId: finding.reportId, action, contextVersion: inspectionFindingVersion(finding) }));
  const contextVersion = createHash('sha256').update(entries.map((entry) => `${entry.findingId}:${entry.action}:${entry.contextVersion}`).join('|')).digest('hex');
  const accepts = included.filter((entry) => entry.action === 'ACCEPT');
  const dismissals = included.filter((entry) => entry.action === 'DISMISS');
  const count = (n: number) => `${n} finding${n === 1 ? '' : 's'}`;
  const reviewItem = ({ finding }: typeof included[number]) => ({ id: finding.id, title: findingLabel(finding as never, isOwner), description: null, meta: [], status: String(finding.status), href: null, entityType: 'INSPECTION_FINDING', parentId: finding.reportId });
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INSPECTION_FINDING_BATCH_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { inspectionFindingBatch: entries },
    blocks: [
      { type: 'SUMMARY', id: 'inspection-finding-batch-review', title: `Review ${count(included.length)}`, body: `${accepts.length ? `Accepting as work creates or reuses tracked work for ${count(accepts.length)}. ` : ''}${dismissals.length ? `Dismissing closes ${count(dismissals.length)} without work. ` : ''}Nothing changes until you confirm. Each finding is checked again when you confirm.`, tone: 'DEFAULT', actions: [] },
      { type: 'GROUPED_LIST', filters: [], id: 'inspection-finding-batch-decisions', title: 'Your decisions', description: null, sections: [
        ...(accepts.length ? [{ id: 'accept', title: 'Accept as work', count: accepts.length, items: accepts.map(reviewItem) }] : []),
        ...(dismissals.length ? [{ id: 'dismiss', title: 'Dismiss', count: dismissals.length, items: dismissals.map(reviewItem) }] : []),
      ], collection: collectionDescriptor({ sourceTotal: included.length, fetchedCount: included.length, sections: [
        ...(accepts.length ? [{ items: accepts }] : []), ...(dismissals.length ? [{ items: dismissals }] : []),
      ], nextPageAvailable: false }), actions: [] },
      ...leftOutBlock,
    ],
    confirmation: {
      confirmationId: `inspection-finding-batch-${contextVersion.slice(0, 16)}`, version: 1,
      title: `Confirm ${count(included.length)}?`,
      description: 'These changes are saved to the canonical inspection record, one finding at a time.',
      fields: [
        ...(accepts.length ? [{ label: 'Accept as work', value: count(accepts.length) }] : []),
        ...(dismissals.length ? [{ label: 'Dismiss', value: count(dismissals.length) }] : []),
      ],
      editableFields: [], confirmLabel: `Confirm ${included.length} change${included.length === 1 ? '' : 's'}`,
      consentText: 'I have reviewed these inspection finding decisions and want them saved.',
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    },
    suggestions: [],
  };
}

async function inspectionFindingUpdateResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const isOwner = isFindingOwner((await ensurePropertyAccess(userId, propertyId)).role);
  if (launchContext?.batchDecisions?.length) return inspectionFindingBatchProposal(propertyId, launchContext.batchDecisions, isOwner);
  const where: Prisma.InspectionFindingWhereInput = { propertyId, status: { in: ['OPEN', 'ACCEPTED_AS_IS'] }, report: { status: 'CONFIRMED' } };
  const [findings, sourceTotal] = await Promise.all([
    prisma.inspectionFinding.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, reportId: true, homeSystem: true, subsystem: true, severity: true, status: true, workDisposition: true, updatedAt: true, ...(isOwner ? { inspectorDescription: true } : {}) } }),
    prisma.inspectionFinding.count({ where }),
  ]);
  if (!findings.length) {
    // Browser run 2026-12-13: "Choose a finding" was offered with nothing to choose.
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'INSPECTION_FINDINGS_NONE_OPEN',
      blocks: [{ type: 'SUMMARY', id: 'inspection-finding-none', title: 'You have no open inspection findings', body: 'Findings come from a confirmed inspection report. Upload a report, or ask “show my inspection reports” to see where yours stand.', tone: 'DEFAULT', actions: [] }],
      suggestions: [],
    };
  }
  const selected = namedEntityMatch(findings.map((finding) => ({ ...finding, title: findingLabel(finding as never, isOwner) })), message, launchContext);
  const action = inspectionFindingAction(message);
  if (!selected || !action) return {
    status: 'NEEDS_ENTITY', reasonCode: 'INSPECTION_FINDING_TARGET_REQUIRED',
    blocks: [{ type: 'GROUPED_LIST', filters: [], id: 'inspection-finding-targets', title: selected ? 'What should I do with this finding?' : 'Which finding?', description: 'Tell me which finding and whether to accept it as work, dismiss it, or mark it resolved, for example “dismiss the gutter finding”.', sections: [{ id: 'findings', title: 'Open confirmed findings', count: sourceTotal, items: findings.map((finding) => ({ id: finding.id, title: findingLabel(finding as never, isOwner), description: String(finding.severity).toLowerCase(), meta: [], status: String(finding.status), href: null })) }], collection: collectionDescriptor({ sourceTotal, fetchedCount: findings.length, sections: [{ items: findings }], nextPageAvailable: false }), actions: [] }], suggestions: [],
  };
  const contextVersion = createHash('sha256').update(`${selected.id}:${selected.status}:${selected.workDisposition}:${selected.updatedAt.toISOString()}`).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INSPECTION_FINDING_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { inspectionFindingId: selected.id, inspectionReportId: selected.reportId, inspectionFindingAction: action, inspectionFindingContextVersion: contextVersion, ...(action === 'RESOLVE' ? { inspectionResolution: INSPECTION_RESOLUTION_DEFAULT } : {}), confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'inspection-finding-review', title: `Review ${action.toLowerCase()} action`, body: action === 'ACCEPT' ? 'Accepting creates or reuses canonical Operational Work and routes it to the appropriate maintenance, guidance, or project workflow.' : action === 'DISMISS' ? 'Dismissing marks this canonical finding not active and reconciles linked work.' : 'Resolving records a homeowner-confirmed outcome on this canonical finding.', tone: 'CAUTION', actions: [] }],
    confirmation: { confirmationId: `inspection-finding-${selected.id}-1`, version: 1, title: `${action[0]}${action.slice(1).toLowerCase()} this finding?`, description: isOwner ? ((selected as { inspectorDescription?: string }).inspectorDescription ?? findingLabel(selected as never, false)) : findingLabel(selected as never, false), fields: [{ label: 'System', value: selected.homeSystem }, { label: 'Severity', value: String(selected.severity).toLowerCase() }, { label: 'Action', value: action.toLowerCase() }], editableFields: action === 'RESOLVE' ? inspectionResolutionEditableFields(INSPECTION_RESOLUTION_DEFAULT) : [], confirmLabel: `${action[0]}${action.slice(1).toLowerCase()} finding`, consentText: 'I reviewed this inspection finding and authorize updating its canonical disposition.', expiresAt: expiresAt.toISOString() }, suggestions: [],
  };
}

registerCapabilityHandler('inspection-findings.review', async (envelope) => inspectionFindingsResult(envelope.userId, envelope.propertyId!, envelope.message));

registerCapabilityHandler('inspection-findings.update', async (envelope) => inspectionFindingUpdateResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));
