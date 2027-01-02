import { prisma } from '../lib/prisma';
import { Response, NextFunction } from 'express';
import { CustomRequest as Request } from '../types';
import * as hubService from '../services/inspectionHub.service';
import { ingestInspectionReport } from '../services/inspectionExtraction.service';
import { findingFor, readsFindingText } from '../services/inspectionFindingVisibility';
import { applyWriteBacks, getWriteBackPreview } from '../services/inspectionWriteBack.service';
import { APIError } from '../middleware/error.middleware';
import { inspectionReportFingerprint, reviewInspectionReportWithEffects } from '../services/inspectionReportReviewOperations';
import { analyticsEmitter, AnalyticsEvent, AnalyticsModule, AnalyticsFeature } from '../services/analytics';
import { getProtectionContextDecisions } from '../services/protection/context';
import { recordToolLifecycleEvents } from '../services/analytics/toolLifecycle';
import {
  hasTrackableInspectionFindings,
  inspectionFindingsCompletionEvent,
} from '../services/analytics/inspectionHubLifecycle';

// ── Hub overview ──────────────────────────────────────────────────────────────

export async function getHub(req: Request, res: Response, next: NextFunction) {
  try {
    const [data, protectionContext] = await Promise.all([
      hubService.getHub(req.params.propertyId),
      getProtectionContextDecisions(req.params.propertyId, req.user!.userId, 'INSPECTION'),
    ]);

    analyticsEmitter.track({
      eventType: AnalyticsEvent.TOOL_USED,
      userId: req.user?.userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { openItemCount: (data as any)?.openItemCount ?? (data as any)?.openItemsCount },
    });

    res.json({
      success: true,
      data: {
        ...data,
        propertyContext: {
          propertyId: req.params.propertyId,
          contextVersion: protectionContext.contextVersion,
          decision: protectionContext.decisions.inspectionEvidence,
        },
      },
    });
  } catch (err) { next(err); }
}

// ── Reports ───────────────────────────────────────────────────────────────────

export async function listReports(req: Request, res: Response, next: NextFunction) {
  try {
    const reports = await hubService.listReports(req.params.propertyId);
    res.json({ success: true, data: { reports } });
  } catch (err) { next(err); }
}

export async function uploadReport(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) throw new APIError('PDF file is required', 400, 'FILE_REQUIRED');
    const userId = req.user!.userId;
    const { reportType, inspectionDate, inspectorName, inspectorLicense, inspectorCompany } = req.body;

    const { reportId, findingCount } = await ingestInspectionReport({
      propertyId: req.params.propertyId,
      userId,
      pdfBuffer: req.file.buffer,
      fileName: req.file.originalname,
      reportType,
      inspectionDate,
      inspectorName,
      inspectorLicense,
      inspectorCompany,
      sourceActionId: req.body.sourceActionId,
      sourceEntityType: req.body.sourceEntityType,
      sourceEntityId: req.body.sourceEntityId,
      sourceJourneyId: req.body.sourceJourneyId,
    });

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'upload_report', reportType, findingCount },
    });
    if (hasTrackableInspectionFindings(findingCount)) {
      void recordToolLifecycleEvents({
        userId,
        propertyId: req.params.propertyId,
        events: [inspectionFindingsCompletionEvent({
          reportId,
          findingCount,
          sourceActionId: req.body.sourceActionId,
          sourceEntityType: req.body.sourceEntityType,
          sourceEntityId: req.body.sourceEntityId,
          sourceJourneyId: req.body.sourceJourneyId,
        })],
      });
    }

    res.status(201).json({ success: true, data: { reportId, findingCount } });
  } catch (err) { next(err); }
}

export async function getReport(req: Request, res: Response, next: NextFunction) {
  try {
    const report = await hubService.getReport(req.params.reportId, req.params.propertyId);
    // The version a person is looking at (the review is recorded against it) and the latest review of that very version.
    const current = await inspectionReportFingerprint(req.params.propertyId, req.params.reportId);
    const latestReview = current
      ? await prisma.inspectionReportReview.findFirst({ where: { propertyId: req.params.propertyId, reportId: req.params.reportId, contentFingerprint: current.fingerprint }, orderBy: { reviewedAt: 'desc' }, select: { outcome: true, reviewedAt: true } })
      : null;
    res.json({ success: true, data: { report: { ...report, reviewFingerprint: current?.fingerprint ?? null, latestReview } } });
  } catch (err) { next(err); }
}

export async function archiveReport(req: Request, res: Response, next: NextFunction) {
  try {
    await hubService.archiveReport(req.params.reportId, req.params.propertyId);
    res.status(204).send();
  } catch (err) { next(err); }
}

// ── Findings ──────────────────────────────────────────────────────────────────

export async function listFindings(req: Request, res: Response, next: NextFunction) {
  try {
    const grouped = req.query.grouped === 'true';
    const all = await hubService.listFindings(
      req.params.reportId,
      req.params.propertyId,
      { groupBySystem: grouped },
    );
    // Ask says it is asking (`surface=ask`): there the text is the owner's alone.
    const full = readsFindingText(req.householdRole, req.query.surface);
    const findings = Array.isArray(all)
      ? all.map((finding) => findingFor(finding, full))
      : Object.fromEntries(Object.entries(all).map(([system, rows]) => [system, rows.map((finding) => findingFor(finding, full))]));
    res.json({ success: true, data: { findings } });
  } catch (err) { next(err); }
}

export async function updateFinding(req: Request, res: Response, next: NextFunction) {
  try {
    const finding = await hubService.updateFinding(
      req.params.findingId,
      req.params.reportId,
      req.params.propertyId,
      req.body,
    );
    res.json({ success: true, data: { finding } });
  } catch (err) { next(err); }
}

export async function dismissFinding(req: Request, res: Response, next: NextFunction) {
  try {
    const finding = await hubService.dismissFinding(
      req.params.findingId,
      req.params.reportId,
      req.params.propertyId,
      req.body.reason,
      req.user?.userId ?? null,
    );

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId: req.user?.userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'dismiss_finding', findingId: req.params.findingId },
    });

    res.json({ success: true, data: { finding } });
  } catch (err) { next(err); }
}

export async function dispositionFindingAsWork(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await hubService.dispositionFindingAsWork(
      req.params.findingId,
      req.params.reportId,
      req.params.propertyId,
      req.user!.userId,
      req.body,
    );
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}

// ── Write-back ────────────────────────────────────────────────────────────────

export async function getWriteBackPreviewHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const preview = await getWriteBackPreview(req.params.reportId, req.params.propertyId);
    res.json({ success: true, data: { preview } });
  } catch (err) { next(err); }
}

/** The page's review of one report: the same shared record and journey report Ask uses. `status` and `confirmedAt` (processing and write-back) are separate and untouched. */
export async function reviewReport(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await reviewInspectionReportWithEffects(req.params.propertyId, req.user!.userId, req.params.reportId, {
      outcome: req.body?.outcome, guidanceStepId: req.body?.guidanceStepId ?? null, expectedFingerprint: req.body?.expectedFingerprint ?? null,
    });
    res.json({ success: true, data: { review: result.review, reused: result.reused, guidanceReported: result.guidanceReported } });
  } catch (err) { next(err); }
}

export async function confirmReport(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.userId;
    const result = await applyWriteBacks(req.params.reportId, req.params.propertyId, userId);

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'confirm_report', reportId: req.params.reportId },
    });

    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}

// ── Open items ────────────────────────────────────────────────────────────────

export async function listOpenItems(req: Request, res: Response, next: NextFunction) {
  try {
    const [result, protectionContext] = await Promise.all([
      hubService.listOpenItems(req.params.propertyId, {
        severity: req.query.severity as any,
        homeSystem: req.query.homeSystem as any,
        reportId: req.query.reportId as string | undefined,
        limit: Number(req.query.limit ?? 50),
        cursor: req.query.cursor as string | undefined,
      }),
      getProtectionContextDecisions(req.params.propertyId, req.user!.userId, 'INSPECTION'),
    ]);
    res.json({
      success: true,
      data: {
        ...result,
        findings: result.findings.map((finding) => findingFor(finding, readsFindingText(req.householdRole))),
        propertyContext: {
          propertyId: req.params.propertyId,
          contextVersion: protectionContext.contextVersion,
          decision: protectionContext.decisions.inspectionEvidence,
        },
      },
    });
  } catch (err) { next(err); }
}

export async function resolveFinding(req: Request, res: Response, next: NextFunction) {
  try {
    const finding = await hubService.resolveFinding(
      req.params.findingId,
      req.params.propertyId,
      req.body,
    );

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId: req.user?.userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'resolve_finding', findingId: req.params.findingId },
    });

    res.json({ success: true, data: { finding } });
  } catch (err) { next(err); }
}

export async function acceptFindingAsWork(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await hubService.acceptFindingAsWork(
      req.params.findingId,
      req.params.reportId,
      req.params.propertyId,
      req.user!.userId,
    );

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId: req.user?.userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'accept_finding_as_work', findingId: req.params.findingId, policy: result.policy },
    });

    res.status(201).json({ success: true, data: result });
  } catch (err) { next(err); }
}

// ── Comparison ────────────────────────────────────────────────────────────────

export async function compareReports(req: Request, res: Response, next: NextFunction) {
  try {
    const { reportA, reportB } = req.query as { reportA?: string; reportB?: string };
    if (!reportA || !reportB) {
      throw new APIError('reportA and reportB query params are required', 400, 'VALIDATION_ERROR');
    }
    const result = await hubService.compareReports(req.params.propertyId, reportA, reportB);
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}

// ── Negotiation package ───────────────────────────────────────────────────────

export async function generateNegotiationPackage(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await hubService.generateNegotiationPackage(
      req.params.reportId,
      req.params.propertyId,
      req.body.findingIds,
      req.body.decisions,
    );

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId: req.user?.userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'generate_negotiation_package', findingCount: req.body.findingIds?.length },
    });

    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}

// ── Seller fix / disclose ─────────────────────────────────────────────────────

export async function getFixDisclosureDecisions(req: Request, res: Response, next: NextFunction) {
  try {
    const findings = await hubService.getFixDisclosureDecisions(
      req.params.reportId,
      req.params.propertyId,
    );
    res.json({ success: true, data: { findings: findings.map((finding) => findingFor(finding, readsFindingText(req.householdRole))) } });
  } catch (err) { next(err); }
}

export async function saveFixDisclosureDecisions(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await hubService.saveFixDisclosureDecisions(
      req.params.reportId,
      req.params.propertyId,
      req.body.decisions,
    );

    analyticsEmitter.track({
      eventType: AnalyticsEvent.ACTION_COMPLETED,
      userId: req.user?.userId,
      propertyId: req.params.propertyId,
      moduleKey: AnalyticsModule.INSPECTION,
      featureKey: AnalyticsFeature.INSPECTION_HUB,
      metadataJson: { actionType: 'save_fix_disclosure_decisions', decisionCount: req.body.decisions?.length },
    });

    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}
